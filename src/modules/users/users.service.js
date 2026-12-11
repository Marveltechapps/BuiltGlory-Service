import { createService } from "../../services/service.factory.js";
import { repository } from "./users.repository.js";
import { conflict, domainError } from "./users.error.js";
import { missingKycDocuments } from "../../services/complianceRules.service.js";
import { deleteObject, storageKeyFromUrl } from "../../services/storage.service.js";
import { Document } from "../documents/documents.model.js";
import { logger } from "../../config/logger.js";
import { User } from "./users.model.js";
import { getRedis } from "../../config/redis.js";

const baseService = createService({ collection: "users", repository, workflowField: null, workflowMap: null, ownerField: null });
const PROFILE_FIELDS = ["name", "email", "city", "state", "country", "latitude", "longitude", "userType", "role", "profilePhoto", "assignedTo"];
/** Fields a signed-in customer may change. Block, assignment and KYC review stay on admin routes. */
const CUSTOMER_PATCH_FIELDS = [
  "name", "email", "phone", "phoneNormalized", "mobileNumber",
  "city", "state", "country", "latitude", "longitude", "profilePhoto",
  "userType", "role", "bankDetails", "notificationPreferences", "preferences", "privacy"
];
const SPARSE_UNIQUE_CONTACT_FIELDS = ["email", "mobileNumber", "phoneNormalized", "phone"];

const digitsOnly = (value) => String(value || "").replace(/\D/g, "");

const normalizeProfilePhoneFields = (data = {}) => {
  const patch = { ...data };
  const rawPhone = patch.mobileNumber ?? patch.phone ?? patch.phoneNormalized;
  if (rawPhone === undefined) return patch;

  if (rawPhone === null || rawPhone === "") {
    patch.phone = null;
    patch.mobileNumber = null;
    patch.phoneNormalized = null;
    return patch;
  }

  const digits = digitsOnly(rawPhone);
  const localNumber = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;
  if (!/^\d{10}$/.test(localNumber)) {
    throw domainError("Phone number must be a valid 10-digit Indian mobile number.", [
      { field: "mobileNumber", message: "Enter a valid 10-digit phone number." }
    ]);
  }

  patch.mobileNumber = localNumber;
  patch.phoneNormalized = `91${localNumber}`;
  patch.phone = `+91 ${localNumber}`;
  return patch;
};

/**
 * Sparse unique indexes treat explicit `null` as a real indexed value.
 * Clearing a contact field must $unset it; otherwise the second user who
 * saves `email: null` (or phone: null) gets an E11000 duplicate-key error.
 */
const buildProfileMongoUpdate = (data = {}) => {
  const $set = {};
  const $unset = {};

  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (SPARSE_UNIQUE_CONTACT_FIELDS.includes(key) && (value === null || value === "")) {
      $unset[key] = "";
      continue;
    }
    if (key === "email" && typeof value === "string") {
      $set.email = value.trim().toLowerCase();
      continue;
    }
    $set[key] = value;
  }

  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  return update;
};

const assertUniqueContactFields = async (userId, patch) => {
  const checks = [];
  if (patch.email) {
    checks.push({
      field: "email",
      filter: { email: String(patch.email).toLowerCase().trim(), _id: { $ne: userId } },
      message: "This email is already registered to another account."
    });
  }
  if (patch.mobileNumber || patch.phoneNormalized) {
    const mobileNumber = patch.mobileNumber || digitsOnly(patch.phoneNormalized).slice(-10);
    const phoneNormalized = patch.phoneNormalized || `91${mobileNumber}`;
    checks.push({
      field: "mobileNumber",
      filter: {
        _id: { $ne: userId },
        $or: [
          { mobileNumber },
          { phoneNormalized },
          { phone: mobileNumber },
          { phone: `+91 ${mobileNumber}` }
        ]
      },
      message: "This phone number is already registered to another account. Sign in with that phone number instead."
    });
  }

  for (const check of checks) {
    const existing = await User.findOne(check.filter).select("_id email mobileNumber phoneNormalized");
    if (existing) {
      logger.warn({
        event: "user_profile_unique_conflict",
        userId: String(userId),
        field: check.field,
        conflictingUserId: String(existing._id)
      });
      throw conflict(check.message, [{ field: check.field, message: check.message }]);
    }
  }
};

