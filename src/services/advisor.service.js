import { Admin } from "../modules/admins/admins.model.js";

/** Customer-facing advisor card: `{ name, phone, rating, ratingCount }` or null. */
export const toAdvisorSummary = (admin) => (admin
  ? {
    name: admin.name || null,
    phone: admin.phone || null,
    rating: admin.publicProfile?.rating ?? null,
    ratingCount: admin.publicProfile?.ratingCount ?? 0
  }
  : null);

export const advisorSummaryById = async (adminId) => {
  if (!adminId) return null;
  const admin = await Admin.findById(adminId).select("name phone publicProfile").lean();
  return toAdvisorSummary(admin);
};

export const advisorSummariesByIds = async (adminIds = []) => {
  const ids = [...new Set(adminIds.filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const admins = await Admin.find({ _id: { $in: ids } }).select("name phone publicProfile").lean();
  return new Map(admins.map((admin) => [String(admin._id), toAdvisorSummary(admin)]));
};
