import crypto from "node:crypto";
import mongoose from "mongoose";
import { MonitorHome } from "./monitoring.home.model.js";
import { MonitorDevice } from "./monitoring.device.model.js";
import { MonitorReading } from "./monitoring.reading.model.js";
import { MonitorRange } from "./monitoring.range.model.js";
import { MonitorAlert } from "./monitoring.alert.model.js";
import { DEFAULT_GLOBAL_RANGES, RANGES_KEY } from "./monitoring.range.schema.js";
import { MONITOR_METRICS } from "./monitoring.reading.schema.js";
import { Admin } from "../admins/admins.model.js";
import { User } from "../users/users.model.js";
import { enqueueInAppAndPush } from "../../services/notification.service.js";
import { logger } from "../../config/logger.js";
import { badRequest, conflict, domainError, notFound, unauthorized } from "./monitoring.error.js";

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;
const HOUR_MS = 60 * 60 * 1000;
const RANGE_WINDOWS = {
  "24h": { windowMs: 24 * HOUR_MS, bucketMs: HOUR_MS },
  "7d": { windowMs: 7 * 24 * HOUR_MS, bucketMs: 6 * HOUR_MS },
  "30d": { windowMs: 30 * 24 * HOUR_MS, bucketMs: 24 * HOUR_MS }
};
export const OFFLINE_AFTER_HOURS = 6;

const METRIC_LABELS = {
  aqi: { label: "Air quality index", unit: "" },
  pm25: { label: "PM2.5", unit: " µg/m³" },
  co2: { label: "CO₂", unit: " ppm" },
  humidity: { label: "Humidity", unit: "%" },
  temperature: { label: "Temperature", unit: "°C" },
  tds: { label: "TDS", unit: " ppm" },
  ph: { label: "pH", unit: "" },
  hardness: { label: "Hardness", unit: " mg/L" }
};

const isObjectId = (value) => typeof value === "string" && OBJECT_ID.test(value);
const idOf = (value) => (value == null ? null : String(value));
const iso = (value) => (value ? new Date(value).toISOString() : null);
const plain = (doc) => (typeof doc?.toObject === "function" ? doc.toObject() : doc);
const notDeleted = { isDeleted: { $ne: true } };
const isDuplicateKey = (error) => error?.code === 11000;

const actorName = async (actor) => {
  if (!actor?.id) return "System";
  const admin = await Admin.findById(actor.id).select("name").lean();
  return admin?.name || "Admin";
};

/* ------------------------------------------------------------------ */
/* Serializers                                                         */
/* ------------------------------------------------------------------ */

const serializeHome = (doc) => {
  const home = plain(doc);
  const id = String(home._id);
  return {
    id,
    _id: id,
    referenceId: home.referenceId,
    propertyId: idOf(home.propertyId),
    contractId: idOf(home.contractId),
    title: home.title || "",
    city: home.city || "",
    ownerName: home.ownerName || "",
    ownerPhone: home.ownerPhone || "",
    ownerEmail: home.ownerEmail || "",
    organic: Boolean(home.organic),
    app: {
      installed: Boolean(home.app?.installed),
      lastOpenAt: iso(home.app?.lastOpenAt),
      pushEnabled: Boolean(home.app?.pushEnabled),
      visible: home.app?.visible || [],
      lastAlertSentAt: iso(home.app?.lastAlertSentAt),
      sent: (home.app?.sent || []).map((entry, index) => ({
        id: `${id}:${new Date(entry.at).getTime()}:${index}`,
        at: iso(entry.at),
        text: entry.text || "",
        by: entry.by || ""
      }))
    }
  };
};

