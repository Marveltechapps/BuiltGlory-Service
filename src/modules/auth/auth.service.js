import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";
import { getRedis } from "../../config/redis.js";
import { User } from "../users/users.model.js";
import { Admin } from "../admins/admins.model.js";
import { makeReferenceId } from "../../utils/id.js";
import { blacklistAccessToken, signAccessToken, signRefreshToken } from "../../middleware/auth.js";
import { unauthorized, conflict, domainError } from "./auth.error.js";
import { ROLE_PERMISSIONS, resolveAdminPermissions } from "../../constants/permissions.js";
import { enqueueNotification } from "../../services/notification.service.js";
import { sendOtpViaSmsVendor } from "../../services/smsVendor.service.js";
import { logger } from "../../config/logger.js";
import { applySocialIdentity, readSocialLink, resolveSocialSignIn, verifyProviderToken } from "./auth.oauth.service.js";
const OTP_DIGITS = 6;
const normalizePhone = (countryCode, phone) => countryCode.replace(/\D/g, "") + phone.replace(/\D/g, "");
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const isPlaceholderRequestId = (requestId) => !requestId || requestId.includes("{{") || requestId.includes("actual_value");
// A session just proven by phone OTP may set a new password without the old one (same trust as OTP password reset).
const OTP_FRESH_SECONDS = 900;
const otpFreshKey = (sid) => `otp-fresh:${sid}`;
export const sendCustomerOtp = async ({ countryCode = "+91", phone, deviceId, ip, purpose = "login" }) => {
  const requestId = "otp_req_" + crypto.randomUUID();
  const otp = String(crypto.randomInt(10 ** (OTP_DIGITS - 1), 10 ** OTP_DIGITS));
  const redis = getRedis();
  const phoneNormalized = normalizePhone(countryCode, phone);
  const cooldownKey = `otp:cooldown:${phoneNormalized}:${deviceId || ip || "unknown"}`;
  logger.info({ event: "customer_otp_send_start", requestId, phone, phoneNormalized, purpose, deviceId, ip, smsMode: env.SMS_DELIVERY_MODE });
  if (purpose === "change_phone") {
    const taken = await User.findOne({
      $or: [
        { mobileNumber: phone },
        { phoneNormalized },
        { phone: `+91 ${phone}` }
      ]
    }).select("_id");
    if (taken) throw conflict("This phone number is already registered to another account.");
  }
  if (await redis.get(cooldownKey)) throw conflict("OTP resend cooldown is active.");
  // OBS-04: store only a hash of the OTP in Redis (never plaintext in production paths).
  const payload = {
    phone,
    phoneNormalized,
    otpHash: hash(otp),
    attempts: 0,
    deviceId,
    ip,
    purpose,
    createdAt: new Date().toISOString()
  };
  try {
    await sendOtpViaSmsVendor({ mobileNumber: phone, otp });
  } catch (error) {
    logger.error({
      event: "customer_otp_sms_delivery_failed",
      requestId,
      phoneNormalized,
      code: error.code,
      statusCode: error.statusCode,
      message: error.message,
      details: error.details || null
    });
    throw error;
  }
  await redis.set("otp:" + requestId, JSON.stringify(payload), "EX", env.OTP_EXPIRES_SECONDS);
  await redis.set(`otp:latest:${phoneNormalized}`, requestId, "EX", env.OTP_EXPIRES_SECONDS);
  await redis.set(cooldownKey, "1", "EX", env.OTP_RESEND_SECONDS);
  // Reveal key for automated tests / SMS log mode only. Never written in production.
  if (env.NODE_ENV === "test" || (env.NODE_ENV !== "production" && String(env.SMS_DELIVERY_MODE || "").toLowerCase() === "log")) {
    await redis.set("otp:plain:" + requestId, otp, "EX", env.OTP_EXPIRES_SECONDS);
  }
  // Notification enqueue must not fail OTP delivery after SMS + Redis succeeded.
  enqueueNotification({
    event: "otp_sent",
    channel: "sms",
    recipient: phoneNormalized,
    templateId: "customer_otp",
    payload: { requestId, expiresInSeconds: env.OTP_EXPIRES_SECONDS }
  }).catch((error) => {
    logger.warn({ event: "customer_otp_notification_enqueue_failed", requestId, phoneNormalized, error: error.message });
  });
  logger.info({ event: "customer_otp_send_success", requestId, phoneNormalized, expiresInSeconds: env.OTP_EXPIRES_SECONDS });
  return {
    requestId,
    expiresInSeconds: env.OTP_EXPIRES_SECONDS,
    canResendAt: new Date(Date.now() + env.OTP_RESEND_SECONDS * 1000).toISOString()
  };
};
const REFRESH_TTL_SECONDS = 60 * 60 * 24 * 30;
const sessionKey = (sid) => `session:${sid}`;
const sessionIndexKey = (type, sub) => `${type}:sessions:${sub}`;
const refreshKey = (token) => "refresh:" + hash(token);
const usedRefreshKey = (jti) => `refresh:used:${jti}`;

