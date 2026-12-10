import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

const require = createRequire(import.meta.url);
const admin = require("firebase-admin");
const { getMessaging } = require("firebase-admin/messaging");

let firebaseApp = null;

const readServiceAccountFromFile = () => {
  if (!env.FIREBASE_SERVICE_ACCOUNT_PATH) return null;
  try {
    const raw = readFileSync(env.FIREBASE_SERVICE_ACCOUNT_PATH, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    logger.error({ event: "firebase_service_account_unreadable", path: env.FIREBASE_SERVICE_ACCOUNT_PATH, err: error?.message });
    return null;
  }
};

const resolveServiceAccount = () => {
  const fromFile = readServiceAccountFromFile();
  if (fromFile) return fromFile;
  if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) return null;
  return {
    project_id: env.FIREBASE_PROJECT_ID,
    client_email: env.FIREBASE_CLIENT_EMAIL,
    private_key: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n")
  };
};

export const getFirebaseApp = () => {
  if (firebaseApp) return firebaseApp;
  const serviceAccount = resolveServiceAccount();
  if (!serviceAccount) return null;
  try {
    firebaseApp = admin.initializeApp({
      credential: admin.cert(serviceAccount),
      projectId: serviceAccount.project_id || env.FIREBASE_PROJECT_ID
    });
    return firebaseApp;
  } catch (error) {
    logger.error({ event: "firebase_init_failed", err: error?.message });
    return null;
  }
};

export const isFirebaseConfigured = () => Boolean(getFirebaseApp());

const invalidTokenCodes = new Set([
  "messaging/invalid-registration-token",
  "messaging/registration-token-not-registered"
]);

export const sendFcmNotification = async ({ token, title, body, data = {}, image }) => {
  if (!getFirebaseApp()) return { ok: false, status: 503, body: "Firebase not configured" };
  try {
    const notification = { title, body };
    if (image) notification.image = String(image);
    const messageId = await getMessaging().send({
      token,
      notification,
      data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, value == null ? "" : String(value)])),
      android: {
        priority: "high",
        notification: {
          channelId: "default",
          sound: "default",
          ...(image ? { imageUrl: String(image) } : {})
        }
      },
      // iOS: an alert push at immediate priority with the default sound (silent otherwise).
      apns: {
        headers: { "apns-priority": "10", "apns-push-type": "alert" },
        payload: {
          aps: { sound: "default", ...(image ? { "mutable-content": 1 } : {}) }
        },
        ...(image ? { fcmOptions: { image: String(image) } } : {})
      }
    });
    return { ok: true, status: 200, body: JSON.stringify({ messageId }) };
  } catch (error) {
    const code = error?.code || error?.errorInfo?.code;
    return {
      ok: false,
      status: invalidTokenCodes.has(code) ? 410 : 502,
      body: error?.message || "FCM send failed",
      invalidToken: invalidTokenCodes.has(code)
    };
  }
};

export const sendFcmToTokens = async ({ tokens, title, body, data = {}, image }) => {
  const uniqueTokens = [...new Set((tokens || []).filter(Boolean))];
  if (!uniqueTokens.length) return { ok: false, status: 404, body: "No push tokens available", invalidTokens: [] };
  const results = await Promise.all(uniqueTokens.map((token) => sendFcmNotification({ token, title, body, data, image })));
  const invalidTokens = uniqueTokens.filter((token, index) => results[index]?.invalidToken);
  const sent = results.some((result) => result.ok);
  if (sent) {
    return {
      ok: true,
      status: 200,
      body: JSON.stringify({
        sentCount: results.filter((result) => result.ok).length,
        failedCount: results.filter((result) => !result.ok).length
      }),
      invalidTokens
    };
  }
  return {
    ok: false,
    status: results[0]?.status || 502,
    body: results.map((result) => result.body).join("; "),
    invalidTokens
  };
};
