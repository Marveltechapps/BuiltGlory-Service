import crypto from "node:crypto";
import http from "node:http";
import { jest } from "@jest/globals";
import jwt from "jsonwebtoken";
import request from "supertest";
import { env } from "../config/env.js";
import { getRedis } from "../config/redis.js";
import { app, models, seedCustomer, setupIntegrationDb } from "./helpers/integrationHarness.js";

jest.setTimeout(60_000);
setupIntegrationDb();

const GOOGLE_AUD = "web-client.apps.googleusercontent.com";
const APPLE_AUD = "com.builtglory.web";
const KID = "test-key-1";
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const { privateKey: strangerKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });

let server;
let saved;
beforeAll(async () => {
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" };
  server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  saved = { ...env };
  Object.assign(env, {
    GOOGLE_CLIENT_IDS: `${GOOGLE_AUD}, android-client.apps.googleusercontent.com`,
    APPLE_CLIENT_IDS: APPLE_AUD,
    GOOGLE_JWKS_URL: `${base}/google`,
    APPLE_JWKS_URL: `${base}/apple`,
    SMS_DELIVERY_MODE: "log"
  });
});
afterAll(async () => {
  Object.assign(env, saved);
  await new Promise((resolve) => server.close(resolve));
});

let seq = 0;
const googleToken = (claims = {}, { key = privateKey, kid = KID, audience = GOOGLE_AUD, issuer = "https://accounts.google.com" } = {}) =>
  jwt.sign({ email_verified: true, jti: `g-${(seq += 1)}`, ...claims }, key, { algorithm: "RS256", keyid: kid, audience, issuer, expiresIn: "10m" });
const appleToken = (claims = {}) =>
  jwt.sign({ email_verified: "true", jti: `a-${(seq += 1)}`, ...claims }, privateKey, { algorithm: "RS256", keyid: KID, audience: APPLE_AUD, issuer: "https://appleid.apple.com", expiresIn: "10m" });

const google = (idToken, extra = {}) => request(app).post("/api/v1/auth/customer/oauth/google").send({ idToken, ...extra });
const apple = (identityToken, extra = {}) => request(app).post("/api/v1/auth/customer/oauth/apple").send({ identityToken, ...extra });

const sendOtp = async (phone) => {
  const res = await request(app).post("/api/v1/auth/customer/otp/send").send({ countryCode: "+91", phone, deviceId: `dev-${phone}` });
  expect(res.status).toBe(200);
  return { requestId: res.body.data.requestId, otp: await getRedis().get(`otp:plain:${res.body.data.requestId}`) };
};
const verifyOtp = (phone, { requestId, otp }, socialToken) =>
  request(app).post("/api/v1/auth/customer/otp/verify").send({ countryCode: "+91", phone, otp, requestId, purpose: "login", ...(socialToken ? { socialToken } : {}) });

