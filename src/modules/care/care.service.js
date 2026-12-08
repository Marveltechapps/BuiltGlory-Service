import mongoose from "mongoose";
import { makeReferenceId } from "../../utils/id.js";
import { badRequest, domainError, forbidden, notFound } from "../error/error.model.js";
import { ContentItem } from "../content/content.model.js";
import { SellRequest } from "../sellRequests/sellRequests.model.js";
import { User } from "../users/users.model.js";
import { Callback } from "../callbacks/callbacks.model.js";
import { Visit } from "../visits/visits.model.js";
import { BuyEnquiry } from "../buyEnquiries/buyEnquiries.model.js";
import { Property } from "../properties/properties.model.js";
import { Acquisition } from "../acquisitions/acquisitions.model.js";
import { Admin } from "../admins/admins.model.js";
import { SearchHistory } from "../search/search.searchHistory.model.js";
import { MonitorHome } from "../monitoring/monitoring.home.model.js";
import { CareExtension } from "./care.extension.model.js";
import { CareStaff } from "./care.staff.model.js";
import { CareSettings } from "./care.settings.model.js";
import { OfferBanner } from "./care.offerBanner.model.js";
import { SavedSearchAlert } from "./care.savedSearchAlert.model.js";
import { NotificationTemplate } from "./care.notificationTemplate.model.js";
import { NriContract } from "./care.nriContract.model.js";
import { CareEscalation } from "./care.escalation.model.js";
import { toPublic, toPublicList } from "./care.serialize.js";
import { NRI_ENQUIRY_FILTER, enquiryNriPatchFromCare, nriCareFromEnquiry, withNriDefaults } from "./care.nriEnquiry.js";
import {
  ADMIN_ROLE_TO_STAFF_ROLE,
  BANNER_CONTENT_LINK_TYPES,
  BANNER_LIVE_PLACEMENTS,
  BANNER_SLUG_PREFIX,
  CARE_ENTITY_TYPES,
  CARE_SETTINGS_KEY,
  DEFAULT_CARE_FILTERS,
  DEFAULT_CARE_SETTINGS,
  DEFAULT_HOME_CONTENT,
  DEFAULT_NOTIFICATION_TEMPLATES,
  NOTIFICATION_EVENTS,
  NRI_FORWARD_TRANSITIONS,
  NRI_MONITOR_STATUSES
} from "./care.constants.js";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ------------------------------------------------------------------ generic helpers

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const isPlainObject = (value) => {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Objects merge key by key, arrays and scalars replace, `null` sets null, `undefined` is ignored. */
export const deepMerge = (base, patch) => {
  if (!isPlainObject(patch)) return patch === undefined ? base : patch;
  const out = isPlainObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (isPlainObject(value)) out[key] = deepMerge(isPlainObject(out[key]) ? out[key] : {}, value);
    else out[key] = value;
  }
  return out;
};

const stableStringify = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};
const sameJson = (a, b) => stableStringify(clone(a) ?? null) === stableStringify(clone(b) ?? null);

const validObjectId = (value) => mongoose.isValidObjectId(value) && String(new mongoose.Types.ObjectId(String(value))) === String(value).toLowerCase();
const oid = (value) => new mongoose.Types.ObjectId(String(value));
const idStr = (value) => (value == null ? null : String(value));
const iso = (value) => (value ? new Date(value).toISOString() : null);
const todayUtc = (now = new Date()) => now.toISOString().slice(0, 10);

const can = (actor, permission) =>
  actor?.role === "super_admin" || actor?.permissions?.includes("*") || Boolean(actor?.permissions?.includes(permission));

const actorId = (actor) => (actor?.id ? oid(actor.id) : undefined);

const isDuplicateKey = (error) => error?.code === 11000;

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ------------------------------------------------------------------ settings (singleton)

const settingsDefaults = () => ({
  sla: { ...DEFAULT_CARE_SETTINGS.sla },
  escalation: { ...DEFAULT_CARE_SETTINGS.escalation, channels: [...DEFAULT_CARE_SETTINGS.escalation.channels] },
  filters: clone(DEFAULT_CARE_FILTERS),
  home: clone(DEFAULT_HOME_CONTENT),
  categories: []
});