const NOTIFICATION_CHANNELS = ["sms", "whatsapp", "email", "push", "in_app"];
const channelPreference = (value = {}) => {
  const source = typeof value?.toObject === "function" ? value.toObject() : value || {};
  return {
    transactional: source.transactional !== false,
    marketing: Boolean(source.marketing),
    ...(source.optedOutAt ? { optedOutAt: source.optedOutAt } : {})
  };
};
const mergeCustomerPreferences = async (id, data) => {
  if (!data.notificationPreferences && !data.preferences && !data.privacy) return data;
  const current = await User.findById(id).lean();
  const next = { ...data };
  if (data.notificationPreferences) {
    const merged = {};
    for (const channel of NOTIFICATION_CHANNELS) {
      merged[channel] = {
        ...channelPreference(current?.notificationPreferences?.[channel]),
        ...(data.notificationPreferences[channel] || {})
      };
    }
    if (current?.notificationPreferences?.unsubscribeToken) merged.unsubscribeToken = current.notificationPreferences.unsubscribeToken;
    next.notificationPreferences = merged;
  }
  if (data.preferences) next.preferences = { ...(current?.preferences || {}), ...data.preferences };
  if (data.privacy) next.privacy = { ...(current?.privacy || {}), ...data.privacy };
  return next;
};
const rollupKycStatus = (documents = []) => {
  if (!documents.length) return "not_submitted";
  if (documents.some((doc) => doc.status === "rejected")) return "rejected";
  if (documents.every((doc) => doc.status === "verified")) return "verified";
  return "pending";
};

const deletionStatusOf = (user) => {
  const status = user.accountDeletion;
  if (!status) return { status: "none", verificationStatus: "not_started" };
  return typeof status.toObject === "function" ? status.toObject() : status;
};

const deleteReplacedProfilePhoto = async ({ userId, oldUrl, newUrl, actor }) => {
  if (!oldUrl || oldUrl === newUrl) return;
  const key = storageKeyFromUrl(oldUrl);
  if (key) await deleteObject({ key });
  await Document.updateMany(
    {
      ownerType: "user",
      ownerId: userId,
      documentType: "profile_photo",
      isDeleted: { $ne: true },
      ...(oldUrl ? { $or: [{ url: oldUrl }, ...(key ? [{ storageKey: key }] : [])] } : {})
    },
    { $set: { isDeleted: true, deletedAt: new Date(), deletedBy: actor?.id || userId } }
  );
};

/** Tells clients whether this account can sign in with a password, without returning the hash. */
export async function attachPasswordFlag(user) {
  const id = user?._id || user?.id;
  const secret = id ? await User.findById(id).select("+passwordHash passwordUpdatedAt") : null;
  const plain = user?.toJSON ? user.toJSON() : { ...(user || {}) };
  plain.hasPassword = Boolean(secret?.passwordHash || secret?.passwordUpdatedAt);
  delete plain.passwordHash;
  return plain;
}

