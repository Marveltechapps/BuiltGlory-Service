import crypto from "node:crypto";
import axios from "axios";
import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";
import { getRedis } from "../../config/redis.js";
import { logger } from "../../config/logger.js";
import { User } from "../users/users.model.js";
import { conflict, serviceUnavailable, unauthorized } from "./auth.error.js";

/**
 * Google / Apple sign-in. The client obtains an ID token from the provider; the API verifies its signature against
 * the provider's published keys, then either signs the customer in or asks for phone verification first
 * (phone is the primary identity, so new social accounts are created by the phone OTP step).
 */

const PROVIDERS = {
  google: {
    label: "Google",
    issuers: ["https://accounts.google.com", "accounts.google.com"],
    jwksUrl: () => env.GOOGLE_JWKS_URL,
    audiences: () => env.GOOGLE_CLIENT_IDS
  },
  apple: {
    label: "Apple",
    issuers: ["https://appleid.apple.com"],
    jwksUrl: () => env.APPLE_JWKS_URL,
    audiences: () => env.APPLE_CLIENT_IDS
  }
};
export const OAUTH_PROVIDERS = Object.keys(PROVIDERS);

const SOCIAL_LINK_AUDIENCE = "builtglory-social-link";
const JWKS_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const JWKS_MIN_REFRESH_MS = 60 * 1000;
const CLOCK_TOLERANCE_SECONDS = 60;

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const list = (value) => String(value || "").split(",").map((item) => item.trim()).filter(Boolean);

/** url -> { keys: Map<kid, KeyObject>, fetchedAt } */
const jwksCache = new Map();

const fetchJwks = async (url) => {
  const { data } = await axios.get(url, { timeout: 5000 });
  const keys = new Map();
  for (const jwk of data?.keys || []) {
    if (!jwk.kid || jwk.kty !== "RSA") continue;
    try {
      keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: "jwk" }));
    } catch (error) {
      logger.warn({ event: "oauth_jwks_key_skipped", url, kid: jwk.kid, error: error.message });
    }
  }
  const entry = { keys, fetchedAt: Date.now() };
  jwksCache.set(url, entry);
  return entry;
};

/** Signing key for `kid`; refetches when the cache is stale or the provider has rotated keys. */
const signingKey = async (url, kid) => {
  let entry = jwksCache.get(url);
  const stale = !entry || Date.now() - entry.fetchedAt > JWKS_MAX_AGE_MS;
  const unknownKid = entry && !entry.keys.has(kid) && Date.now() - entry.fetchedAt > JWKS_MIN_REFRESH_MS;
  if (stale || unknownKid) {
    try {
      entry = await fetchJwks(url);
    } catch (error) {
      logger.error({ event: "oauth_jwks_fetch_failed", url, error: error.message });
      if (!entry) throw serviceUnavailable("Sign-in provider keys are unavailable. Please try again.");
    }
  }
  return entry.keys.get(kid) || null;
};

/** Web clients put the raw nonce in the token; iOS sends Apple its SHA-256. Either must match the nonce the client sends us. */
const nonceMatches = (expected, actual) => Boolean(expected && actual) && (actual === expected || actual === sha256(expected));

const truthy = (value) => value === true || value === "true";

/** Verified claims from a provider ID token. Throws 401 for anything that is not a valid, unused token for this app. */
export const verifyProviderToken = async (provider, token, { nonce } = {}) => {
  const config = PROVIDERS[provider];
  const audiences = list(config?.audiences());
  if (!config || !audiences.length) throw serviceUnavailable(`${config?.label || "This"} sign-in is not enabled.`);

  const decoded = jwt.decode(token, { complete: true });
  if (!decoded?.header?.kid || decoded.header.alg !== "RS256") throw unauthorized(`Invalid ${config.label} sign-in token.`);
  const key = await signingKey(config.jwksUrl(), decoded.header.kid);
  if (!key) throw unauthorized(`Invalid ${config.label} sign-in token.`);

  let claims;
  try {
    claims = jwt.verify(token, key, { algorithms: ["RS256"], issuer: config.issuers, audience: audiences, clockTolerance: CLOCK_TOLERANCE_SECONDS });
  } catch (error) {
    throw unauthorized(error?.name === "TokenExpiredError" ? `${config.label} sign-in expired. Please try again.` : `Invalid ${config.label} sign-in token.`);
  }
  if (!claims.sub) throw unauthorized(`Invalid ${config.label} sign-in token.`);
  if ((nonce || claims.nonce) && !nonceMatches(nonce, claims.nonce)) throw unauthorized(`${config.label} sign-in could not be verified. Please try again.`);

  // A provider token signs the customer in once; a replayed token is refused for the rest of its lifetime.
  const ttl = Math.max(60, Number(claims.exp || 0) - Math.floor(Date.now() / 1000) + CLOCK_TOLERANCE_SECONDS);
  const fresh = await getRedis().set(`oauth:used:${sha256(token)}`, "1", "EX", ttl, "NX");
  if (!fresh) throw conflict(`This ${config.label} sign-in was already used. Please try again.`);

  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : null;
  return {
    provider,
    sub: String(claims.sub),
    email,
    emailVerified: Boolean(email) && truthy(claims.email_verified),
    name: typeof claims.name === "string" ? claims.name.trim() : null
  };
};