/** Reads the singleton, inserting the defaults (no sample content) on first access. */
export const ensureSettings = async () => {
  const insert = () => CareSettings.findOneAndUpdate(
    { key: CARE_SETTINGS_KEY },
    { $setOnInsert: settingsDefaults() },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  try {
    return await insert();
  } catch (error) {
    if (isDuplicateKey(error)) return CareSettings.findOne({ key: CARE_SETTINGS_KEY });
    throw error;
  }
};

const mergedSettings = (doc) => {
  const raw = doc?.toObject ? doc.toObject() : doc || {};
  const defaults = settingsDefaults();
  return {
    sla: { ...defaults.sla, ...(raw.sla || {}) },
    escalation: {
      ...defaults.escalation,
      ...(raw.escalation || {}),
      channels: raw.escalation?.channels?.length ? [...raw.escalation.channels] : defaults.escalation.channels,
      managerId: raw.escalation?.managerId ? String(raw.escalation.managerId) : null
    },
    filters: deepMerge(defaults.filters, raw.filters || {}),
    home: deepMerge(defaults.home, raw.home || {}),
    categories: Array.isArray(raw.categories) ? raw.categories : [],
    updatedAt: raw.updatedAt
  };
};

const settingsSections = {
  settings: (m) => ({ sla: m.sla, escalation: m.escalation }),
  filters: (m) => m.filters,
  home: (m) => ({ ...m.home, updatedAt: iso(m.updatedAt) }),
  categories: (m) => [...m.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
};

// ------------------------------------------------------------------ names / staff

const staffRow = (row) => {
  const out = { id: String(row._id || row.id), name: row.name, role: row.role, phone: row.phone || "" };
  if (row.vehicle) out.vehicle = row.vehicle;
  if (row.trade) out.trade = row.trade;
  return out;
};

const resolveNames = async (ids) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter(validObjectId);
  const names = new Map();
  if (!unique.length) return names;
  const [admins, staff] = await Promise.all([
    Admin.find({ _id: { $in: unique } }).select("name").lean(),
    CareStaff.find({ _id: { $in: unique } }).select("name").lean()
  ]);
  for (const row of [...staff, ...admins]) names.set(String(row._id), row.name);
  return names;
};

// ------------------------------------------------------------------ extensions

const ENTITY_MODELS = {
  callbacks: Callback,
  visits: Visit,
  sellRequests: SellRequest,
  properties: Property,
  users: User,
  buyEnquiries: BuyEnquiry
};

const assertEntityType = (type) => {
  if (!CARE_ENTITY_TYPES.includes(type)) throw badRequest("Unknown care entity type.", [{ field: "type", message: "Unsupported type" }]);
};

const assertEntityExists = async (type, id) => {
  assertEntityType(type);
  const exists = await ENTITY_MODELS[type].exists({ _id: id, isDeleted: { $ne: true } });
  if (!exists) throw notFound(`${type} record not found.`);
};

const extByIds = async (type, ids) => {
  const map = new Map();
  if (!ids.length) return map;
  const rows = await CareExtension.find({ entityType: type, entityId: { $in: ids } }).notDeleted().lean();
  for (const row of rows) map.set(String(row.entityId), row.data || {});
  if (type === "buyEnquiries") {
    const enquiries = await BuyEnquiry.find({ _id: { $in: ids }, ...NRI_ENQUIRY_FILTER }).select("nri enquiryTypes").lean();
    for (const enquiry of enquiries) map.set(String(enquiry._id), withNriDefaults(enquiry, map.get(String(enquiry._id))));
  }
  return map;
};

/** Enquiry NRI choices merged under every saved buy-enquiry extension (and added where none is saved yet). */
const buyEnquiryExtMap = async (stored) => {
  const enquiries = await BuyEnquiry.find({ isDeleted: { $ne: true }, ...NRI_ENQUIRY_FILTER }).select("nri enquiryTypes").lean();
  const merged = { ...stored };
  for (const enquiry of enquiries) merged[String(enquiry._id)] = withNriDefaults(enquiry, stored[String(enquiry._id)]);
  return merged;
};

/** An admin's plan / country change is written back to the enquiry the customer sees. */
const syncEnquiryNri = async (id, patch) => {
  const set = enquiryNriPatchFromCare(patch);
  if (!Object.keys(set).length) return;
  const enquiry = await BuyEnquiry.findById(id).select("nri enquiryTypes").lean();
  if (!set["nri.plan"]) {
    const current = nriCareFromEnquiry(enquiry);
    if (!current) return;
    set["nri.plan"] = current.management === "buy_maintenance" ? "maintain" : "self";
  }
  await BuyEnquiry.updateOne({ _id: id }, { $set: set });
};

const upsertExtData = async (type, id, patch, actor) => {
  const entityId = oid(id);
  const run = async () => {
    const existing = await CareExtension.findOne({ entityType: type, entityId }).lean();
    const data = deepMerge(existing?.data || {}, patch);
    await CareExtension.findOneAndUpdate(
      { entityType: type, entityId },
      {
        $set: { data, updatedBy: actorId(actor), isDeleted: false, deletedAt: null },
        $setOnInsert: { referenceId: makeReferenceId("careExtensions") }
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
    return data;
  };
  try {
    return await run();
  } catch (error) {
    if (isDuplicateKey(error)) return run();
    throw error;
  }
};

// ------------------------------------------------------------------ sell journey helpers (mirrors the dashboard)

export const journeyFrom = (care, backendStatus) => {
  if (care?.journey) return care.journey;
  switch (backendStatus) {
    case "draft": return { status: "draft" };
    case "new": return { status: "in_review", reviewStep: "submitted" };
    case "under_review": return { status: "in_review", reviewStep: "verification_call" };
    case "changes_requested": return { status: "in_review", reviewStep: "document_verification" };
    case "accepted":
    case "approved": return { status: "offer_due" };
    case "sold": return { status: "sold" };
    default: return { status: "withdrawn" };
  }
};

const sellPropertyTypeFrom = (raw) => {
  const v = String(raw ?? "").toLowerCase();
  if (v.includes("villa")) return "villa";
  if (v.includes("plot") || v.includes("land")) return "plot";
  if (v.includes("commercial") || v.includes("office") || v.includes("shop")) return "commercial";
  if (v.includes("apartment") || v.includes("flat")) return "apartment";
  return "independent_house";
};

const hasContent = (value) => {
  if (value == null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return String(value).trim() !== "";
};

const WIZARD_BLOCKS = [
  ["address", (s) => hasContent(s.address?.city) || hasContent(s.address?.street) || hasContent(s.address?.locality)],
  ["type", (s) => hasContent(s.propertyType)],
  ["details", (s) => hasContent(s.specifications) || hasContent(s.description) || hasContent(s.ownershipType) || hasContent(s.possessionStatus)],
  ["amenities", (s) => hasContent(s.amenities)],
  ["photos", (s) => (s.photosCount || s.photos?.length || 0) > 0],
  ["price", (s) => Number(s.askingPrice) > 0]
];

const draftProgress = (sell) => {
  const done = WIZARD_BLOCKS.map(([key, test]) => [key, test(sell)]);
  const completed = done.filter(([, ok]) => ok);
  return {
    lastStep: completed.length ? completed[completed.length - 1][0] : "started",
    progress: Math.round((completed.length / WIZARD_BLOCKS.length) * 100)
  };
};

// ------------------------------------------------------------------ NRI helpers

const emptyOps = () => ({ keys: [], schedule: [], repairs: [], bills: [], tenant: null, documents: [], reports: [] });
const emptyBilling = () => ({ invoices: [], payments: [] });

const normalizeContract = (doc) => {
  const out = toPublic(doc);
  if (!out) return null;
  out.ops = { ...emptyOps(), ...(out.ops || {}) };
  out.billing = { ...emptyBilling(), ...(out.billing || {}) };
  out.quote = out.quote ?? null;
  out.handover = out.handover ?? null;
  out.ownerUserId = idStr(out.ownerUserId);
  out.enquiryId = idStr(out.enquiryId);
  out.property = { id: idStr(out.property?.id), title: out.property?.title || "", city: out.property?.city || "", sizeSqft: out.property?.sizeSqft ?? 0 };
  return out;
};

const canTransition = (from, to) => {
  if (from === to) return true;
  if (from === "ended") return false;
  if (to === "ended") return true;
  return (NRI_FORWARD_TRANSITIONS[from] || []).includes(to);
};

const validateBilling = (billing) => {
  const invoices = billing?.invoices || [];
  const payments = billing?.payments || [];
  for (const invoice of invoices) {
    if (invoice.status !== "paid") continue;
    const due = Number(invoice.amount || 0) + Number(invoice.gst || 0);
    const paid = payments.filter((p) => p.invoiceId === invoice.id).reduce((sum, p) => sum + Number(p.amount || 0), 0);
    if (paid < due) {
      throw domainError(`Invoice ${invoice.id} cannot be marked paid without payments covering ${due}.`, [{ field: "billing.invoices", message: "Missing or insufficient payment" }]);
    }
  }
};

const isRestrictedTechnician = (actor) => !can(actor, "nri.write") && !can(actor, "nri.quote");

const TECH_REPAIR_ALLOWED_FROM = ["approved", "in_progress"];
const TECH_REPAIR_ALLOWED_TO = ["in_progress", "done"];

const withoutKeys = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)));

/** technician_vendor may change ops.schedule[].status and ops.repairs[] status/notes only. */
const assertTechnicianPatch = (current, body) => {
  const bodyKeys = Object.keys(body).filter((k) => body[k] !== undefined);
  if (!bodyKeys.length || bodyKeys.some((k) => k !== "ops")) throw forbidden("Technicians may only update scheduled job status and repair progress.");
  const currentOps = { ...emptyOps(), ...(current.ops || {}) };
  const nextOps = deepMerge(currentOps, body.ops);

  if (!sameJson(withoutKeys(nextOps, ["schedule", "repairs"]), withoutKeys(currentOps, ["schedule", "repairs"]))) {
    throw forbidden("Technicians may only update scheduled job status and repair progress.");
  }

  const compareList = (key, mutable, validateStatus) => {
    const before = currentOps[key] || [];
    const after = nextOps[key] || [];
    if (before.length !== after.length) throw forbidden(`Technicians cannot add or remove ${key}.`);
    const byId = new Map(before.map((item) => [item.id, item]));
    for (const item of after) {
      const prev = byId.get(item.id);
      if (!prev) throw forbidden(`Technicians cannot add or remove ${key}.`);
      if (!sameJson(withoutKeys(item, mutable), withoutKeys(prev, mutable))) throw forbidden(`Technicians may only change ${mutable.join("/")} on ${key}.`);
      if (item.status !== prev.status) validateStatus(prev, item);
    }
  };
  compareList("schedule", ["status"], () => {});
  compareList("repairs", ["status", "notes", "labourNote"], (prev, item) => {
    if (!TECH_REPAIR_ALLOWED_FROM.includes(prev.status) || !TECH_REPAIR_ALLOWED_TO.includes(item.status)) {
      throw forbidden("Repairs can only move from approved/in_progress to in_progress/done.");
    }
  });
  return nextOps;
};

const upsertMonitoredHome = async (contract) => {
  const contractId = contract._id;
  const propertyId = contract.property?.id || undefined;
  const base = {
    title: contract.property?.title || "",
    city: contract.property?.city || "",
    ownerName: contract.ownerName || "",
    ownerPhone: contract.phone || "",
    ownerEmail: contract.email || ""
  };
  const run = async () => {
    let home = await MonitorHome.findOne({ contractId });
    if (!home && propertyId) home = await MonitorHome.findOne({ propertyId });
    if (home) {
      home.set({ ...base, contractId, isDeleted: false, deletedAt: null });
      if (propertyId) home.propertyId = propertyId;
      return home.save();
    }
    let organic = false;
    if (propertyId) {
      const property = await Property.findById(propertyId).select("type").lean();
      organic = property?.type === "organic_home";
    }
    return MonitorHome.create({ ...base, contractId, ...(propertyId ? { propertyId } : {}), organic });
  };
  try {
    return await run();
  } catch (error) {
    if (isDuplicateKey(error)) return run();
    throw error;
  }
};

// ------------------------------------------------------------------ banners

const bannerSlug = (id) => `${BANNER_SLUG_PREFIX}${id}`;

const isBannerLive = (banner, today = todayUtc()) =>
  Boolean(banner.enabled)
  && banner.startAt <= today
  && (!banner.endAt || banner.endAt >= today)
  && (banner.placements || []).some((p) => BANNER_LIVE_PLACEMENTS.includes(p));

const syncBannerContent = async (banner, { remove = false } = {}) => {
  const slug = bannerSlug(banner._id);
  const item = await ContentItem.findOne({ slug });
  if (remove || !isBannerLive(banner)) {
    if (!item) return null;
    let dirty = false;
    if (item.status !== "archived") { item.status = "archived"; dirty = true; }
    if (remove && !item.isDeleted) {
      item.isDeleted = true;
      item.deletedAt = new Date();
      item.deletedByType = "system";
      dirty = true;
    }
    if (dirty) await item.save();
    return item;
  }

  const target = BANNER_CONTENT_LINK_TYPES.includes(banner.link?.type) && banner.link?.target ? banner.link.target : undefined;
  const fields = {
    section: "banner",
    status: "published",
    title: banner.title,
    excerpt: banner.subtitle || "",
    body: banner.terms || "",
    imageUrl: banner.image || undefined,
    cta: { label: banner.cta || undefined, target },
    order: banner.order ?? 0,
    startsAt: new Date(`${banner.startAt}T00:00:00.000Z`),
    endsAt: banner.endAt ? new Date(`${banner.endAt}T23:59:59.999Z`) : undefined,
    metadata: {
      careBannerId: String(banner._id),
      preset: banner.preset,
      audience: banner.audience,
      textTone: banner.textTone,
      tag: banner.tag || "",
      placements: [...(banner.placements || [])],
      link: { type: banner.link?.type || "none", target: banner.link?.target || "" }
    },
    isDeleted: false,
    deletedAt: null
  };
  if (item) {
    item.set(fields);
    if (!item.publishedAt) item.publishedAt = new Date();
    await item.save();
    return item;
  }
  return ContentItem.create({
    ...fields,
    slug,
    referenceId: makeReferenceId("contentItems"),
    publishedAt: new Date()
  });
};

/** Re-evaluates every banner (e.g. from a job when a scheduled banner starts or a live one expires). */
const syncAllBannerContent = async () => {
  const banners = await OfferBanner.find({}).notDeleted();
  for (const banner of banners) await syncBannerContent(banner);
  return banners.length;
};

const BANNER_FIELDS = ["name", "tag", "title", "subtitle", "cta", "image", "preset", "textTone", "placements", "audience", "startAt", "endAt", "enabled", "order", "terms"];

const pickDefined = (source, keys) => Object.fromEntries(keys.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]));

