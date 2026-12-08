import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { env } from "../config/env.js";
import { getRedis, isRedisDependencyError } from "../config/redis.js";
import { unauthorized, forbidden, serviceUnavailable } from "../modules/error/index.js";
import { Admin } from "../modules/admins/admins.model.js";
import { User } from "../modules/users/users.model.js";
import { resolveAdminPermissions } from "../constants/permissions.js";
const tokenHash = (token) => crypto.createHash("sha256").update(token).digest("hex");
export const signAccessToken = (payload) => jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: payload.type === "admin" ? Number(env.ADMIN_INACTIVITY_SECONDS) : env.JWT_ACCESS_EXPIRES_IN, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, jwtid: crypto.randomUUID() });
export const signRefreshToken = (payload) => jwt.sign(payload, env.JWT_REFRESH_SECRET, { expiresIn: env.JWT_REFRESH_EXPIRES_IN, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE });
export const blacklistAccessToken = async (token) => {
  if (!token) return;
  const decoded = jwt.decode(token);
  const ttl = decoded?.exp ? Math.max(decoded.exp - Math.floor(Date.now() / 1000), 1) : 900;
  await getRedis().set("access:blacklist:" + tokenHash(token), "1", "EX", ttl);
};
const parse = (req) => (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
export const authenticate = (expectedType) => async (req, res, next) => {
  try {
    const token = parse(req);
    if (!token) throw unauthorized();
    if (await getRedis().get("access:blacklist:" + tokenHash(token))) throw unauthorized("Access token has been revoked.");
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE });
    if (expectedType && decoded.type !== expectedType) throw unauthorized("Invalid token type.");
    if (decoded.sid) {
      const rawSession = await getRedis().get("session:" + decoded.sid);
      if (!rawSession) throw unauthorized("Session is no longer active.");
      const session = JSON.parse(rawSession);
      if (session.status !== "active") throw unauthorized("Session is no longer active.");
    }
    if (decoded.type === "admin") {
      const admin = await Admin.findById(decoded.sub);
      if (!admin || !admin.isActive) throw unauthorized("Admin account inactive.");
      req.actor = { type: "admin", id: admin._id, role: admin.role, permissions: resolveAdminPermissions(admin), sid: decoded.sid };
    } else {
      const user = await User.findById(decoded.sub);
      if (!user || !user.isActive || user.isBlocked) throw unauthorized("Customer account unavailable.");
      req.actor = { type: "customer", id: user._id, role: user.role, userType: user.userType, sid: decoded.sid };
    }
    next();
  } catch (error) {
    if (isRedisDependencyError(error)) {
      return next(serviceUnavailable("Redis is unavailable, so this session cannot be verified. The request was not accepted without that check."));
    }
    next(error.isOperational ? error : unauthorized("Invalid or expired token."));
  }
};
const hasAdminPermission = (actor, permission) =>
  actor?.role === "super_admin" ||
  actor?.permissions?.includes("*") ||
  actor?.permissions?.includes(permission);

export const requirePermission = (permission) => (req, res, next) => {
  if (req.actor?.type !== "admin") return next(forbidden("Admin access required."));
  if (hasAdminPermission(req.actor, permission)) return next();
  return next(forbidden());
};
export const requireAnyPermission = (permissions = []) => (req, res, next) => {
  if (req.actor?.type !== "admin") return next(forbidden("Admin access required."));
  if (req.actor.role === "super_admin" || req.actor.permissions?.includes("*") || permissions.some((permission) => req.actor.permissions?.includes(permission))) return next();
  return next(forbidden());
};