const readSessionIndex = async (type, sub) => {
  const raw = await getRedis().get(sessionIndexKey(type, sub));
  if (!raw) return [];
  try {
    return Array.isArray(JSON.parse(raw)) ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const writeSessionIndex = async (type, sub, sids) => {
  const unique = [...new Set(sids.filter(Boolean))];
  await getRedis().set(sessionIndexKey(type, sub), JSON.stringify(unique), "EX", REFRESH_TTL_SECONDS);
  return unique;
};

const registerSession = async (session) => {
  const sids = await readSessionIndex(session.type, session.sub);
  await writeSessionIndex(session.type, session.sub, [...sids, session.sid]);
};

const unregisterSession = async (session) => {
  if (!session?.type || !session?.sub || !session?.sid) return;
  const sids = await readSessionIndex(session.type, session.sub);
  await writeSessionIndex(session.type, session.sub, sids.filter((sid) => sid !== session.sid));
};

const readSession = async (sid) => {
  const raw = sid ? await getRedis().get(sessionKey(sid)) : null;
  return raw ? JSON.parse(raw) : null;
};

const publicSession = (session, actor) => ({
  sid: session.sid,
  type: session.type,
  role: session.role,
  deviceId: session.deviceId,
  userAgent: session.userAgent,
  ip: session.ip,
  status: session.status,
  createdAt: session.createdAt,
  lastSeenAt: session.lastSeenAt,
  current: actor?.sid === session.sid
});

/**
 * P0 (G-01): Plaintext OTP on the user document is removed.
 * Phone OTPs live only in Redis. The legacy verifyStoredUserOtp fallback is gone.
 */
export const verifyCustomerOtp = async ({ requestId, countryCode = "+91", phone, otp, deviceId, userAgent, ip, purpose = "login", socialToken }) => {
  const redis = getRedis();
  // Read before the OTP is consumed so an expired Google / Apple step does not burn the code.
  const socialLink = socialToken && purpose === "login" ? readSocialLink(socialToken) : null;
  const phoneNormalized = normalizePhone(countryCode, phone);
  const resolvedRequestId = isPlaceholderRequestId(requestId) ? await redis.get(`otp:latest:${phoneNormalized}`) : requestId;
  const raw = resolvedRequestId ? await redis.get("otp:" + resolvedRequestId) : null;
  if (!raw) throw unauthorized("OTP expired or invalid.");
  const rec = JSON.parse(raw);
  if (rec.phone !== phone || (rec.purpose && purpose && rec.purpose !== purpose)) throw unauthorized("OTP request mismatch.");
  // QA-BUG-008: atomic attempt counter so parallel guesses cannot bypass the lockout.
  const attemptsKey = `otp:attempts:${resolvedRequestId}`;
  const attempts = await redis.incr(attemptsKey);
  if (attempts === 1) await redis.expire(attemptsKey, env.OTP_EXPIRES_SECONDS);
  if (attempts > env.OTP_MAX_ATTEMPTS) throw conflict("OTP verification locked.");
  const expectedHash = rec.otpHash || (rec.otp ? hash(String(rec.otp)) : null);
  if (!expectedHash || expectedHash !== hash(String(otp))) {
    // Best-effort mirror for diagnostics / older readers.
    rec.attempts = attempts;
    await redis.set("otp:" + resolvedRequestId, JSON.stringify(rec), "EX", env.OTP_EXPIRES_SECONDS).catch(() => {});
    throw unauthorized("Invalid OTP.");
  }
  await redis.del("otp:" + resolvedRequestId, `otp:latest:${phoneNormalized}`, attemptsKey, "otp:plain:" + resolvedRequestId);
  if ((rec.purpose || purpose) === "change_phone" || (rec.purpose || purpose) === "password_reset") {
    if ((rec.purpose || purpose) === "change_phone") await redis.set(`phone-change-verified:${rec.phoneNormalized}`, "1", "EX", 900);
    return { verified: true, phone, phoneNormalized };
  }
  // Keep phone / mobileNumber / phoneNormalized in sync so email-profile and phone-login accounts share one identity.
  let user = await User.findOne({
    $or: [
      { phoneNormalized: rec.phoneNormalized },
      { mobileNumber: phone },
      { phone },
      { phone: `+91 ${phone}` }
    ]
  });
  // A Google / Apple sign-in that matched a phoneless (email-only) account takes this phone onto that account.
  if (!user && socialLink?.linkUserId) {
    const linked = await User.findById(socialLink.linkUserId);
    if (linked && linked.isActive !== false && !linked.isBlocked && !linked.phoneNormalized) user = linked;
  }
  if (user) {
    user.phone = `+91 ${phone}`;
    user.phoneNormalized = rec.phoneNormalized;
    user.mobileNumber = phone;
    user.isVerified = true;
    user.lastLoginAt = new Date();
  } else {
    user = new User({
      referenceId: makeReferenceId("users"),
      phone: `+91 ${phone}`,
      phoneNormalized: rec.phoneNormalized,
      mobileNumber: phone,
      isVerified: true,
      role: "buyer",
      userType: "resident",
      registeredAt: new Date(),
      lastLoginAt: new Date()
    });
  }
  if (socialLink) await applySocialIdentity(user, socialLink);
  await user.save();
  logger.info({ event: "customer_otp_verified", userId: String(user._id), phoneNormalized: rec.phoneNormalized, linkedProvider: socialLink?.provider || null });
  const sid = crypto.randomUUID();
  await redis.set(otpFreshKey(sid), String(user._id), "EX", OTP_FRESH_SECONDS);
  return issueSession({ id: user._id, type: "customer", role: user.role, userType: user.userType }, { user }, { sid, deviceId, userAgent, ip });
};
export const adminLogin = async ({ email, password, deviceId, userAgent, ip }) => {
  const admin = await Admin.findOne({ email: email.toLowerCase(), isActive: true }).select("+passwordHash");
  if (!admin || !(await bcrypt.compare(password, admin.passwordHash))) throw unauthorized("Invalid credentials.");
  admin.permissions = resolveAdminPermissions(admin);
  admin.lastLoginAt = new Date();
  await admin.save();
  const adminPayload = admin.toObject();
  delete adminPayload.passwordHash;
  adminPayload.permissions = admin.permissions;
  return issueSession({ id: admin._id, type: "admin", role: admin.role, permissions: admin.permissions }, { admin: adminPayload }, { deviceId, userAgent, ip });
};
export const issueSession = async (payload, data, metadata = {}) => {
  const sid = metadata.sid || crypto.randomUUID();
  const jti = crypto.randomUUID();
  const tokenPayload = { sub: String(payload.id), type: payload.type, role: payload.role, permissions: payload.permissions, userType: payload.userType, sid };
  const accessToken = signAccessToken(tokenPayload);
  const refreshToken = signRefreshToken({ ...tokenPayload, jti });
  const session = { sid, sub: tokenPayload.sub, type: tokenPayload.type, role: tokenPayload.role, permissions: tokenPayload.permissions, userType: tokenPayload.userType, deviceId: metadata.deviceId, userAgent: metadata.userAgent, ip: metadata.ip, status: "active", createdAt: metadata.createdAt || new Date().toISOString(), lastSeenAt: new Date().toISOString(), currentJti: jti };
  await getRedis().set(sessionKey(sid), JSON.stringify(session), "EX", REFRESH_TTL_SECONDS);
  await registerSession(session);
  await getRedis().set(refreshKey(refreshToken), JSON.stringify({ ...tokenPayload, jti, deviceId: metadata.deviceId, userAgent: metadata.userAgent, ip: metadata.ip }), "EX", REFRESH_TTL_SECONDS);
  return { accessToken, refreshToken, expiresInSeconds: payload.type === "admin" ? env.ADMIN_INACTIVITY_SECONDS : 900, ...data };
};
const readRefreshToken = (refreshToken) => {
  try {
    return jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, { issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE });
  } catch (error) {
    if (error?.isOperational) throw error;
    throw unauthorized("Refresh token revoked or expired.");
  }
};
export const refresh = async ({ refreshToken, deviceId, userAgent, ip }) => {
  const redis = getRedis();
  const decoded = readRefreshToken(refreshToken);
  const rec = await redis.get(refreshKey(refreshToken));
  if (!rec) {
    if (decoded.jti && await redis.get(usedRefreshKey(decoded.jti))) {
      if (decoded.sid) await redis.set(sessionKey(decoded.sid), JSON.stringify({ sid: decoded.sid, sub: decoded.sub, type: decoded.type, status: "compromised", compromisedAt: new Date().toISOString(), reason: "refresh_token_reuse" }), "EX", REFRESH_TTL_SECONDS);
      throw conflict("Refresh token reuse detected. Session invalidated.");
    }
    throw unauthorized("Refresh token revoked or expired.");
  }
  const session = await readSession(decoded.sid);
  if (!session || session.status !== "active") throw unauthorized("Session is no longer active.");
  if (decoded.type === "admin") {
    const admin = await Admin.findById(decoded.sub);
    if (!admin || !admin.isActive) throw unauthorized("Admin account inactive.");
  } else {
    const user = await User.findById(decoded.sub);
    if (!user || !user.isActive || user.isBlocked) throw unauthorized("Customer account unavailable.");
  }
  await redis.del(refreshKey(refreshToken));
  await redis.set(usedRefreshKey(decoded.jti), "1", "EX", REFRESH_TTL_SECONDS);
  return issueSession({ id: decoded.sub, type: decoded.type, role: decoded.role, permissions: decoded.permissions, userType: decoded.userType }, {}, { sid: decoded.sid, deviceId: deviceId || session.deviceId, userAgent: userAgent || session.userAgent, ip: ip || session.ip, createdAt: session.createdAt });
};
export const logout = async ({ refreshToken, accessToken }) => {
  let actor;
  let decoded;
  if (refreshToken) {
    try {
      decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, { issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE });
      actor = { type: decoded.type, id: decoded.sub, role: decoded.role, permissions: decoded.permissions };
    } catch {
      actor = undefined;
    }
    await getRedis().del(refreshKey(refreshToken));
    if (decoded?.sid) {
      const session = await readSession(decoded.sid);
      await getRedis().del(sessionKey(decoded.sid));
      await unregisterSession(session);
    }
  }
  await blacklistAccessToken(accessToken);
  return { revoked: true, actor };
};

