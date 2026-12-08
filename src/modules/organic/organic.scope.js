import mongoose from "mongoose";
import { CareExtension } from "../care/care.extension.model.js";
import { OrganicLeadTag } from "./organic.leadTag.model.js";
import { forbidden } from "./organic.error.js";

const ORGANIC_SOURCES = new Set(["organic_expert", "organic_explore", "organic_build"]);

const textLooksOrganic = (value) => /organic/i.test(String(value || ""));

const toObjectIds = (ids) => ids
  .filter((id) => mongoose.Types.ObjectId.isValid(id))
  .map((id) => new mongoose.Types.ObjectId(String(id)));

/**
 * Entity ids that an organic_advisor may see for buy enquiries or callbacks.
 * Sources: OrganicLeadTag rows, care extension markers, and text fields that mention organic.
 */
export const organicEntityIds = async (kind, docs = []) => {
  const ids = docs.map((doc) => String(doc._id || doc.id)).filter(Boolean);
  if (!ids.length) return new Set();
  const objectIds = toObjectIds(ids);

  const [tags, extensions] = await Promise.all([
    OrganicLeadTag.find({ kind, entityId: { $in: objectIds } }).select("entityId source").lean(),
    CareExtension.find({
      entityType: kind,
      entityId: { $in: objectIds },
      isDeleted: { $ne: true }
    }).select("entityId data").lean()
  ]);

  const allowed = new Set(
    tags.filter((tag) => ORGANIC_SOURCES.has(tag.source)).map((tag) => String(tag.entityId))
  );

  for (const ext of extensions) {
    const data = ext.data || {};
    if (data.organic || ORGANIC_SOURCES.has(data.source) || textLooksOrganic(data.source) || textLooksOrganic(data.tab)) {
      allowed.add(String(ext.entityId));
    }
  }

  for (const doc of docs) {
    const id = String(doc._id || doc.id);
    if (allowed.has(id)) continue;
    const blob = [
      doc.reason,
      doc.message,
      doc.sourceScreen,
      doc.source,
      ...(Array.isArray(doc.enquiryTypes) ? doc.enquiryTypes : []),
      doc.propertySnapshot?.type
    ].join(" ");
    if (textLooksOrganic(blob) || doc.propertySnapshot?.type === "organic_home") allowed.add(id);
  }

  return allowed;
};

export const assertOrganicAdvisorAccess = async (actor, kind, doc) => {
  if (!actor || actor.role !== "organic_advisor") return;
  const allowed = await organicEntityIds(kind, [doc]);
  if (!allowed.has(String(doc._id || doc.id))) throw forbidden("Organic advisors can only access organic leads.");
};

export const filterOrganicAdvisorList = async (actor, kind, result) => {
  if (!actor || actor.role !== "organic_advisor") return result;
  const rows = Array.isArray(result?.data) ? result.data : [];
  const allowed = await organicEntityIds(kind, rows);
  const data = rows.filter((row) => allowed.has(String(row._id || row.id)));
  return {
    ...result,
    data,
    meta: {
      ...(result.meta || {}),
      total: data.length,
      filteredFor: "organic_advisor"
    }
  };
};