const listBanners = async () => toPublicList(await OfferBanner.find({}).notDeleted().sort({ order: 1, createdAt: 1 }).lean());

// ------------------------------------------------------------------ saved searches

const defaultAlerts = () => ({ enabled: false, frequency: "daily", channels: [] });

const buildSavedSearchRows = async (histories) => {
  if (!histories.length) return [];
  const userIds = [...new Set(histories.map((h) => String(h.userId)))];
  const [users, alertDocs] = await Promise.all([
    User.find({ _id: { $in: userIds } }).select("name").lean(),
    SavedSearchAlert.find({ searchHistoryId: { $in: histories.map((h) => h._id) } }).lean()
  ]);
  const userNames = new Map(users.map((u) => [String(u._id), u.name || ""]));
  const alertsById = new Map(alertDocs.map((a) => [String(a.searchHistoryId), a]));

  return Promise.all(histories.map(async (history) => {
    const alertDoc = alertsById.get(String(history._id));
    const since = alertDoc?.lastAlertAt || history.createdAt;
    const pattern = new RegExp(escapeRegex(history.term), "i");
    const newMatches = await Property.countDocuments({
      status: "available",
      isDeleted: { $ne: true },
      createdAt: { $gt: since },
      $or: [{ "address.city": pattern }, { "address.locality": pattern }, { title: pattern }]
    });
    return {
      id: String(history._id),
      userId: String(history.userId),
      userName: userNames.get(String(history.userId)) || "",
      name: history.term,
      filters: { location: history.term, budgetMin: 0, budgetMax: 0, types: [], bhk: "any", seniorFriendly: false, status: "any" },
      alerts: alertDoc ? { ...defaultAlerts(), ...clone(alertDoc.alerts) } : defaultAlerts(),
      newMatches,
      lastAlertAt: iso(alertDoc?.lastAlertAt),
      createdAt: iso(history.createdAt)
    };
  }));
};

// ------------------------------------------------------------------ notification templates

const templateOut = (doc) => {
  const out = toPublic(doc);
  delete out.schemaVersion;
  out.updatedAt = iso(doc.updatedAt);
  return out;
};

const seedTemplates = async () => {
  await Promise.all(DEFAULT_NOTIFICATION_TEMPLATES.map(async (template) => {
    try {
      await NotificationTemplate.findOneAndUpdate(
        { event: template.event },
        { $setOnInsert: clone(template) },
        { upsert: true, setDefaultsOnInsert: true }
      );
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }));
};

const listTemplates = async () => {
  await seedTemplates();
  const rows = await NotificationTemplate.find({}).lean();
  const order = new Map(NOTIFICATION_EVENTS.map((e, i) => [e, i]));
  return rows.sort((a, b) => order.get(a.event) - order.get(b.event)).map((row) => templateOut(row));
};

/**
 * For producers (enquiry/offer/sold/quote notifications): returns `{ title, body, channels }` with `{{var}}`
 * substituted when the template is active and has copy, otherwise null (callers keep their hardcoded text).
 */
const renderTemplate = async (event, variables = {}) => {
  if (!NOTIFICATION_EVENTS.includes(event)) return null;
  const template = await NotificationTemplate.findOne({ event }).lean();
  if (!template?.active || (!template.title && !template.body)) return null;
  const fill = (text) => String(text || "").replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name) => (variables[name] == null ? match : String(variables[name])));
  return { title: fill(template.title), body: fill(template.body), channels: clone(template.channels) };
};