const serialsByDeviceId = async (deviceIds) => {
  const ids = [...new Set(deviceIds.filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const rows = await MonitorDevice.find({ _id: { $in: ids } }).select("serial").lean();
  return new Map(rows.map((row) => [String(row._id), row.serial]));
};

const serializeDevice = (doc, serials = new Map()) => {
  const device = plain(doc);
  return {
    id: device.serial,
    serial: device.serial,
    referenceId: device.referenceId,
    type: device.type,
    model: device.model || "",
    firmware: device.firmware || "",
    homeId: idOf(device.homeId),
    installedOn: iso(device.installedOn),
    status: device.status,
    lastSyncAt: iso(device.lastSyncAt),
    power: { source: device.power?.source || "mains", level: device.power?.level ?? null },
    replacedBy: device.replacedBy ? serials.get(String(device.replacedBy)) || String(device.replacedBy) : null,
    history: (device.history || []).map((entry) => ({
      id: String(entry._id),
      at: iso(entry.at),
      text: entry.text,
      by: entry.by || ""
    }))
  };
};

const serializeDevices = async (docs) => {
  const serials = await serialsByDeviceId(docs.map((doc) => plain(doc).replacedBy));
  return docs.map((doc) => serializeDevice(doc, serials));
};

const serializeAlert = (doc, serials = new Map()) => {
  const alert = plain(doc);
  const id = String(alert._id);
  return {
    id,
    _id: id,
    referenceId: alert.referenceId,
    homeId: idOf(alert.homeId),
    deviceId: serials.get(String(alert.deviceId)) || idOf(alert.deviceId),
    metric: alert.metric,
    value: alert.value,
    level: alert.level,
    at: iso(alert.at),
    ownerNotified: Boolean(alert.ownerNotified),
    status: alert.status,
    assigneeId: alert.assigneeId || null,
    notes: (alert.notes || []).map((note) => ({ id: String(note._id), text: note.text, at: iso(note.at), by: note.by || "" })),
    ticket: alert.ticket?.contractId ? { contractId: alert.ticket.contractId, repairId: alert.ticket.repairId, at: iso(alert.ticket.at) } : null,
    resolvedAt: iso(alert.resolvedAt)
  };
};

const serializeAlerts = async (docs) => {
  const serials = await serialsByDeviceId(docs.map((doc) => plain(doc).deviceId));
  return docs.map((doc) => serializeAlert(doc, serials));
};

/* ------------------------------------------------------------------ */
/* Ranges                                                              */
/* ------------------------------------------------------------------ */

const ensureRanges = async () => {
  const existing = await MonitorRange.findOne({ key: RANGES_KEY });
  if (existing) return existing;
  try {
    return await MonitorRange.create({ key: RANGES_KEY, global: structuredClone(DEFAULT_GLOBAL_RANGES), overrides: {}, updatedAt: new Date() });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return MonitorRange.findOne({ key: RANGES_KEY });
  }
};

const serializeRanges = (doc) => {
  const ranges = plain(doc);
  return {
    global: { ...structuredClone(DEFAULT_GLOBAL_RANGES), ...(ranges.global || {}) },
    overrides: ranges.overrides || {},
    updatedAt: iso(ranges.updatedAt)
  };
};

const bandFor = (ranges, homeId, metric) => ranges.overrides?.[String(homeId)]?.[metric] || ranges.global[metric];

/** null = inside the good band, "warning" = outside good but inside warn, "alert" = outside warn. */
export const levelFor = (value, band) => {
  if (!band) return null;
  if (value >= band.goodMin && value <= band.goodMax) return null;
  if (value >= band.warnMin && value <= band.warnMax) return "warning";
  return "alert";
};

/* ------------------------------------------------------------------ */
/* Alerts engine                                                       */
/* ------------------------------------------------------------------ */

/**
 * Open an alert for each metric whose latest value is outside the good band, unless a live (open/acknowledged)
 * alert already exists for that home + metric. `latest` is Map<metric, { value, at, deviceId }>.
 */
const openAlertsForLatest = async (homeId, latest, rangesDoc) => {
  const ranges = serializeRanges(rangesDoc || await ensureRanges());
  const opened = [];
  for (const [metric, point] of latest) {
    const level = levelFor(point.value, bandFor(ranges, homeId, metric));
    if (!level) continue;
    const live = await MonitorAlert.exists({ homeId, metric, status: { $in: ["open", "acknowledged"] }, ...notDeleted });
    if (live) continue;
    try {
      opened.push(await MonitorAlert.create({
        homeId,
        deviceId: point.deviceId,
        metric,
        value: point.value,
        level,
        at: point.at || new Date()
      }));
    } catch (error) {
      // Lost a race with a concurrent ingest: the unique live-alert index guarantees one open alert.
      if (!isDuplicateKey(error)) throw error;
    }
  }
  return opened;
};

const latestReadingsForHome = async (homeId, since) => {
  const rows = await MonitorReading.aggregate([
    { $match: { homeId: new mongoose.Types.ObjectId(String(homeId)), ...(since ? { recordedAt: { $gte: since } } : {}) } },
    { $sort: { recordedAt: -1 } },
    { $group: { _id: "$metric", value: { $first: "$value" }, at: { $first: "$recordedAt" }, deviceId: { $first: "$deviceId" } } }
  ]);
  return new Map(rows.map((row) => [row._id, { value: row.value, at: row.at, deviceId: row.deviceId }]));
};

/* ------------------------------------------------------------------ */
/* Devices                                                             */
/* ------------------------------------------------------------------ */

const newIngestToken = () => {
  const token = `bgd_${crypto.randomBytes(24).toString("hex")}`;
  return { token, hash: hashToken(token) };
};
const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

const assertHomeExists = async (homeId) => {
  if (!homeId) return;
  const exists = await MonitorHome.exists({ _id: homeId, ...notDeleted });
  if (!exists) throw domainError("homeId does not reference a monitored home.");
};

const findDevice = async (serial) => {
  const device = await MonitorDevice.findOne({ serial, ...notDeleted });
  if (!device) throw notFound("Device not found.");
  return device;
};

const findAlert = async (id) => {
  const alert = isObjectId(String(id)) ? await MonitorAlert.findOne({ _id: id, ...notDeleted }) : null;
  if (!alert) throw notFound("Alert not found.");
  return alert;
};

const findHome = async (id) => {
  const home = isObjectId(String(id)) ? await MonitorHome.findOne({ _id: id, ...notDeleted }) : null;
  if (!home) throw notFound("Monitored home not found.");
  return home;
};

const findUserByPhone = async (phone) => {
  const raw = String(phone || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  const normalized = new Set([digits]);
  if (digits.length === 10) normalized.add(`91${digits}`);
  return User.findOne({
    $or: [{ phoneNormalized: { $in: [...normalized] } }, { phone: raw }],
    ...notDeleted
  });
};

const describeAlert = (alert, home) => {
  const meta = METRIC_LABELS[alert.metric] || { label: alert.metric, unit: "" };
  const place = home.title ? ` at ${home.title}` : "";
  return `${meta.label} reading of ${alert.value}${meta.unit} is outside the healthy range${place}.`;
};

export const service = {
  /* ---------------- homes ---------------- */
  async homes() {
    const homes = await MonitorHome.find(notDeleted).sort({ createdAt: -1 });
    return homes.map(serializeHome);
  },

  async saveHome(id, body, actor) {
    const home = await findHome(id);
    for (const field of ["title", "city", "ownerName", "ownerPhone", "ownerEmail", "organic"]) {
      if (body[field] !== undefined) home.set(field, body[field]);
    }
    const app = body.app || {};
    for (const field of ["installed", "lastOpenAt", "pushEnabled"]) {
      if (app[field] !== undefined) home.set(`app.${field}`, app[field]);
    }
    if (app.visible !== undefined) home.set("app.visible", [...new Set(app.visible)]);
    await home.save();
    return serializeHome(home);
  },

  /** Used by care when an NRI contract reaches keys_handed_over / active. Idempotent by contractId, then propertyId. */
  async upsertHome({ propertyId, contractId, title, city, ownerName, ownerPhone, ownerEmail, organic } = {}) {
    const find = async () => {
      if (contractId) {
        const byContract = await MonitorHome.findOne({ contractId });
        if (byContract) return byContract;
      }
      return propertyId ? MonitorHome.findOne({ propertyId }) : null;
    };
    const apply = (home) => {
      const values = { title, city, ownerName, ownerPhone, ownerEmail };
      for (const [key, value] of Object.entries(values)) if (value) home.set(key, value);
      if (organic !== undefined) home.set("organic", Boolean(organic));
      if (contractId && !home.contractId) home.set("contractId", contractId);
      if (propertyId && !home.propertyId) home.set("propertyId", propertyId);
      if (home.isDeleted) { home.set("isDeleted", false); home.set("deletedAt", null); }
      return home;
    };
    const existing = await find();
    if (existing) return serializeHome(await apply(existing).save());
    try {
      const home = new MonitorHome({});
      return serializeHome(await apply(home).save());
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const raced = await find();
      if (!raced) throw error;
      return serializeHome(await apply(raced).save());
    }
  },

  async resendAlert(homeId, actor) {
    const home = await findHome(homeId);
    const alert = await MonitorAlert.findOne({ homeId: home._id, status: { $in: ["open", "acknowledged"] }, ...notDeleted }).sort({ at: -1 });
    const text = alert ? describeAlert(plain(alert), home) : "Your home monitoring needs attention";
    const user = await findUserByPhone(home.ownerPhone);
    if (user) {
      try {
        await enqueueInAppAndPush({
          userId: user._id,
          event: "home_monitoring_alert",
          recipient: String(user._id),
          title: "Home monitoring alert",
          message: text,
          notificationType: "home_monitoring",
          entityType: "monitoredHome",
          entityId: String(home._id),
          payload: { title: "Home monitoring alert", message: text, homeId: String(home._id), alertId: alert ? String(alert._id) : "" }
        });
      } catch (error) {
        // The sent log below is the audit trail the operator sees; a delivery failure must not hide it.
        logger.warn({ event: "monitor_alert_notify_failed", homeId: String(home._id), message: error?.message });
      }
    }
    const now = new Date();
    home.app.sent.push({ at: now, text: text, by: await actorName(actor) });
    home.set("app.lastAlertSentAt", now);
    await home.save();
    if (alert && user && !alert.ownerNotified) {
      alert.ownerNotified = true;
      await alert.save();
    }
    return serializeHome(home);
  },

  /* ---------------- devices ---------------- */
  async devices() {
    return serializeDevices(await MonitorDevice.find(notDeleted).sort({ createdAt: -1 }));
  },

  async createDevice(body, actor) {
    const serial = String(body.id).trim();
    if (await MonitorDevice.exists({ serial })) throw conflict("A device with this id already exists.");
    await assertHomeExists(body.homeId);
    const { token, hash } = newIngestToken();
    const by = await actorName(actor);
    let device;
    try {
      device = await MonitorDevice.create({
        serial,
        type: body.type,
        model: body.model || "",
        firmware: body.firmware || "",
        homeId: body.homeId || null,
        installedOn: body.installedOn ?? null,
        status: body.status || "offline",
        power: { source: body.power?.source || "mains", level: body.power?.level ?? null },
        ingestTokenHash: hash,
        history: [{ at: new Date(), text: "Device registered", by }]
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict("A device with this id already exists.");
      throw error;
    }
    const [serialized] = await serializeDevices([device]);
    return { ...serialized, ingestToken: token };
  },

  async saveDevice(serial, body, actor) {
    const device = await findDevice(serial);
    if (body.homeId !== undefined) await assertHomeExists(body.homeId);
    for (const field of ["model", "firmware", "status"]) {
      if (body[field] !== undefined) device.set(field, body[field]);
    }
    if (body.homeId !== undefined) device.set("homeId", body.homeId);
    if (body.installedOn !== undefined) device.set("installedOn", body.installedOn);
    if (body.power?.source !== undefined) device.set("power.source", body.power.source);
    if (body.power?.level !== undefined) device.set("power.level", body.power.level);
    if (body.note) device.history.push({ at: new Date(), text: body.note, by: await actorName(actor) });
    await device.save();
    const [serialized] = await serializeDevices([device]);
    return serialized;
  },

  /** Returns [old, new]. The new device carries `ingestToken` once. */
  async replaceDevice(serial, body, actor) {
    const old = await findDevice(serial);
    const newSerial = String(body.newId).trim();
    if (newSerial === old.serial) throw badRequest("newId must differ from the device being replaced.");
    if (old.status === "inactive" && old.replacedBy) throw conflict("This device has already been replaced.");
    if (await MonitorDevice.exists({ serial: newSerial })) throw conflict("A device with this id already exists.");
    const { token, hash } = newIngestToken();
    const by = await actorName(actor);
    const now = new Date();
    let fresh;
    try {
      fresh = await MonitorDevice.create({
        serial: newSerial,
        type: old.type,
        model: body.model || old.model || "",
        firmware: "",
        homeId: old.homeId || null,
        installedOn: now,
        status: "offline",
        power: { source: old.power?.source || "mains", level: null },
        ingestTokenHash: hash,
        history: [{ at: now, text: `Installed as replacement for ${old.serial}`, by }]
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict("A device with this id already exists.");
      throw error;
    }
    old.set("status", "inactive");
    old.set("replacedBy", fresh._id);
    old.history.push({ at: now, text: `Replaced by ${newSerial}`, by });
    await old.save();
    const serials = new Map([[String(fresh._id), fresh.serial]]);
    return [serializeDevice(old, serials), { ...serializeDevice(fresh, serials), ingestToken: token }];
  },

  /* ---------------- readings ---------------- */
  async readings(homeId, range = "24h") {
    const window = RANGE_WINDOWS[range];
    if (!window) throw badRequest("range must be one of 24h, 7d, 30d.");
    const home = await findHome(homeId);
    const since = new Date(Date.now() - window.windowMs);
    const [bucketed, latestRows] = await Promise.all([
      MonitorReading.aggregate([
        { $match: { homeId: home._id, recordedAt: { $gte: since } } },
        { $addFields: { ms: { $toLong: "$recordedAt" } } },
        { $group: {
          _id: { metric: "$metric", bucket: { $subtract: ["$ms", { $mod: ["$ms", window.bucketMs] }] } },
          avg: { $avg: "$value" }
        } }
      ]),
      latestReadingsForHome(home._id, since)
    ]);
    const points = new Map();
    for (const row of bucketed) {
      const point = points.get(row._id.bucket) || { t: new Date(row._id.bucket).toISOString() };
      point[row._id.metric] = Math.round(row.avg * 100) / 100;
      points.set(row._id.bucket, point);
    }
    const latest = {};
    let latestAt = null;
    for (const [metric, reading] of latestRows) {
      latest[metric] = reading.value;
      if (!latestAt || reading.at > latestAt) latestAt = reading.at;
    }
    return {
      homeId: String(home._id),
      range,
      points: [...points.entries()].sort((a, b) => a[0] - b[0]).map(([, point]) => point),
      latest,
      latestAt: iso(latestAt)
    };
  },

  /* ---------------- ranges ---------------- */
  async ranges() {
    return serializeRanges(await ensureRanges());
  },

  async saveRanges(body, actor) {
    const doc = await ensureRanges();
    const current = serializeRanges(doc);
    if (body.global) {
      const next = { ...current.global };
      for (const metric of MONITOR_METRICS) if (body.global[metric]) next[metric] = body.global[metric];
      doc.set("global", next);
      doc.markModified("global");
    }
    if (body.overrides) {
      doc.set("overrides", body.overrides);
      doc.markModified("overrides");
    }
    doc.set("updatedAt", new Date());
    if (actor?.id) doc.set("updatedBy", actor.id);
    await doc.save();
    return serializeRanges(doc);
  },

  /* ---------------- alerts ---------------- */
  async alerts() {
    return serializeAlerts(await MonitorAlert.find(notDeleted).sort({ at: -1 }).limit(1000));
  },

  async saveAlert(id, body, actor) {
    const alert = await findAlert(id);
    if (body.status && body.status !== alert.status) {
      const from = alert.status;
      const to = body.status;
      if (to === "acknowledged" && from !== "open") throw domainError("Only an open alert can be acknowledged. Reopen it first.");
      if (to === "open" && from === "resolved") {
        const live = await MonitorAlert.exists({ _id: { $ne: alert._id }, homeId: alert.homeId, metric: alert.metric, status: { $in: ["open", "acknowledged"] }, ...notDeleted });
        if (live) throw conflict("Another alert is already open for this home and metric.");
      }
      alert.set("status", to);
      alert.set("resolvedAt", to === "resolved" ? new Date() : null);
    }
    if (body.assigneeId !== undefined) alert.set("assigneeId", body.assigneeId || null);
    if (body.ownerNotified !== undefined) alert.set("ownerNotified", body.ownerNotified);
    if (body.ticket !== undefined) {
      alert.set("ticket", body.ticket ? { contractId: body.ticket.contractId, repairId: body.ticket.repairId, at: body.ticket.at || new Date() } : null);
    }
    try {
      await alert.save();
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict("Another alert is already open for this home and metric.");
      throw error;
    }
    const [serialized] = await serializeAlerts([alert]);
    return serialized;
  },

  async addNote(id, text, actor) {
    const alert = await findAlert(id);
    alert.notes.push({ text, at: new Date(), by: await actorName(actor) });
    await alert.save();
    const [serialized] = await serializeAlerts([alert]);
    return serialized;
  },

  /* ---------------- device ingest ---------------- */
  /** Authenticated by `Authorization: Device <ingestToken>` (no admin session). */
  async ingest(authorization, body) {
    const match = /^Device\s+(\S+)$/i.exec(String(authorization || "").trim());
    if (!match) throw unauthorized("Device token required.");
    const device = await MonitorDevice.findOne({ ingestTokenHash: hashToken(match[1]), ...notDeleted });
    if (!device) throw unauthorized("Unknown device token.");
    if (device.status === "inactive") throw conflict("This device has been deactivated.");
    if (!device.homeId) throw domainError("Device is not assigned to a home.");

    const now = new Date();
    const rows = body.readings.map((reading) => ({
      homeId: device.homeId,
      deviceId: device._id,
      metric: reading.metric,
      value: reading.value,
      recordedAt: reading.recordedAt || now
    }));
    await MonitorReading.insertMany(rows);
    await MonitorDevice.updateOne({ _id: device._id, status: { $ne: "inactive" } }, { $set: { lastSyncAt: now, status: "online" } });

    const latest = new Map();
    for (const row of rows) {
      const current = latest.get(row.metric);
      if (!current || row.recordedAt >= current.at) latest.set(row.metric, { value: row.value, at: row.recordedAt, deviceId: device._id });
    }
    const opened = await openAlertsForLatest(device.homeId, latest);
    return { accepted: rows.length, deviceId: device.serial, lastSyncAt: now.toISOString(), alertsOpened: opened.length };
  },

  /* ---------------- job helpers ---------------- */
  /** Cron: online devices silent for OFFLINE_AFTER_HOURS become offline. */
  async markStaleDevicesOffline(now = new Date()) {
    const cutoff = new Date(now.getTime() - OFFLINE_AFTER_HOURS * HOUR_MS);
    const result = await MonitorDevice.updateMany(
      { status: "online", lastSyncAt: { $lt: cutoff }, ...notDeleted },
      { $set: { status: "offline" }, $push: { history: { at: now, text: `No reading for ${OFFLINE_AFTER_HOURS} hours`, by: "System" } } }
    );
    return { offline: result.modifiedCount || 0 };
  },

  /** Cron: re-check the latest reading per metric (last 24h) of every home against the bands. */
  async evaluateAlerts(now = new Date()) {
    const since = new Date(now.getTime() - 24 * HOUR_MS);
    const homeIds = await MonitorReading.distinct("homeId", { recordedAt: { $gte: since } });
    const rangesDoc = await ensureRanges();
    let opened = 0;
    for (const homeId of homeIds) {
      const latest = await latestReadingsForHome(homeId, since);
      opened += (await openAlertsForLatest(homeId, latest, rangesDoc)).length;
    }
    return { homes: homeIds.length, opened };
  }
};