describe("Google / Apple sign-in", () => {
  test("is disabled until client IDs are configured", async () => {
    const before = env.GOOGLE_CLIENT_IDS;
    env.GOOGLE_CLIENT_IDS = "";
    const res = await google(googleToken({ sub: "g-disabled" }));
    env.GOOGLE_CLIENT_IDS = before;
    expect(res.status).toBe(503);
  });

  test("rejects tokens with a foreign signature, audience or issuer, and malformed bodies", async () => {
    expect((await google(googleToken({ sub: "g1" }, { key: strangerKey }))).status).toBe(401);
    expect((await google(googleToken({ sub: "g1" }, { audience: "someone-else" }))).status).toBe(401);
    expect((await google(googleToken({ sub: "g1" }, { issuer: "https://evil.example" }))).status).toBe(401);
    expect((await google(googleToken({ sub: "g1" }, { kid: "unknown-kid" }))).status).toBe(401);
    expect((await google("not-a-jwt-but-long-enough-to-pass-length")).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/customer/oauth/google").send({})).status).toBe(400);
  });

  test("new Google account verifies a phone, then signs in directly next time", async () => {
    const first = await google(googleToken({ sub: "g-new", email: "Asha@Example.com", name: "Asha Rao" }));
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual(expect.objectContaining({ needsPhoneVerification: true, socialToken: expect.any(String) }));
    expect(first.body.data.profile).toEqual(expect.objectContaining({ provider: "google", email: "asha@example.com", name: "Asha Rao" }));
    expect(first.body.data.accessToken).toBeUndefined();
    expect(await models.User.countDocuments({ "authProviders.google.sub": "g-new" })).toBe(0);

    const code = await sendOtp("9000000101");
    const verified = await verifyOtp("9000000101", code, first.body.data.socialToken);
    expect(verified.status).toBe(200);
    expect(verified.body.data.accessToken).toBeTruthy();
    const user = await models.User.findOne({ phoneNormalized: "919000000101" }).lean();
    expect(user.authProviders.google.sub).toBe("g-new");
    expect(user.email).toBe("asha@example.com");
    expect(user.isEmailVerified).toBe(true);
    expect(user.name).toBe("Asha Rao");

    const again = await google(googleToken({ sub: "g-new", email: "asha@example.com" }));
    expect(again.status).toBe(200);
    expect(again.body.data.accessToken).toBeTruthy();
    expect(String(again.body.data.user._id)).toBe(String(user._id));
    expect(again.body.data.user.passwordHash).toBeUndefined();
  });

  test("a provider token is accepted only once", async () => {
    const { user } = await seedCustomer({ email: "once@example.com" });
    const token = googleToken({ sub: "g-once", email: "once@example.com" });
    expect((await google(token)).status).toBe(200);
    expect((await google(token)).status).toBe(409);
    expect((await models.User.findById(user._id).lean()).authProviders.google.sub).toBe("g-once");
  });

  test("an existing phone account with the same verified email is linked and signed in", async () => {
    const { user } = await seedCustomer({ email: "ravi@example.com" });
    const res = await google(googleToken({ sub: "g-ravi", email: "ravi@example.com" }));
    expect(res.status).toBe(200);
    expect(String(res.body.data.user._id)).toBe(String(user._id));
    expect((await models.User.findById(user._id).lean()).authProviders.google.sub).toBe("g-ravi");
  });

  test("an unverified email never matches an existing account", async () => {
    await seedCustomer({ email: "victim@example.com" });
    const res = await google(googleToken({ sub: "g-attacker", email: "victim@example.com", email_verified: false }));
    expect(res.status).toBe(200);
    expect(res.body.data.needsPhoneVerification).toBe(true);
    expect(res.body.data.accessToken).toBeUndefined();
  });

  test("an email-only account gets the verified phone instead of a duplicate account", async () => {
    const emailOnly = await models.User.create({ referenceId: "BG-USR-EMAILONLY", email: "meera@example.com", role: "buyer", userType: "resident" });
    const res = await google(googleToken({ sub: "g-meera", email: "meera@example.com" }));
    expect(res.body.data.needsPhoneVerification).toBe(true);
    const verified = await verifyOtp("9000000102", await sendOtp("9000000102"), res.body.data.socialToken);
    expect(verified.status).toBe(200);
    const stored = await models.User.findById(emailOnly._id).lean();
    expect(stored.phoneNormalized).toBe("919000000102");
    expect(stored.authProviders.google.sub).toBe("g-meera");
    expect(await models.User.countDocuments({ email: "meera@example.com" })).toBe(1);
  });

  test("a provider identity linked to another account is refused at the phone step", async () => {
    await models.User.create({ referenceId: "BG-USR-LINKED", email: "owner@example.com", role: "buyer", userType: "resident", authProviders: { google: { sub: "g-taken", linkedAt: new Date() } } });
    const { user: other } = await seedCustomer();
    const res = await google(googleToken({ sub: "g-taken" }));
    expect(res.body.data.needsPhoneVerification).toBe(true);
    const phone = other.phoneNormalized.slice(2);
    const verified = await verifyOtp(phone, await sendOtp(phone), res.body.data.socialToken);
    expect(verified.status).toBe(409);
  });

  test("an expired link token fails before the OTP is used", async () => {
    const expired = jwt.sign({ provider: "google", sub: "g-late" }, env.JWT_ACCESS_SECRET, { issuer: env.JWT_ISSUER, audience: "builtglory-social-link", expiresIn: -10 });
    const code = await sendOtp("9000000103");
    expect((await verifyOtp("9000000103", code, expired)).status).toBe(401);
    expect((await verifyOtp("9000000103", code)).status).toBe(200);
  });

  test("Apple: nonce is enforced (raw or SHA-256) and the first-time name is kept", async () => {
    const nonce = "web-nonce-123456";
    expect((await apple(appleToken({ sub: "a-1", nonce: "other" }), { nonce })).status).toBe(401);
    expect((await apple(appleToken({ sub: "a-1", nonce }))).status).toBe(401);

    const hashed = crypto.createHash("sha256").update(nonce).digest("hex");
    const res = await apple(appleToken({ sub: "a-1", nonce: hashed, email: "x1@privaterelay.appleid.com" }), { nonce, name: { firstName: "Kiran", lastName: "Das" } });
    expect(res.status).toBe(200);
    expect(res.body.data.profile).toEqual(expect.objectContaining({ provider: "apple", name: "Kiran Das", email: "x1@privaterelay.appleid.com" }));

    const verified = await verifyOtp("9000000104", await sendOtp("9000000104"), res.body.data.socialToken);
    expect(verified.status).toBe(200);
    const user = await models.User.findOne({ "authProviders.apple.sub": "a-1" }).lean();
    expect(user.name).toBe("Kiran Das");
    expect(user.email).toBe("x1@privaterelay.appleid.com");

    const next = await apple(appleToken({ sub: "a-1", nonce }), { nonce });
    expect(next.status).toBe(200);
    expect(String(next.body.data.user._id)).toBe(String(user._id));
  });
});