// ------------------------------------------------------------------ SLA alerts

const ALERT_LABELS = {
  senior_callback: "Senior callback",
  enquiry_callback: "Enquiry callback",
  sell_callback: "Sell callback",
  offer_due: "Offer due",
  doc_pickup: "Document pickup",
  site_inspection: "Site inspection",
  legal: "Legal documentation"
};

const KIND_ENTITY = {
  senior_callback: ["callbacks", (id) => `/admin/callbacks/${id}`],
  enquiry_callback: ["callbacks", (id) => `/admin/callbacks/${id}`],
  sell_callback: ["sellRequests", (id) => `/admin/enquiries/sell/${id}`],
  offer_due: ["sellRequests", (id) => `/admin/enquiries/sell/${id}`],
  doc_pickup: ["sellRequests", (id) => `/admin/enquiries/sell/${id}`],
  site_inspection: ["acquisitions", (id) => `/admin/acquisition/${id}`],
  legal: ["acquisitions", (id) => `/admin/acquisition/${id}`]
};

const isSeniorCallback = (callback, ext) =>
  ext?.source === "senior_buying"
  || ext?.source === "senior_selling"
  || callback.sourceScreen === "web_buy_senior"
  || callback.sourceScreen === "web_sell_senior";

const buildAlerts = async (now = new Date()) => {
  const settings = mergedSettings(await ensureSettings());
  const { sla, escalation } = settings;
  const graceMs = Number(escalation.graceMins || 0) * MIN;
  const rows = [];

  const push = (kind, entityId, { title, subtitle, start, windowMs, owner }) => {
    if (!start) return;
    const dueAt = new Date(new Date(start).getTime() + windowMs);
    const [entityType, route] = KIND_ENTITY[kind];
    const breached = now.getTime() > dueAt.getTime();
    rows.push({
      id: `${kind}:${entityId}`,
      kind,
      label: ALERT_LABELS[kind],
      title,
      subtitle,
      dueAt: dueAt.toISOString(),
      windowMs,
      breached,
      atRisk: !breached && now.getTime() > dueAt.getTime() - graceMs,
      route: route(entityId),
      owner: owner || null,
      escalation: null,
      _entityType: entityType,
      _entityId: String(entityId),
      _dueAt: dueAt
    });
  };

  // callbacks
  const callbacks = await Callback.find({ status: { $ne: "resolved" }, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).limit(1000).lean();
  const cbExt = await extByIds("callbacks", callbacks.map((c) => c._id));

  // sell requests used by sell_callback / doc_pickup / offer_due
  const sellExtRows = await CareExtension.find({
    entityType: "sellRequests",
    $or: [
      { "data.cardCallback.requestedAt": { $exists: true, $ne: null }, "data.cardCallback.respondedAt": null },
      { "data.pickup.status": { $exists: true, $nin: ["collected", null] } }
    ]
  }).notDeleted().lean();
  const offerRequests = await SellRequest.find({ status: { $in: ["accepted", "approved"] }, isDeleted: { $ne: true } }).limit(1000).lean();
  const sellIds = [...new Set([...sellExtRows.map((r) => String(r.entityId)), ...offerRequests.map((r) => String(r._id))])];
  const sellDocs = sellIds.length ? await SellRequest.find({ _id: { $in: sellIds }, isDeleted: { $ne: true } }).lean() : [];
  const sellById = new Map(sellDocs.map((s) => [String(s._id), s]));
  const sellExt = await extByIds("sellRequests", sellIds.map(oid));

  const acquisitions = await Acquisition.find({ stage: { $in: ["site_inspection", "documentation"] }, isDeleted: { $ne: true } }).limit(1000).lean();

  const ownerIds = [
    ...callbacks.map((c) => cbExt.get(String(c._id))?.advisorId || c.assignedTo),
    ...sellDocs.map((s) => sellExt.get(String(s._id))?.pickup?.executiveId || s.assignedTo),
    ...acquisitions.map((a) => a.assignedTo)
  ];
  const names = await resolveNames(ownerIds);
  const ownerName = (id) => (id ? names.get(String(id)) || null : null);

  for (const callback of callbacks) {
    const ext = cbExt.get(String(callback._id)) || {};
    if (ext.respondedAt) continue;
    const senior = isSeniorCallback(callback, ext);
    const mins = senior ? sla.seniorResponseMins : sla.enquiryResponseMins;
    push(senior ? "senior_callback" : "enquiry_callback", callback._id, {
      title: callback.userSnapshot?.name || callback.referenceId,
      subtitle: callback.reason || callback.sourceScreen || callback.referenceId,
      start: ext.slaStartAt || callback.createdAt,
      windowMs: mins * MIN,
      owner: ownerName(ext.advisorId || callback.assignedTo)
    });
  }

  for (const row of sellExtRows) {
    const sell = sellById.get(String(row.entityId));
    if (!sell || sell.status === "draft") continue;
    const data = row.data || {};
    const label = sell.propertyTitle || sell.referenceId;
    const seller = sell.sellerSnapshot?.name || "";
    if (data.cardCallback?.requestedAt && !data.cardCallback?.respondedAt) {
      push("sell_callback", sell._id, {
        title: label,
        subtitle: seller ? `${seller} requested a callback` : "Callback requested",
        start: data.cardCallback.requestedAt,
        windowMs: sla.sellCallbackMins * MIN,
        owner: ownerName(sell.assignedTo)
      });
    }
    if (data.pickup && data.pickup.status && data.pickup.status !== "collected" && !data.tracker?.done?.doc_pickup) {
      push("doc_pickup", sell._id, {
        title: label,
        subtitle: seller ? `Documents from ${seller}` : "Document pickup pending",
        start: data.tracker?.startAt || row.createdAt,
        windowMs: sla.docPickupHours * HOUR,
        owner: ownerName(data.pickup.executiveId || sell.assignedTo)
      });
    }
  }

  for (const sell of offerRequests) {
    const journey = journeyFrom(sellExt.get(String(sell._id)), sell.status);
    if (["offer_sent", "sold", "withdrawn"].includes(journey.status)) continue;
    push("offer_due", sell._id, {
      title: sell.propertyTitle || sell.referenceId,
      subtitle: sell.sellerSnapshot?.name ? `Offer for ${sell.sellerSnapshot.name}` : "Offer to be sent",
      start: sell.updatedAt,
      windowMs: sla.offerDueHours * HOUR,
      owner: ownerName(sell.assignedTo)
    });
  }

  for (const acquisition of acquisitions) {
    const inspection = acquisition.stage === "site_inspection";
    push(inspection ? "site_inspection" : "legal", acquisition._id, {
      title: acquisition.propertyTitle || acquisition.referenceId,
      subtitle: acquisition.propertyCity || acquisition.referenceId,
      start: acquisition.stageEnteredAt || acquisition.updatedAt || acquisition.createdAt,
      windowMs: (inspection ? sla.inspectionDays : sla.legalDays) * DAY,
      owner: ownerName(acquisition.assignedTo)
    });
  }

  if (rows.length) {
    const escalations = await CareEscalation.find({ alertKey: { $in: rows.map((r) => r.id) } }).lean();
    const byKey = new Map(escalations.map((e) => [e.alertKey, e]));
    for (const row of rows) {
      const e = byKey.get(row.id);
      if (e) row.escalation = { at: iso(e.escalatedAt), to: e.to, toName: e.toName || null, auto: Boolean(e.auto), ...(e.note ? { note: e.note } : {}) };
    }
  }

  rows.sort((a, b) => Number(b.breached) - Number(a.breached) || a._dueAt - b._dueAt);
  return { rows, settings };
};

const publicAlert = (row) => {
  const { _entityType, _entityId, _dueAt, ...rest } = row;
  return rest;
};

const writeEscalation = async (row, { to, toName, note, auto, by }) => {
  const now = new Date();
  return CareEscalation.findOneAndUpdate(
    { alertKey: row.id },
    {
      $set: {
        kind: row.kind,
        entityType: row._entityType,
        entityId: oid(row._entityId),
        dueAt: row._dueAt,
        escalatedAt: now,
        to,
        toName: toName || null,
        auto: Boolean(auto),
        note: note || undefined,
        by
      },
      $setOnInsert: { referenceId: makeReferenceId("careEscalations") }
    },
    { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
  );
};

// ------------------------------------------------------------------ service

export const service = {
  // ---- staff
  async staff() {
    const [stored, admins] = await Promise.all([
      CareStaff.find({ active: true }).notDeleted().sort({ name: 1 }).lean(),
      Admin.find({ isActive: true, role: { $in: Object.keys(ADMIN_ROLE_TO_STAFF_ROLE) } }).select("name phone role").sort({ name: 1 }).lean()
    ]);
    return [
      ...stored.map(staffRow),
      ...admins.map((a) => staffRow({ _id: a._id, name: a.name, phone: a.phone, role: ADMIN_ROLE_TO_STAFF_ROLE[a.role] }))
    ];
  },

  async createStaff(body, actor) {
    const doc = await CareStaff.create({ ...body, active: body.active ?? true });
    return toPublic(doc);
  },

  async updateStaff(id, body) {
    if (!validObjectId(id)) throw notFound("Staff member not found. Login operators are edited under admins.");
    const doc = await CareStaff.findOne({ _id: id }).notDeleted();
    if (!doc) throw notFound("Staff member not found. Login operators are edited under admins.");
    const patch = { ...pickDefined(body, ["name", "role", "phone", "active"]) };
    for (const key of ["vehicle", "trade"]) if (body[key] !== undefined) patch[key] = body[key] === null ? undefined : body[key];
    doc.set(patch);
    await doc.save();
    return toPublic(doc);
  },

  async deleteStaff(id, actor) {
    if (!validObjectId(id)) throw notFound("Staff member not found.");
    const doc = await CareStaff.findOne({ _id: id }).notDeleted();
    if (!doc) throw notFound("Staff member not found.");
    doc.set({ isDeleted: true, deletedAt: new Date(), deletedBy: actorId(actor), deletedByType: "admin", active: false });
    await doc.save();
    return { deleted: true };
  },

  // ---- extensions
  async extMap(type) {
    assertEntityType(type);
    const rows = await CareExtension.find({ entityType: type }).notDeleted().lean();
    const stored = Object.fromEntries(rows.map((row) => [String(row.entityId), row.data || {}]));
    return type === "buyEnquiries" ? buyEnquiryExtMap(stored) : stored;
  },

  async saveExt(type, id, body, actor) {
    await assertEntityExists(type, id);
    const data = await upsertExtData(type, id, body, actor);
    if (type !== "buyEnquiries") return data;
    await syncEnquiryNri(id, body);
    return (await extByIds(type, [oid(id)])).get(String(id)) || data;
  },

  // ---- settings, filters, categories, home
  async categories() {
    return settingsSections.categories(mergedSettings(await ensureSettings()));
  },

  async saveCategories(items, actor) {
    await ensureSettings();
    const sorted = [...items].sort((a, b) => a.order - b.order);
    const updated = await CareSettings.findOneAndUpdate(
      { key: CARE_SETTINGS_KEY },
      { $set: { categories: sorted, updatedBy: actorId(actor) } },
      { returnDocument: "after", runValidators: true }
    );
    return settingsSections.categories(mergedSettings(updated));
  },

  async filters() {
    return settingsSections.filters(mergedSettings(await ensureSettings()));
  },

  async saveFilters(body, actor) {
    const current = mergedSettings(await ensureSettings());
    const next = deepMerge(current.filters, pickDefined(body, ["budget", "trust"]));
    if (next.budget.min > next.budget.max) throw domainError("budget.min must not exceed budget.max.");
    const updated = await CareSettings.findOneAndUpdate(
      { key: CARE_SETTINGS_KEY },
      { $set: { filters: next, updatedBy: actorId(actor) } },
      { returnDocument: "after", runValidators: true }
    );
    return settingsSections.filters(mergedSettings(updated));
  },

  async settings() {
    return settingsSections.settings(mergedSettings(await ensureSettings()));
  },

  async saveSettings(body, actor) {
    await ensureSettings();
    const $set = { updatedBy: actorId(actor) };
    for (const [key, value] of Object.entries(body.sla || {})) if (value !== undefined) $set[`sla.${key}`] = value;
    for (const [key, value] of Object.entries(body.escalation || {})) if (value !== undefined) $set[`escalation.${key}`] = value;
    const updated = await CareSettings.findOneAndUpdate({ key: CARE_SETTINGS_KEY }, { $set }, { returnDocument: "after", runValidators: true });
    return settingsSections.settings(mergedSettings(updated));
  },

  async home() {
    return settingsSections.home(mergedSettings(await ensureSettings()));
  },

  async saveHome(body, actor) {
    const current = mergedSettings(await ensureSettings());
    const next = deepMerge(current.home, pickDefined(body, ["hero", "cards", "footer"]));
    const updated = await CareSettings.findOneAndUpdate(
      { key: CARE_SETTINGS_KEY },
      { $set: { home: next, updatedBy: actorId(actor) } },
      { returnDocument: "after", runValidators: true }
    );
    return settingsSections.home(mergedSettings(updated));
  },

  // ---- NRI contracts
  async contracts() {
    return (await NriContract.find({}).notDeleted().sort({ createdAt: -1 }).lean()).map(normalizeContract);
  },

  async contract(id) {
    const doc = await NriContract.findOne({ _id: id }).notDeleted().lean();
    if (!doc) throw notFound("NRI contract not found.");
    return normalizeContract(doc);
  },

  async createContract(body, actor) {
    if (body.status && body.status !== "quote_pending") throw domainError("A new contract must start as quote_pending.");
    if (body.quote && !can(actor, "nri.quote")) throw forbidden("Building a quote requires the nri.quote permission.");
    if (body.property?.id && !(await Property.exists({ _id: body.property.id, isDeleted: { $ne: true } }))) throw notFound("Property not found.");
    if (body.enquiryId && !(await BuyEnquiry.exists({ _id: body.enquiryId, isDeleted: { $ne: true } }))) throw notFound("Buy enquiry not found.");
    if (body.ownerUserId && !(await User.exists({ _id: body.ownerUserId, isDeleted: { $ne: true } }))) throw notFound("Owner user not found.");

    const ops = { ...emptyOps(), ...(body.ops || {}) };
    const billing = { ...emptyBilling(), ...(body.billing || {}) };
    validateBilling(billing);

    const doc = await NriContract.create({
      ownerName: body.ownerName,
      ownerUserId: body.ownerUserId || null,
      enquiryId: body.enquiryId || null,
      country: body.country || "",
      dialCode: body.dialCode || "",
      phone: body.phone,
      email: body.email || "",
      property: {
        id: body.property.id || null,
        title: body.property.title,
        city: body.property.city,
        sizeSqft: body.property.sizeSqft ?? 0
      },
      services: [...new Set(body.services)],
      rmId: body.rmId ?? null,
      coordinatorId: body.coordinatorId ?? null,
      status: "quote_pending",
      statusHistory: [{ status: "quote_pending", at: new Date(), by: idStr(actor?.id), note: "Contract created" }],
      quote: body.quote ?? null,
      handover: body.handover ?? null,
      ops,
      billing,
      createdBy: actorId(actor),
      updatedBy: actorId(actor)
    });

    if (doc.enquiryId) await upsertExtData("buyEnquiries", doc.enquiryId, { contractId: String(doc._id) }, actor);
    return normalizeContract(doc);
  },

  async saveContract(id, body, actor) {
    const doc = await NriContract.findOne({ _id: id }).notDeleted();
    if (!doc) throw notFound("NRI contract not found.");
    const current = doc.toObject({ virtuals: false });

    if (isRestrictedTechnician(actor)) {
      const ops = assertTechnicianPatch(current, body);
      const updated = await NriContract.findOneAndUpdate({ _id: id }, { $set: { ops, updatedBy: actorId(actor) } }, { returnDocument: "after", runValidators: true });
      return normalizeContract(updated);
    }

    const touchesOther = Object.keys(body).some((k) => body[k] !== undefined && !["quote", "status", "statusNote"].includes(k));
    if (touchesOther && !can(actor, "nri.write")) throw forbidden("Updating this contract requires the nri.write permission.");
    if (body.quote !== undefined && !can(actor, "nri.quote")) throw forbidden("Changing the quote requires the nri.quote permission.");

    const $set = { updatedBy: actorId(actor) };
    const next = { ...current, ops: { ...emptyOps(), ...(current.ops || {}) }, billing: { ...emptyBilling(), ...(current.billing || {}) } };

    for (const key of ["ownerName", "country", "dialCode", "phone", "email", "services", "rmId", "coordinatorId"]) {
      if (body[key] !== undefined) { $set[key] = body[key]; next[key] = body[key]; }
    }
    if (body.ownerUserId !== undefined) {
      if (body.ownerUserId && !(await User.exists({ _id: body.ownerUserId, isDeleted: { $ne: true } }))) throw notFound("Owner user not found.");
      $set.ownerUserId = body.ownerUserId;
    }
    if (body.enquiryId !== undefined) {
      if (body.enquiryId && !(await BuyEnquiry.exists({ _id: body.enquiryId, isDeleted: { $ne: true } }))) throw notFound("Buy enquiry not found.");
      $set.enquiryId = body.enquiryId;
      next.enquiryId = body.enquiryId;
    }
    if (body.property) {
      if (body.property.id && !(await Property.exists({ _id: body.property.id, isDeleted: { $ne: true } }))) throw notFound("Property not found.");
      const property = { id: current.property?.id ?? null, title: current.property?.title, city: current.property?.city, sizeSqft: current.property?.sizeSqft ?? 0, ...pickDefined(body.property, ["id", "title", "city", "sizeSqft"]) };
      $set.property = property;
      next.property = property;
    }
    if (body.quote !== undefined) { next.quote = body.quote === null ? null : deepMerge(current.quote || {}, body.quote); $set.quote = next.quote; }
    if (body.handover !== undefined) { next.handover = body.handover === null ? null : deepMerge(current.handover || {}, body.handover); $set.handover = next.handover; }
    if (body.ops !== undefined) { next.ops = deepMerge(next.ops, body.ops); $set.ops = next.ops; }
    if (body.billing !== undefined) { next.billing = deepMerge(next.billing, body.billing); validateBilling(next.billing); $set.billing = next.billing; }

    const update = { $set };
    let transitionedTo = null;
    if (body.status !== undefined && body.status !== current.status) {
      if (!can(actor, "nri.write") && !can(actor, "nri.quote")) throw forbidden();
      if (!canTransition(current.status, body.status)) {
        throw domainError(`Cannot move a contract from ${current.status} to ${body.status}.`, [{ field: "status", message: "Illegal status transition" }]);
      }
      if (body.status === "quote_sent") {
        if (!can(actor, "nri.quote")) throw forbidden("Sending a quote requires the nri.quote permission.");
        if (!Array.isArray(next.quote?.lines) || next.quote.lines.length < 1) throw domainError("A quote with at least one line is required before it can be sent.", [{ field: "quote.lines", message: "At least one quote line is required" }]);
      }
      if (body.status === "keys_handed_over") {
        if (!next.handover?.date || !Array.isArray(next.handover?.rooms) || next.handover.rooms.length < 1) {
          throw domainError("Handover needs a date and at least one room condition.", [{ field: "handover", message: "date and rooms are required" }]);
        }
      }
      $set.status = body.status;
      update.$push = { statusHistory: { status: body.status, at: new Date(), by: idStr(actor?.id), note: body.statusNote || undefined } };
      transitionedTo = body.status;
    }

    const updated = await NriContract.findOneAndUpdate({ _id: id }, update, { returnDocument: "after", runValidators: true });
    if (transitionedTo && NRI_MONITOR_STATUSES.includes(transitionedTo)) await upsertMonitoredHome(updated);
    if (body.enquiryId) await upsertExtData("buyEnquiries", body.enquiryId, { contractId: String(updated._id) }, actor);
    if (transitionedTo === "quote_sent" && updated?.ownerUserId) {
      try {
        const { enqueueInAppAndPush } = await import("../../services/notification.service.js");
        const { applyCareNotificationTemplate } = await import("../../services/careNotification.service.js");
        const variables = {
          name: updated.ownerName || "",
          property: updated.property?.title || "",
          amount: Array.isArray(updated.quote?.lines) ? updated.quote.lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) : ""
        };
        const overlay = await applyCareNotificationTemplate("quote_sent", variables);
        await enqueueInAppAndPush({
          userId: updated.ownerUserId,
          event: "quote_sent",
          recipient: String(updated.ownerUserId),
          title: overlay?.title || "Your NRI maintenance quote is ready",
          message: overlay?.body || `A quote for ${updated.property?.title || "your property"} is ready to review.`,
          payload: { contractId: String(updated._id), ...variables },
          dedupeKey: `nri_quote_sent:${updated._id}`
        });
      } catch { /* optional notification */ }
    }
    // Notify owner when a new repair/maintenance job is added to ops.schedule or ops.repairs
    if (body.ops && updated?.ownerUserId) {
      const beforeJobs = (current.ops?.schedule?.length || 0) + (current.ops?.repairs?.length || 0);
      const afterJobs = (updated.ops?.schedule?.length || 0) + (updated.ops?.repairs?.length || 0);
      if (afterJobs > beforeJobs) {
        try {
          const { enqueueInAppAndPush } = await import("../../services/notification.service.js");
          const { applyCareNotificationTemplate } = await import("../../services/careNotification.service.js");
          const variables = { name: updated.ownerName || "", property: updated.property?.title || "" };
          const overlay = await applyCareNotificationTemplate("maintenance_added", variables);
          await enqueueInAppAndPush({
            userId: updated.ownerUserId,
            event: "maintenance_added",
            recipient: String(updated.ownerUserId),
            title: overlay?.title || "Maintenance scheduled",
            message: overlay?.body || `A maintenance job was added for ${updated.property?.title || "your property"}.`,
            payload: { contractId: String(updated._id), ...variables },
            dedupeKey: `nri_maintenance:${updated._id}:${afterJobs}`
          });
        } catch { /* optional notification */ }
      }
    }
    return normalizeContract(updated);
  },

  // ---- sell drafts
  async drafts() {
    const drafts = await SellRequest.find({ status: "draft", isDeleted: { $ne: true } }).sort({ updatedAt: -1 }).limit(500).lean();
    const ext = await extByIds("sellRequests", drafts.map((d) => d._id));
    const missing = drafts.filter((d) => !d.sellerSnapshot?.name).map((d) => d.sellerId);
    const users = missing.length ? await User.find({ _id: { $in: missing } }).select("name phone").lean() : [];
    const byUser = new Map(users.map((u) => [String(u._id), u]));
    return drafts.map((draft) => buildDraftRow(draft, ext.get(String(draft._id)), byUser.get(String(draft.sellerId))));
  },

  async saveDraft(id, body, actor) {
    const draft = await SellRequest.findOne({ _id: id, status: "draft", isDeleted: { $ne: true } }).lean();
    if (!draft) throw notFound("Sell draft not found.");
    const ext = await upsertExtData("sellRequests", id, { followUps: body.followUps }, actor);
    const user = draft.sellerSnapshot?.name ? null : await User.findById(draft.sellerId).select("name phone").lean();
    return buildDraftRow(draft, ext, user);
  },

  // ---- banners
  listBanners,

  async createBanner(body, actor) {
    const order = body.order ?? (await OfferBanner.countDocuments({ isDeleted: { $ne: true } }));
    const doc = await OfferBanner.create({
      ...pickDefined(body, BANNER_FIELDS),
      ...(body.link ? { link: { type: body.link.type, target: body.link.target || "" } } : {}),
      endAt: body.endAt ?? null,
      order,
      stats: { impressions: 0, clicks: 0 },
      createdBy: actorId(actor),
      updatedBy: actorId(actor)
    });
    await syncBannerContent(doc);
    return toPublic(doc);
  },

  async saveBanner(id, body, actor) {
    const doc = await OfferBanner.findOne({ _id: id }).notDeleted();
    if (!doc) throw notFound("Banner not found.");
    doc.set(pickDefined(body, BANNER_FIELDS));
    if (body.link) doc.set("link", { type: body.link.type, target: body.link.target || "" });
    if (doc.endAt && doc.endAt < doc.startAt) throw domainError("endAt must not be before startAt.");
    doc.updatedBy = actorId(actor);
    await doc.save();
    await syncBannerContent(doc);
    return toPublic(doc);
  },

  async deleteBanner(id, actor) {
    const doc = await OfferBanner.findOne({ _id: id }).notDeleted();
    if (!doc) throw notFound("Banner not found.");
    doc.set({ isDeleted: true, deletedAt: new Date(), deletedBy: actorId(actor), deletedByType: "admin", enabled: false });
    await doc.save();
    await syncBannerContent(doc, { remove: true });
    return { deleted: true };
  },

  async reorderBanners(ids, actor) {
    const stored = await OfferBanner.find({}).notDeleted().select("_id").lean();
    const storedIds = stored.map((b) => String(b._id)).sort();
    const sentIds = ids.map((i) => String(i).toLowerCase()).sort();
    if (storedIds.length !== sentIds.length || storedIds.some((value, index) => value !== sentIds[index])) {
      throw domainError("ids must contain exactly the stored banner ids.", [{ field: "ids", message: "Id set does not match stored banners" }]);
    }
    await OfferBanner.bulkWrite(ids.map((bannerId, index) => ({
      updateOne: { filter: { _id: oid(bannerId) }, update: { $set: { order: index, updatedBy: actorId(actor) } } }
    })));
    const banners = await OfferBanner.find({}).notDeleted();
    for (const banner of banners) await syncBannerContent(banner);
    return listBanners();
  },

  syncAllBannerContent,

  // ---- saved searches
  async savedSearches() {
    const histories = await SearchHistory.find({}).sort({ lastSearchedAt: -1 }).limit(200).lean();
    return buildSavedSearchRows(histories);
  },

  async saveSavedSearch(id, body, actor) {
    const history = await SearchHistory.findById(id).lean();
    if (!history) throw notFound("Saved search not found.");
    const existing = await SavedSearchAlert.findOne({ searchHistoryId: history._id }).lean();
    const alerts = { ...defaultAlerts(), ...clone(existing?.alerts || {}), ...pickDefined(body.alerts, ["enabled", "frequency", "channels"]) };
    const run = () => SavedSearchAlert.findOneAndUpdate(
      { searchHistoryId: history._id },
      { $set: { alerts, updatedBy: actorId(actor) } },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
    try { await run(); } catch (error) { if (isDuplicateKey(error)) await run(); else throw error; }
    const [row] = await buildSavedSearchRows([history]);
    return row;
  },

  // ---- notification templates
  templates: listTemplates,
  renderTemplate,

  async saveTemplate(event, body, actor) {
    if (!NOTIFICATION_EVENTS.includes(event)) {
      throw domainError(`Unknown notification event "${event}".`, [{ field: "event", message: `Expected one of ${NOTIFICATION_EVENTS.join(", ")}` }]);
    }
    await seedTemplates();
    const doc = await NotificationTemplate.findOne({ event });
    doc.set(pickDefined(body, ["name", "audience", "active", "title", "body", "variables"]));
    if (body.channels) doc.set("channels", { ...(doc.toObject({ virtuals: false }).channels || {}), ...pickDefined(body.channels, ["push", "email", "whatsapp"]) });
    doc.updatedBy = actorId(actor);
    await doc.save();
    return templateOut(doc);
  },

  // ---- alerts / escalation / overview
  async alerts(now = new Date()) {
    const { rows } = await buildAlerts(now);
    return rows.map(publicAlert);
  },

  async escalate(alertKey, body, actor) {
    const { rows, settings } = await buildAlerts();
    const row = rows.find((r) => r.id === alertKey);
    if (!row) throw notFound("Alert not found or no longer active.");
    const to = body?.to || settings.escalation.managerId;
    if (!to) throw domainError("No escalation target. Pass `to` or set a manager in care settings.", [{ field: "to", message: "Escalation target required" }]);
    const names = await resolveNames([to]);
    const saved = await writeEscalation(row, { to: String(to), toName: names.get(String(to)) || null, note: body?.note, auto: false, by: actorId(actor) });
    const out = publicAlert(row);
    out.escalation = { at: iso(saved.escalatedAt), to: saved.to, toName: saved.toName || null, auto: false, ...(saved.note ? { note: saved.note } : {}) };
    return out;
  },

  /** Cron entry point: writes one automatic escalation per breached alert when autoEscalate is on. */
  async runAutoEscalation(now = new Date()) {
    const { rows, settings } = await buildAlerts(now);
    const managerId = settings.escalation.managerId;
    if (!settings.escalation.autoEscalate || !managerId) return { escalated: 0 };
    const names = await resolveNames([managerId]);
    let escalated = 0;
    for (const row of rows) {
      if (!row.breached || row.escalation) continue;
      await writeEscalation(row, { to: managerId, toName: names.get(String(managerId)) || null, note: "Auto-escalated after SLA breach", auto: true });
      escalated += 1;
    }
    return { escalated };
  },

  /** Cron: notify users with enabled saved-search alerts when new matching listings exist. */
  async runSavedSearchAlerts(now = new Date()) {
    const enabled = await SavedSearchAlert.find({ "alerts.enabled": true }).lean();
    if (!enabled.length) return { sent: 0 };
    const { enqueueInAppAndPush } = await import("../../services/notification.service.js");
    const windowMs = { instant: 0, daily: DAY, weekly: 7 * DAY };
    let sent = 0;
    for (const doc of enabled) {
      const frequency = doc.alerts?.frequency || "daily";
      const gap = windowMs[frequency] ?? DAY;
      if (doc.lastAlertAt && now.getTime() - new Date(doc.lastAlertAt).getTime() < gap) continue;
      const history = await SearchHistory.findById(doc.searchHistoryId).lean();
      if (!history?.userId || !history.term) continue;
      const since = doc.lastAlertAt || history.createdAt;
      const pattern = new RegExp(escapeRegex(history.term), "i");
      const newMatches = await Property.countDocuments({
        status: "available",
        isDeleted: { $ne: true },
        createdAt: { $gt: since },
        $or: [{ "address.city": pattern }, { "address.locality": pattern }, { title: pattern }]
      });
      if (newMatches <= 0) continue;
      await enqueueInAppAndPush({
        userId: history.userId,
        event: "saved_search_matches",
        recipient: String(history.userId),
        title: "New homes match your search",
        message: `${newMatches} new listing${newMatches === 1 ? "" : "s"} match “${history.term}”.`,
        payload: { searchHistoryId: String(history._id), term: history.term, newMatches },
        dedupeKey: `saved_search:${history._id}:${now.toISOString().slice(0, 13)}`
      });
      await SavedSearchAlert.updateOne({ _id: doc._id }, { $set: { lastAlertAt: now } });
      sent += 1;
    }
    return { sent };
  },

  async overview(now = new Date()) {
    const since = new Date(now.getTime() - 30 * DAY);
    const { rows: alerts, settings } = await buildAlerts(now);

    // NRI enquiries
    const enquiries = await BuyEnquiry.find({ createdAt: { $gte: since }, isDeleted: { $ne: true } }).select("buyerId").limit(5000).lean();
    const enqExt = await extByIds("buyEnquiries", enquiries.map((e) => e._id));
    const buyerIds = [...new Set(enquiries.map((e) => String(e.buyerId)))];
    const nriUsers = buyerIds.length ? new Set((await User.find({ _id: { $in: buyerIds }, userType: "nri" }).select("_id").lean()).map((u) => String(u._id))) : new Set();
    const nriEnquiries = enquiries.filter((e) => enqExt.get(String(e._id))?.nri === true || nriUsers.has(String(e.buyerId)));
    const buyMaintenance = nriEnquiries.filter((e) => enqExt.get(String(e._id))?.management === "buy_maintenance").length;

    const [quotesPending, activeContracts] = await Promise.all([
      NriContract.countDocuments({ status: { $in: ["quote_pending", "quote_sent"] }, isDeleted: { $ne: true } }),
      NriContract.countDocuments({ status: "active", isDeleted: { $ne: true } })
    ]);

    // Senior requests
    const callbacks = await Callback.find({ createdAt: { $gte: since }, isDeleted: { $ne: true } }).limit(5000).lean();
    const cbExt = await extByIds("callbacks", callbacks.map((c) => c._id));
    const seniorCallbacks = callbacks.filter((c) => isSeniorCallback(c, cbExt.get(String(c._id))));
    const seniorWindow = settings.sla.seniorResponseMins * MIN;
    const pastResponse = seniorCallbacks.filter((c) => {
      const ext = cbExt.get(String(c._id)) || {};
      const start = new Date(ext.slaStartAt || c.createdAt).getTime();
      const responded = ext.respondedAt || c.attempts?.[0]?.attemptedAt || null;
      const marker = responded ? new Date(responded).getTime() : now.getTime();
      return marker > start + seniorWindow;
    }).length;

    // Sell journey
    const sells = await SellRequest.find({ isDeleted: { $ne: true } }).select("status createdAt sale").lean();
    const sellExtRows = await CareExtension.find({ entityType: "sellRequests" }).notDeleted().select("entityId data").lean();
    const sellExt = new Map(sellExtRows.map((r) => [String(r.entityId), r.data || {}]));
    const sellByStatus = {};
    let soldCount = 0;
    const soldDays = [];
    for (const sell of sells) {
      const journey = journeyFrom(sellExt.get(String(sell._id)), sell.status);
      sellByStatus[journey.status] = (sellByStatus[journey.status] || 0) + 1;
      if (journey.status === "sold") {
        soldCount += 1;
        const saleDate = journey.saleDate || sell.sale?.saleDate;
        if (saleDate) {
          const days = (new Date(saleDate).getTime() - new Date(sell.createdAt).getTime()) / DAY;
          if (Number.isFinite(days) && days >= 0) soldDays.push(days);
        }
      }
    }
    const avgDaysToSell = soldDays.length ? Math.round((soldDays.reduce((a, b) => a + b, 0) / soldDays.length) * 10) / 10 : null;

    const managerId = settings.escalation.managerId;
    const managerName = managerId ? (await resolveNames([managerId])).get(String(managerId)) || null : null;

    return {
      nriEnquiries: {
        count: nriEnquiries.length,
        buyMaintenance,
        sharePct: nriEnquiries.length ? Math.round((100 * buyMaintenance) / nriEnquiries.length) : 0
      },
      quotesPending,
      activeContracts,
      senior: { requests: seniorCallbacks.length, pastResponse },
      sellByStatus,
      sellTotal: sells.length,
      avgDaysToSell,
      soldCount,
      breaches: alerts.filter((a) => a.breached).length,
      escalated: alerts.filter((a) => a.escalation).length,
      managerName
    };
  }
};

function buildDraftRow(draft, ext, user) {
  const { lastStep, progress } = draftProgress(draft);
  return {
    id: String(draft._id),
    sellerName: draft.sellerSnapshot?.name || user?.name || "",
    phone: draft.sellerSnapshot?.phone || user?.phone || "",
    userId: idStr(draft.sellerId),
    propertyType: ext?.propertyType || sellPropertyTypeFrom(draft.propertyType),
    city: draft.address?.city || "",
    lastStep,
    progress,
    startedAt: iso(draft.createdAt),
    updatedAt: iso(draft.updatedAt),
    followUps: Array.isArray(ext?.followUps) ? ext.followUps : []
  };
}

export { buildAlerts, syncBannerContent, upsertMonitoredHome };
