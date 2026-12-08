import { OrganicPage } from "./organic.page.model.js";
import { OrganicBytes } from "./organic.bytes.model.js";
import { OrganicLeadTag } from "./organic.leadTag.model.js";
import { ORGANIC_PAGE_KEY, MAX_PAGE_VERSIONS } from "./organic.page.schema.js";
import { BYTES_KEYS } from "./organic.bytes.schema.js";
import { MonitorHome } from "../monitoring/monitoring.home.model.js";
import { MonitorDevice } from "../monitoring/monitoring.device.model.js";
import { MonitorAlert } from "../monitoring/monitoring.alert.model.js";
import { MonitorReading } from "../monitoring/monitoring.reading.model.js";
import { MONITOR_METRICS } from "../monitoring/monitoring.reading.schema.js";
import { Admin } from "../admins/admins.model.js";
import { Callback } from "../callbacks/callbacks.model.js";
import { BuyEnquiry } from "../buyEnquiries/buyEnquiries.model.js";
import { SalesDeal } from "../salesDeals/salesDeals.model.js";
import { Property } from "../properties/properties.model.js";
import { PropertyDailyStat } from "../properties/properties.dailyStat.model.js";
import { makeReferenceId } from "../../utils/id.js";
import { domainError } from "./organic.error.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const notDeleted = { isDeleted: { $ne: true } };
const isDuplicateKey = (error) => error?.code === 11000;
const onlyDuplicateKeyErrors = (error) => isDuplicateKey(error) && (!error.writeErrors?.length || error.writeErrors.every((entry) => (entry?.code ?? entry?.err?.code) === 11000));
const iso = (value) => (value ? new Date(value).toISOString() : null);
const plain = (doc) => (typeof doc?.toObject === "function" ? doc.toObject() : doc);
const ORGANIC_RX = /organic/i;

const actorName = async (actor) => {
  if (!actor?.id) return "System";
  const admin = await Admin.findById(actor.id).select("name").lean();
  return admin?.name || "Admin";
};

/* ------------------------------------------------------------------ */
/* Organic page                                                        */
/* ------------------------------------------------------------------ */

export const emptyPageContent = () => ({
  hero: {
    image: "",
    badge: "",
    headline: "",
    intro: "",
    primary: { label: "", action: "scroll_listings" },
    secondary: { label: "", action: "open_call_us" }
  },
  tabs: [{ id: "all", name: "All", image: "", types: [], visible: true, isAll: true }],
  why: { title: "", text: "", cards: [] },
  wellness: { title: "", text: "", features: [] },
  monitor: {
    showSample: false,
    label: "",
    title: "",
    values: Object.fromEntries(MONITOR_METRICS.map((metric) => [metric, 0]))
  },
  closing: {
    title: "",
    text: "",
    buttons: [{ label: "", action: "open_build_request" }, { label: "", action: "open_buy_results" }]
  }
});

const ensurePage = async () => {
  const existing = await OrganicPage.findOne({ key: ORGANIC_PAGE_KEY });
  if (existing) return existing;
  try {
    return await OrganicPage.create({ key: ORGANIC_PAGE_KEY, published: emptyPageContent(), draft: null, version: 0, versions: [] });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return OrganicPage.findOne({ key: ORGANIC_PAGE_KEY });
  }
};

const serializePage = (doc) => {
  const page = plain(doc);
  return {
    published: page.published || emptyPageContent(),
    draft: page.draft || null,
    draftSavedAt: iso(page.draftSavedAt),
    version: page.version || 0,
    publishedAt: iso(page.publishedAt),
    publishedBy: page.publishedBy || "",
    versions: (page.versions || []).map((entry) => ({
      id: String(entry._id),
      version: entry.version,
      at: iso(entry.at),
      by: entry.by || "",
      note: entry.note || "",
      content: entry.content
    }))
  };
};

/* ------------------------------------------------------------------ */
/* Built Glory Bytes                                                   */
/* ------------------------------------------------------------------ */

const BYTES_DEFAULTS = {
  plots_land: { name: "Plots & Land", types: ["plot", "land"] },
  commercial: { name: "Commercial", types: ["commercial"] },
  "3d_home": { name: "3D Print Home", types: ["3d_printing"] },
  residential: { name: "Residential", types: ["residential"] },
  organic_home: { name: "Organic Home", types: ["organic_home"] }
};

const REQUIRES_DISCLAIMER_TYPES = new Set(["plot", "land", "commercial"]);
export const bytesNeedDisclaimer = (panel) =>
  panel.key === "plots_land" || panel.key === "commercial" || (panel.types || []).some((type) => REQUIRES_DISCLAIMER_TYPES.has(type));