export const listAdminSessions = async (actor) => {
  const sids = await readSessionIndex("admin", String(actor.id));
  const sessions = (await Promise.all(sids.map(readSession))).filter((session) => session?.status === "active");
  await writeSessionIndex("admin", String(actor.id), sessions.map((session) => session.sid));
  return sessions.map((session) => publicSession(session, actor)).sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
};

export const revokeAdminSession = async (sid, actor) => {
  const session = await readSession(sid);
  if (!session || session.type !== "admin" || session.sub !== String(actor.id)) throw unauthorized("Session not found.");
  await getRedis().del(sessionKey(sid));
  await unregisterSession(session);
  return { revoked: true, sid };
};

const assertStrongPassword = (password) => {
  const value = String(password || "");
  if (value.length < 8 || !(/[A-Z]/.test(value) || /\d/.test(value))) {
    throw domainError("Password must be at least 8 characters and include a number or a capital letter.", [
      { field: "password", message: "Use at least 8 characters with a number or a capital letter." }
    ]);
  }
};

const findCustomerByIdentifier = (identifier) => {
  const value = String(identifier || "").trim();
  if (value.includes("@")) return User.findOne({ email: value.toLowerCase() }).select("+passwordHash");
  const digits = value.replace(/\D/g, "");
  const local = digits.slice(-10);
  return User.findOne({
    $or: [
      { mobileNumber: local },
      { phoneNormalized: digits },
      { phoneNormalized: `91${local}` },
      { phone: value },
      { phone: `+91 ${local}` }
    ]
  }).select("+passwordHash");
};