export const service = {
  ...baseService,
  attachPasswordFlag,
  async update(id, data, actor, req) {
    const customerPatch = {};
    for (const field of CUSTOMER_PATCH_FIELDS) {
      if (data[field] !== undefined) customerPatch[field] = data[field];
    }
    const beforePhoto = customerPatch.profilePhoto !== undefined ? await repository.findById(id) : null;
    const normalized = normalizeProfilePhoneFields(await mergeCustomerPreferences(id, customerPatch));
    if (normalized.mobileNumber) {
      const current = await User.findById(id).select("mobileNumber").lean();
      if (current?.mobileNumber && current.mobileNumber !== normalized.mobileNumber) {
        const verified = await getRedis().get(`phone-change-verified:91${normalized.mobileNumber}`);
        if (!verified) throw domainError("Verify the new phone number before saving it.");
        await getRedis().del(`phone-change-verified:91${normalized.mobileNumber}`);
      }
    }
    const mongoUpdate = buildProfileMongoUpdate(normalized);
    const setFields = mongoUpdate.$set || {};
    logger.info({
      event: "user_profile_update_start",
      userId: String(id),
      fields: [
        ...Object.keys(setFields),
        ...Object.keys(mongoUpdate.$unset || {}).map((key) => `unset:${key}`)
      ]
    });
    const latitude = Number(setFields.latitude);
    const longitude = Number(setFields.longitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
      setFields.location = { type: "Point", coordinates: [longitude, latitude] };
      mongoUpdate.$set = setFields;
    }
    if (!Object.keys(mongoUpdate).length) {
      throw domainError("No profile fields were provided to update.");
    }
    await assertUniqueContactFields(id, { ...setFields });
    const updated = await baseService.update(id, mongoUpdate, actor, req);
    if (beforePhoto && customerPatch.profilePhoto !== beforePhoto.profilePhoto) {
      await deleteReplacedProfilePhoto({ userId: id, oldUrl: beforePhoto.profilePhoto, newUrl: customerPatch.profilePhoto, actor });
    }
    logger.info({ event: "user_profile_update_success", userId: String(id) });
    return updated;
  },
  /**
   * Links KYC files the customer already uploaded (POST /documents, purpose kyc)
   * onto their profile and marks the review as pending. Customers cannot set verified.
   * Government ID numbers are not stored; the files are the record.
   */
  async submitKyc(id, data, actor, req) {
    const items = Array.isArray(data?.documents) ? data.documents : [];
    if (!items.length) throw domainError("Upload at least one KYC document.");
    const ids = [...new Set(items.map((item) => String(item.documentId)))];
    const files = await Document.find({
      _id: { $in: ids },
      ownerType: "user",
      ownerId: id,
      purpose: "kyc",
      isDeleted: { $ne: true }
    });
    if (files.length !== ids.length) throw domainError("One or more KYC files could not be found on your account.");
    const byId = new Map(files.map((file) => [String(file._id), file]));
    const user = await repository.findById(id);
    const incomingTypes = new Set(items.map((item) => item.type));
    const kept = (user.kycDocuments || []).filter((doc) => {
      const type = doc.type || doc.documentType;
      return doc.status === "verified" || !incomingTypes.has(type);
    });
    const now = new Date();
    for (const item of items) {
      const file = byId.get(String(item.documentId));
      kept.push({
        name: file.fileName || item.type,
        type: item.type,
        documentType: item.type,
        documentId: file._id,
        status: "uploaded",
        uploadedAt: now
      });
    }
    return baseService.update(id, {
      kycDocuments: kept.slice(-10),
      kycStatus: "pending",
      kycSubmittedAt: now,
      kycRejectionReason: null
    }, actor, req);
  },
  async updateProfile(id, data, actor, req) {
    const before = data.profilePhoto !== undefined ? await repository.findById(id) : null;
    const patch = {};
    for (const field of PROFILE_FIELDS) {
      if (data[field] !== undefined) patch[field] = field === "assignedTo" && !data[field] ? null : data[field];
    }
    if (!Object.keys(patch).length) throw domainError("No supported user profile fields were provided.");
    const updated = await baseService.update(id, patch, actor, req);
    if (before && data.profilePhoto !== before.profilePhoto) {
      await deleteReplacedProfilePhoto({ userId: id, oldUrl: before.profilePhoto, newUrl: data.profilePhoto, actor });
    }
    return updated;
  },
  async exportProfile(id, actor) {
    const user = await repository.findById(id);
    const profile = typeof user.toObject === "function" ? user.toObject() : user;
    return {
      exportedAt: new Date(),
      exportedBy: actor?.id || null,
      user: profile
    };
  },
  async getAccountDeletionStatus(id) {
    const user = await repository.findById(id);
    return deletionStatusOf(user);
  },
  async requestAccountDeletion(id, data, actor, req) {
    const user = await repository.findById(id);
    const current = deletionStatusOf(user);
    if (current.status === "requested") throw domainError("Account deletion has already been requested.");
    const now = new Date();
    const scheduledDeletionAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const accountDeletion = {
      status: "requested",
      reason: data.reason || null,
      verificationStatus: "pending",
      requestedAt: now,
      scheduledDeletionAt,
      cancelledAt: null,
      completedAt: null,
      lastUpdatedBy: actor.id
    };
    const updated = await baseService.update(id, { accountDeletion }, actor, req);
    return deletionStatusOf(updated);
  },
  async cancelAccountDeletion(id, actor, req) {
    const user = await repository.findById(id);
    const current = deletionStatusOf(user);
    if (current.status !== "requested") throw domainError("There is no active account deletion request to cancel.");
    if (current.scheduledDeletionAt && new Date(current.scheduledDeletionAt).getTime() < Date.now()) throw domainError("The account deletion grace period has expired.");
    const accountDeletion = {
      ...current,
      status: "cancelled",
      verificationStatus: "not_started",
      cancelledAt: new Date(),
      lastUpdatedBy: actor.id
    };
    const updated = await baseService.update(id, { accountDeletion }, actor, req);
    return deletionStatusOf(updated);
  },
  /**
   * Completes overdue deletion requests: anonymises PII, deactivates account, marks completed.
   * Invoked by the scheduled jobs runner (not by customer API).
   */
  async completeDueAccountDeletions(now = new Date()) {
    const due = await User.find({
      "accountDeletion.status": "requested",
      "accountDeletion.scheduledDeletionAt": { $lte: now },
      anonymizedAt: { $exists: false },
      isDeleted: { $ne: true }
    }).limit(100);
    const results = [];
    for (const user of due) {
      const stamp = Date.now().toString(36);
      user.name = "Deleted User";
      user.email = null;
      user.phone = null;
      user.phoneNormalized = null;
      user.mobileNumber = null;
      user.profilePhoto = null;
      user.bankDetails = undefined;
      user.pushDevices = [];
      user.isActive = false;
      user.anonymizedAt = now;
      user.accountDeletion = {
        ...(typeof user.accountDeletion?.toObject === "function" ? user.accountDeletion.toObject() : user.accountDeletion || {}),
        status: "completed",
        completedAt: now,
        verificationStatus: "verified"
      };
      // Keep a unique inert phoneNormalized so unique indexes stay valid when present.
      user.phoneNormalized = `deleted-${user._id}-${stamp}`;
      await user.save();
      results.push(String(user._id));
    }
    return { completed: results.length, userIds: results };
  },
  async block(id, data, actor, req) {
    if (data.isBlocked && !data.blockedReason) throw domainError("Blocking a user requires a reason.");
    return baseService.update(id, { isBlocked: data.isBlocked, blockedReason: data.isBlocked ? data.blockedReason : null }, actor, req);
  },
  async assign(id, data, actor, req) {
    if (!data.assignedTo) throw domainError("Assignment requires assignedTo.");
    return baseService.update(id, { assignedTo: data.assignedTo }, actor, req);
  },
  async updateKyc(id, data, actor, req) {
    const user = await repository.findById(id);
    const docs = user.kycDocuments || [];
    for (const update of data.documentUpdates || []) {
      const key = String(update.documentId);
      const doc =
        docs.id?.(update.documentId) ||
        docs.find((item) => String(item._id) === key || String(item.documentId) === key);
      if (doc) {
        doc.status = update.status;
        doc.rejectionReason = update.rejectionReason;
        if (update.status === "verified") {
          doc.verifiedAt = new Date();
          doc.verifiedBy = actor.id;
        }
      }
    }
    const kycStatus = data.status || rollupKycStatus(docs);
    if (kycStatus === "verified") {
      const missing = missingKycDocuments({ ...user.toObject(), kycDocuments: docs });
      if (missing.length) throw domainError("Required KYC documents are missing.", missing.map((field) => ({ field, message: "Required KYC document is not verified." })));
    }
    if (kycStatus === "rejected" && !data.notes && !docs.some((doc) => doc.rejectionReason)) throw domainError("Rejected KYC requires a rejection reason.");
    const previousStatus = user.kycStatus;
    const updated = await baseService.update(id, { kycDocuments: docs, kycStatus, kycVerifiedAt: kycStatus === "verified" ? new Date() : user.kycVerifiedAt, kycRejectionReason: kycStatus === "rejected" ? data.notes : null }, actor, req);
    import("../../realtime/chatSocket.js")
      .then((mod) => mod.publishCustomerRecords(id, ["profile", "enquiries", "deals"]))
      .catch(() => {});
    if (kycStatus !== previousStatus && ["verified", "rejected"].includes(kycStatus)) {
      const verified = kycStatus === "verified";
      const title = verified ? "KYC verified" : "KYC rejected";
      const message = verified
        ? "Your KYC documents have been verified. You can continue with your purchase."
        : `Your KYC was rejected${data.notes ? `: ${data.notes}` : ""}. Please upload your documents again.`;
      const event = verified ? "kyc_verified" : "kyc_rejected";
      import("../../services/notification.service.js")
        .then(({ enqueueInAppAndPush }) => enqueueInAppAndPush({
          userId: user._id,
          event,
          recipient: String(user._id),
          templateId: event,
          title,
          message,
          payload: { title, message, body: message, status: kycStatus, screen: "profile", createdAt: new Date().toISOString() }
        }))
        .catch((error) => logger.warn({ event: "kyc_notification_failed", userId: String(user._id), error: error?.message }));
    }
    return updated;
  },
  async updateFema(id, data, actor, req) {
    const user = await repository.findById(id);
    if (!["nri", "pio"].includes(user.userType)) throw domainError("FEMA compliance applies only to NRI/PIO users.");
    if (!data.status) throw domainError("FEMA status is required.");
    return baseService.update(id, { femaCompliance: { status: data.status, notes: data.notes, checkedBy: actor.id, checkedAt: new Date() } }, actor, req);
  },
  async registerPushToken(id, data, actor, req) {
    const { createHash } = await import("node:crypto");
    const { Device } = await import("./users.device.model.js");
    const user = await repository.findById(id);
    const devices = [...(user.pushDevices || [])];
    const now = new Date();
    const index = devices.findIndex((device) => device.token === data.token);
    const entry = {
      token: data.token,
      platform: data.platform || "android",
      deviceId: data.deviceId || null,
      updatedAt: now
    };
    if (index >= 0) devices[index] = { ...devices[index], ...entry };
    else devices.push(entry);
    const trimmed = devices
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 10);
    const updated = await baseService.update(id, { pushDevices: trimmed }, actor, req);
    // A device belongs to whoever signed in on it last: stop the previous account's pushes reaching it.
    const { User } = await import("./users.model.js");
    await User.updateMany({ _id: { $ne: user._id }, "pushDevices.token": data.token }, { $pull: { pushDevices: { token: data.token } } });

    const tokenHash = createHash("sha256").update(data.token).digest("hex");
    await Device.findOneAndUpdate(
      { tokenHash },
      {
        $set: {
          token: data.token,
          tokenHash,
          userId: user._id,
          platform: data.platform || "android",
          deviceId: data.deviceId || undefined,
          appVersion: req?.headers?.["x-app-version"] || undefined,
          lastSeenAt: now
        },
        $unset: { invalidatedAt: 1, invalidReason: 1 }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    const live = await Device.find({ userId: user._id, invalidatedAt: null }).sort({ lastSeenAt: -1 });
    if (live.length > 10) {
      const stale = live.slice(10);
      await Device.updateMany(
        { _id: { $in: stale.map((item) => item._id) } },
        { $set: { invalidatedAt: now, invalidReason: "max_devices_exceeded" } }
      );
    }
    return { registered: true, tokenCount: updated.pushDevices?.length || 0 };
  },
  async removePushToken(id, data, actor, req) {
    const { createHash } = await import("node:crypto");
    const { Device } = await import("./users.device.model.js");
    const user = await repository.findById(id);
    const pushDevices = (user.pushDevices || []).filter((device) => device.token !== data.token);
    const updated = await baseService.update(id, { pushDevices }, actor, req);
    if (data.token) {
      const tokenHash = createHash("sha256").update(data.token).digest("hex");
      await Device.findOneAndUpdate(
        { tokenHash },
        { $set: { invalidatedAt: new Date(), invalidReason: "user_removed" } }
      );
    }
    return { removed: pushDevices.length !== (user.pushDevices || []).length, tokenCount: updated.pushDevices?.length || 0 };
  }
};