const ensureBytes = async () => {
  const count = await OrganicBytes.countDocuments({ key: { $in: BYTES_KEYS } });
  if (count < BYTES_KEYS.length) {
    try {
      await OrganicBytes.bulkWrite(BYTES_KEYS.map((key) => ({
        updateOne: {
          filter: { key },
          update: { $setOnInsert: { referenceId: makeReferenceId("organicBytes"), name: BYTES_DEFAULTS[key].name, types: BYTES_DEFAULTS[key].types } },
          upsert: true
        }
      })), { ordered: false });
    } catch (error) {
      // A concurrent first read inserted the same key; the unique index keeps exactly one document each.
      if (!onlyDuplicateKeyErrors(error)) throw error;
    }
  }
  const docs = await OrganicBytes.find({ key: { $in: BYTES_KEYS } });
  return BYTES_KEYS.map((key) => docs.find((doc) => doc.key === key)).filter(Boolean);
};

const serializePanel = (doc) => {
  const panel = plain(doc);
  return {
    key: panel.key,
    name: panel.name || "",
    badge: panel.badge || "",
    whyHeading: panel.whyHeading || "",
    title: panel.title || "",
    intro: panel.intro || "",
    stats: (panel.stats || []).map((stat, index) => ({ id: stat.id || `${panel.key}-stat-${index + 1}`, value: stat.value || "", label: stat.label || "" })),
    points: (panel.points || []).map((point, index) => ({
      id: point.id || `${panel.key}-point-${index + 1}`,
      icon: point.icon || "",
      title: point.title || "",
      description: point.description || ""
    })),
    disclaimer: panel.disclaimer || "",
    types: panel.types || [],
    updatedAt: iso(panel.updatedAt),
    updatedBy: panel.updatedBy || ""
  };
};

/* ------------------------------------------------------------------ */
/* Lead tags                                                           */
/* ------------------------------------------------------------------ */

/**
 * Classify a callback / enquiry as an organic lead. Returns null when it is not organic.
 * Order: explicit build request, explicit expert/call-us, any other "organic" mention (build), then organic_home listings.
 */
export const classifyLead = ({ text = "", sourceScreen = "", propertyType = null } = {}) => {
  if (sourceScreen === "web_nri_maintenance") return null;
  const haystack = `${text} ${sourceScreen}`.toLowerCase();
  if (/organic[\s_-]*build/.test(haystack)) return "organic_build";
  if (ORGANIC_RX.test(haystack) && /organic[\s_-]*expert|call[\s_-]*us|talk[\s_-]*to/.test(haystack)) return "organic_expert";
  if (ORGANIC_RX.test(haystack)) return "organic_build";
  if (propertyType === "organic_home") return "organic_explore";
  return null;
};

const serializeTag = (doc) => {
  const tag = plain(doc);
  const build = tag.build ? { plotSize: tag.build.plotSize || "", budget: tag.build.budget || "", city: tag.build.city || "", timeline: tag.build.timeline || "" } : null;
  return { source: tag.source, tab: tag.tab || null, at: iso(tag.at), converted: Boolean(tag.converted), build };
};

const tabNameFor = (tabs, type) => {
  if (!type) return null;
  return tabs.find((tab) => !tab.isAll && tab.visible !== false && (tab.types || []).includes(type))?.name || null;
};

/**
 * Derive organic lead tags from stored callbacks + buy enquiries and upsert them (unique kind + entityId).
 * Existing `build` details are never overwritten.
 */
