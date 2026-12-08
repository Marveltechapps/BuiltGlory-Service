import { NRI_SERVICE_KEYS } from "./care.constants.js";

/**
 * Customer-side NRI purchase choices (`BuyEnquiry.nri`, or the older `NRI plan: …` enquiryTypes tags) expressed as
 * the dashboard's buy-enquiry care fields, so web/app NRI enquiries show up in the dashboard without manual entry.
 */

const PLAN_TO_MANAGEMENT = { self: "buy_only", maintain: "buy_maintenance" };
const MANAGEMENT_TO_PLAN = { buy_only: "self", buy_maintenance: "maintain" };

/** First matching rule wins, so "Plumbing & electrical repairs" is `repairs`, not `bills_dues`. */
const SERVICE_RULES = [
  [/tenant|rent/, "tenant_rent"],
  [/pest/, "pest_control"],
  [/repair|plumb/, "repairs"],
  [/clean|upkeep/, "cleaning"],
  [/inspect/, "inspection"],
  [/document/, "document_custody"],
  [/\bkey/, "key_custody"],
  [/bill|dues|electric|water|tax/, "bills_dues"]
];

export const nriServiceKey = (label) => {
  const value = String(label || "").trim().toLowerCase();
  if (NRI_SERVICE_KEYS.includes(value)) return value;
  return SERVICE_RULES.find(([rx]) => rx.test(value))?.[1] || null;
};

const fromTags = (tags = []) => {
  const read = (prefix) => tags.filter((t) => typeof t === "string" && t.startsWith(prefix)).map((t) => t.slice(prefix.length).trim());
  const plan = read("NRI plan:")[0];
  if (!plan) return null;
  return {
    plan: /maintenance/i.test(plan) ? "maintain" : "self",
    country: read("NRI country:")[0] || null,
    services: read("NRI services:").flatMap((t) => t.split(";")).map((s) => s.trim()).filter(Boolean)
  };
};

/** Mongo filter for enquiries that carry NRI purchase choices. */
export const NRI_ENQUIRY_FILTER = { $or: [{ "nri.plan": { $in: ["self", "maintain"] } }, { enquiryTypes: /^NRI plan:/ }] };

/** Dashboard care defaults for an enquiry, or null when the customer made no NRI choice. */
export const nriCareFromEnquiry = (enquiry) => {
  const nri = enquiry?.nri?.plan ? enquiry.nri : fromTags(enquiry?.enquiryTypes);
  if (!nri?.plan || !PLAN_TO_MANAGEMENT[nri.plan]) return null;
  const services = [...new Set((nri.services || []).map(nriServiceKey).filter(Boolean))];
  return {
    nri: true,
    management: PLAN_TO_MANAGEMENT[nri.plan],
    ...(nri.country ? { country: nri.country } : {}),
    ...(services.length ? { services } : {})
  };
};

/** Saved care data wins over what the customer chose. */
export const withNriDefaults = (enquiry, data = {}) => {
  const derived = nriCareFromEnquiry(enquiry);
  return derived ? { ...derived, ...data } : data;
};

/** `$set` for the enquiry when an admin changes the plan or country, so the customer sees the same choice. */
export const enquiryNriPatchFromCare = (patch = {}) => {
  const set = {};
  if (MANAGEMENT_TO_PLAN[patch.management]) set["nri.plan"] = MANAGEMENT_TO_PLAN[patch.management];
  if (typeof patch.country === "string" && patch.country.trim()) set["nri.country"] = patch.country.trim().slice(0, 80);
  if (Object.keys(set).length) set["nri.planUpdatedAt"] = new Date();
  return set;
};