const publicCustomer = (user) => {
  const payload = user.toObject();
  payload.hasPassword = Boolean(payload.passwordHash);
  delete payload.passwordHash;
  return payload;
};

export const customerPasswordLogin = async ({ identifier, password, deviceId, userAgent, ip }) => {
  const user = await findCustomerByIdentifier(identifier);
  if (!user?.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) throw unauthorized("Invalid phone, email, or password.");
  if (!user.isActive || user.isBlocked) throw unauthorized("Customer account unavailable.");
  user.lastLoginAt = new Date();
  await user.save();
  return issueSession({ id: user._id, type: "customer", role: user.role, userType: user.userType }, { user: publicCustomer(user) }, { deviceId, userAgent, ip });
};

/** Google / Apple: a session for a linked account with a phone, else `{ needsPhoneVerification, socialToken, profile }`. */
export const customerSocialLogin = async (provider, { token, nonce, name, deviceId, userAgent, ip }) => {
  const identity = await verifyProviderToken(provider, token, { nonce });
  const result = await resolveSocialSignIn(identity, { name });
  if (!result.user) return result;
  const { user } = result;
  return issueSession({ id: user._id, type: "customer", role: user.role, userType: user.userType }, { user: publicCustomer(user) }, { deviceId, userAgent, ip });
};