const syncLeadTags = async ({ since, limit = 5000 } = {}) => {
  const [organicPropertyIds, pageDoc] = await Promise.all([
    Property.distinct("_id", { type: "organic_home", ...notDeleted }),
    OrganicPage.findOne({ key: ORGANIC_PAGE_KEY }).select("published").lean()
  ]);
  const organicIdSet = new Set(organicPropertyIds.map(String));
  const tabs = pageDoc?.published?.tabs || [];

  const callbackFilter = { ...notDeleted, $or: [{ reason: ORGANIC_RX }, { sourceScreen: ORGANIC_RX }] };
  if (since) callbackFilter.createdAt = { $gte: since };
  const enquiryFilter = {
    ...notDeleted,
    $or: [
      { "propertySnapshot.type": "organic_home" },
      { propertyId: { $in: organicPropertyIds } },
      { additionalMessage: ORGANIC_RX },
      { notes: ORGANIC_RX },
      { enquiryTypes: ORGANIC_RX }
    ]
  };
  if (since) enquiryFilter.createdAt = { $gte: since };

  const [callbacks, enquiries] = await Promise.all([
    Callback.find(callbackFilter).sort({ createdAt: -1 }).limit(limit).lean(),
    BuyEnquiry.find(enquiryFilter).sort({ createdAt: -1 }).limit(limit).lean()
  ]);

  const dealEnquiryIds = new Set((await SalesDeal.distinct("sourceEnquiryId", { sourceEnquiryId: { $in: enquiries.map((row) => row._id) }, ...notDeleted })).map(String));

  const operations = [];
  const push = (kind, entity, source, at, converted, propertyType) => {
    operations.push({
      updateOne: {
        filter: { kind, entityId: entity._id },
        update: {
          $set: { source, tab: kind === "buyEnquiries" ? tabNameFor(tabs, propertyType) : null, at, converted },
          $setOnInsert: { referenceId: makeReferenceId("organicLeadTags"), build: null }
        },
        upsert: true
      }
    });
  };

  for (const callback of callbacks) {
    const source = classifyLead({ text: callback.reason, sourceScreen: callback.sourceScreen });
    if (source) push("callbacks", callback, source, callback.createdAt, callback.status === "resolved");
  }
  for (const enquiry of enquiries) {
    const propertyType = enquiry.propertySnapshot?.type || (organicIdSet.has(String(enquiry.propertyId)) ? "organic_home" : null);
    const text = [enquiry.additionalMessage, enquiry.notes, ...(enquiry.enquiryTypes || [])].filter(Boolean).join(" ");
    const source = classifyLead({ text, propertyType });
    if (source) push("buyEnquiries", enquiry, source, enquiry.submittedAt || enquiry.createdAt, Boolean(enquiry.dealId) || dealEnquiryIds.has(String(enquiry._id)), propertyType);
  }

  if (operations.length) {
    try {
      await OrganicLeadTag.bulkWrite(operations, { ordered: false });
    } catch (error) {
      if (!onlyDuplicateKeyErrors(error)) throw error;
    }
  }
  return operations.length;
};

const countViews = async (propertyIds, from, to) => {
  if (!propertyIds.length) return 0;
  const [row] = await PropertyDailyStat.aggregate([
    { $match: { propertyId: { $in: propertyIds }, date: { $gte: from, $lt: to } } },
    { $group: { _id: null, views: { $sum: "$views" } } }
  ]);
  return row?.views || 0;
};