const providerPath = (provider) => `authProviders.${provider}.sub`;
const hasPhone = (user) => Boolean(user?.phoneNormalized);
const usable = (user) => user && user.isActive !== false && !user.isBlocked;

const displayName = (name) => {
  if (!name) return null;
  if (typeof name === "string") return name.trim().slice(0, 120) || null;
  return [name.firstName, name.lastName].map((part) => String(part || "").trim()).filter(Boolean).join(" ").slice(0, 120) || null;
};

const signSocialLink = (identity) => jwt.sign(
  { provider: identity.provider, sub: identity.sub, email: identity.email, emailVerified: identity.emailVerified, name: identity.name, linkUserId: identity.linkUserId || null },
  env.JWT_ACCESS_SECRET,
  { issuer: env.JWT_ISSUER, audience: SOCIAL_LINK_AUDIENCE, expiresIn: `${env.SOCIAL_LINK_TTL_MINUTES}m` }
);

/** Claims from a `socialToken` issued by `socialSignIn`; 401 once it has expired. */
export const readSocialLink = (socialToken) => {
  try {
    const claims = jwt.verify(socialToken, env.JWT_ACCESS_SECRET, { issuer: env.JWT_ISSUER, audience: SOCIAL_LINK_AUDIENCE });
    if (!PROVIDERS[claims.provider] || !claims.sub) throw new Error("bad link");
    return claims;
  } catch {
    throw unauthorized("Your Google / Apple sign-in expired. Please start again.");
  }
};

/** Writes the provider identity (and a verified email / name the account lacks) onto `user`. */
export const applySocialIdentity = async (user, identity) => {
  const owner = await User.findOne({ [providerPath(identity.provider)]: identity.sub }).select("_id");
  if (owner && String(owner._id) !== String(user._id)) {
    throw conflict(`This ${PROVIDERS[identity.provider].label} account is already linked to another Builtglory account.`);
  }
  user.set(`authProviders.${identity.provider}`, { sub: identity.sub, email: identity.email || undefined, linkedAt: user.authProviders?.[identity.provider]?.linkedAt || new Date() });
  if (!user.email && identity.email && identity.emailVerified) {
    const emailOwner = await User.findOne({ email: identity.email }).select("_id");
    if (!emailOwner || String(emailOwner._id) === String(user._id)) {
      user.email = identity.email;
      user.isEmailVerified = true;
      user.emailVerifiedAt = new Date();
    }
  }
  if (!user.name && identity.name) user.name = identity.name;
  return user;
};

/**
 * Sign in with a verified provider identity.
 * Returns `{ user }` when an account with a verified phone owns (or, by verified email, can own) the identity;
 * otherwise `{ needsPhoneVerification, socialToken, profile }` for the phone OTP step to finish.
 */
export const resolveSocialSignIn = async (identity, { name } = {}) => {
  const label = PROVIDERS[identity.provider].label;
  const withName = { ...identity, name: identity.name || displayName(name) };

  let user = await User.findOne({ [providerPath(identity.provider)]: identity.sub });
  if (!user && withName.emailVerified) user = await User.findOne({ email: withName.email });
  if (user && !usable(user)) throw unauthorized("Customer account unavailable.");

  if (user && hasPhone(user)) {
    await applySocialIdentity(user, withName);
    user.lastLoginAt = new Date();
    await user.save();
    logger.info({ event: "customer_social_login", provider: identity.provider, userId: String(user._id) });
    return { user };
  }

  logger.info({ event: "customer_social_phone_required", provider: identity.provider, existingUser: Boolean(user) });
  return {
    needsPhoneVerification: true,
    socialToken: signSocialLink({ ...withName, linkUserId: user ? String(user._id) : null }),
    expiresInSeconds: env.SOCIAL_LINK_TTL_MINUTES * 60,
    profile: { provider: identity.provider, providerLabel: label, email: withName.email, name: withName.name }
  };
};