export const setCustomerPassword = async (userId, input, { sid } = {}) => {
  const password = typeof input === "string" ? input : input?.password;
  const currentPassword = typeof input === "string" ? "" : String(input?.currentPassword || "");
  assertStrongPassword(password);
  const user = await User.findById(userId).select("+passwordHash");
  if (!user || !user.isActive || user.isBlocked) throw unauthorized("Customer account unavailable.");
  const otpFresh = !currentPassword && sid && (await getRedis().get(otpFreshKey(sid))) === String(user._id);
  if (user.passwordHash && !otpFresh) {
    if (!currentPassword) {
      throw domainError("Enter your current password.", [
        { field: "currentPassword", message: "Enter your current password." }
      ]);
    }
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw domainError("Current password is incorrect.", [
        { field: "currentPassword", message: "Current password is incorrect." }
      ]);
    }
  }
  user.passwordHash = await bcrypt.hash(password, 10);
  user.passwordUpdatedAt = new Date();
  await user.save();
  if (otpFresh) await getRedis().del(otpFreshKey(sid));
  return { updated: true, hasPassword: true };
};

export const forgotCustomerPassword = async (input) => {
  const phone = String(input.phone || "");
  const phoneNormalized = normalizePhone(input.countryCode || "+91", phone);
  const user = await User.findOne({ $or: [{ mobileNumber: phone }, { phoneNormalized }] }).select("+passwordHash");
  if (!user) throw unauthorized("No account found for this phone number. Sign in with OTP instead.");
  if (!user.passwordHash) throw domainError("This account does not have a password yet. Sign in with OTP, then set a password.");
  return sendCustomerOtp({ ...input, purpose: "password_reset" });
};

export const resetCustomerPassword = async (input) => {
  assertStrongPassword(input.newPassword);
  const verified = await verifyCustomerOtp({ ...input, purpose: "password_reset" });
  if (!verified?.verified) throw unauthorized("OTP expired or invalid.");
  const user = await User.findOne({ $or: [{ mobileNumber: input.phone }, { phoneNormalized: verified.phoneNormalized }] }).select("+passwordHash");
  if (!user) throw unauthorized("No account found for this phone number.");
  user.passwordHash = await bcrypt.hash(input.newPassword, 10);
  user.passwordUpdatedAt = new Date();
  await user.save();
  return { reset: true };
};

export const revokeAllAdminSessions = async (actor) => {
  const sids = await readSessionIndex("admin", String(actor.id));
  let revoked = 0;
  for (const sid of sids) {
    const session = await readSession(sid);
    if (!session || actor.sid === sid) continue;
    await getRedis().del(sessionKey(sid));
    revoked += 1;
  }
  await writeSessionIndex("admin", String(actor.id), [actor.sid]);
  return { revoked };
};