export const service = {
  /* ---------------- page ---------------- */
  async page() {
    return serializePage(await ensurePage());
  },

  async saveDraft(content, actor) {
    await ensurePage();
    const draft = content ? { draft: content, draftSavedAt: new Date() } : { draft: null, draftSavedAt: null };
    const doc = await OrganicPage.findOneAndUpdate({ key: ORGANIC_PAGE_KEY }, { $set: draft }, { returnDocument: "after" });
    return serializePage(doc);
  },

  async publish({ content, note }, actor) {
    const page = await ensurePage();
    const now = new Date();
    const by = await actorName(actor);
    const version = (page.version || 0) + 1;
    const doc = await OrganicPage.findOneAndUpdate(
      { key: ORGANIC_PAGE_KEY, version: page.version || 0 },
      {
        $set: { published: content, draft: null, draftSavedAt: null, version, publishedAt: now, publishedBy: by },
        $push: { versions: { $each: [{ version, at: now, by, note, content }], $position: 0, $slice: MAX_PAGE_VERSIONS } }
      },
      { returnDocument: "after" }
    );
    if (!doc) throw domainError("The page was published by someone else. Reload and try again.");
    return serializePage(doc);
  },

  /** Customer-facing: published content only. Read-only, so a GET never creates documents. */
  async publicPage() {
    const doc = await OrganicPage.findOne({ key: ORGANIC_PAGE_KEY }).select("published version publishedAt").lean();
    return {
      content: doc?.published || emptyPageContent(),
      version: doc?.version || 0,
      publishedAt: iso(doc?.publishedAt)
    };
  },

  async publicBytes() {
    const docs = await OrganicBytes.find({ key: { $in: BYTES_KEYS } }).lean();
    return BYTES_KEYS.map((key) => {
      const { updatedBy: _updatedBy, ...panel } = serializePanel(docs.find((doc) => doc.key === key) || { key, name: BYTES_DEFAULTS[key].name, types: BYTES_DEFAULTS[key].types });
      return panel;
    });
  },

  /* ---------------- bytes ---------------- */
  async bytes() {
    return (await ensureBytes()).map(serializePanel);
  },

  async saveBytes(panels, actor) {
    const keys = panels.map((panel) => panel.key);
    const missing = BYTES_KEYS.filter((key) => !keys.includes(key));
    if (missing.length || new Set(keys).size !== keys.length) {
      throw domainError(`panels must contain each of ${BYTES_KEYS.join(", ")} exactly once.`, missing.map((key) => ({ field: "panels", message: `Missing panel: ${key}` })));
    }
    const invalid = panels.filter((panel) => bytesNeedDisclaimer(panel) && !String(panel.disclaimer || "").trim());
    if (invalid.length) {
      throw domainError("Plot, land and commercial panels require a disclaimer.", invalid.map((panel) => ({ field: `panels.${panel.key}.disclaimer`, message: "disclaimer is required" })));
    }
    await ensureBytes();
    const by = await actorName(actor);
    await OrganicBytes.bulkWrite(panels.map((panel) => ({
      updateOne: {
        filter: { key: panel.key },
        update: {
          $set: {
            name: panel.name,
            badge: panel.badge,
            whyHeading: panel.whyHeading,
            title: panel.title,
            intro: panel.intro,
            stats: panel.stats.map((stat, index) => ({ id: stat.id || `${panel.key}-stat-${index + 1}`, value: stat.value, label: stat.label })),
            points: panel.points.map((point, index) => ({ id: point.id || `${panel.key}-point-${index + 1}`, icon: point.icon, title: point.title, description: point.description })),
            disclaimer: panel.disclaimer,
            types: panel.types,
            updatedBy: by
          }
        }
      }
    })));
    return (await ensureBytes()).map(serializePanel);
  },

  /* ---------------- lead tags ---------------- */
  classifyLead,
  syncLeadTags,

  async leadTags() {
    await syncLeadTags();
    const tags = await OrganicLeadTag.find({}).sort({ at: -1 }).limit(5000);
    const result = { callbacks: {}, buyEnquiries: {} };
    for (const tag of tags) result[tag.kind][String(tag.entityId)] = serializeTag(tag);
    return result;
  },

  /* ---------------- overview (last 30 days) ---------------- */
  async overview() {
    const now = new Date();
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const previousSince = new Date(now.getTime() - 60 * DAY_MS);
    await syncLeadTags({ since });

    const [organicPropertyIds, leads, converted, deviceCounts, openAlerts, monitoredHomes, organicHomes] = await Promise.all([
      Property.distinct("_id", { type: "organic_home", ...notDeleted }),
      OrganicLeadTag.countDocuments({ at: { $gte: since } }),
      OrganicLeadTag.countDocuments({ at: { $gte: since }, converted: true }),
      MonitorDevice.aggregate([
        { $match: { ...notDeleted, status: { $ne: "inactive" } } },
        { $group: { _id: "$status", count: { $sum: 1 } } }
      ]),
      MonitorAlert.countDocuments({ status: { $in: ["open", "acknowledged"] }, ...notDeleted }),
      MonitorHome.countDocuments(notDeleted),
      MonitorHome.find({ organic: true, ...notDeleted }).select("_id").lean()
    ]);

    // Listing views of organic_home properties (propertyDailyStats.views) — the only real traffic counter the clients feed.
    const [pageVisits30d, previousVisits] = await Promise.all([
      countViews(organicPropertyIds, since, now),
      countViews(organicPropertyIds, previousSince, since)
    ]);

    let avgIndoorAqi = null;
    if (organicHomes.length) {
      const latest = await MonitorReading.aggregate([
        { $match: { metric: "aqi", homeId: { $in: organicHomes.map((home) => home._id) } } },
        { $sort: { recordedAt: -1 } },
        { $group: { _id: "$homeId", value: { $first: "$value" } } }
      ]);
      if (latest.length) avgIndoorAqi = Math.round((latest.reduce((sum, row) => sum + row.value, 0) / latest.length) * 10) / 10;
    }

    const byStatus = Object.fromEntries(deviceCounts.map((row) => [row._id, row.count]));
    return {
      pageVisits30d,
      visitsChangePct: previousVisits > 0 ? Math.round(((pageVisits30d - previousVisits) / previousVisits) * 100) : 0,
      leads,
      converted,
      convertedPct: leads > 0 ? Math.round((converted / leads) * 100) : 0,
      sensorsOnline: byStatus.online || 0,
      sensorsOffline: byStatus.offline || 0,
      sensorsNeedService: byStatus.needs_service || 0,
      openAlerts,
      avgIndoorAqi,
      monitoredHomes
    };
  }
};

