import { z } from "zod";
import { MONITOR_METRICS } from "./monitoring.reading.schema.js";
import { DEVICE_STATUSES, DEVICE_TYPES, POWER_SOURCES } from "./monitoring.device.schema.js";
import { ALERT_STATUSES } from "./monitoring.alert.schema.js";

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid id");
const metric = z.enum(MONITOR_METRICS);
const isoDate = z.coerce.date();
const nullableDate = z.union([z.null(), isoDate]);
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const band = z.object({
  goodMin: z.number().finite(),
  goodMax: z.number().finite(),
  warnMin: z.number().finite(),
  warnMax: z.number().finite()
}).refine(
  (b) => b.warnMin <= b.goodMin && b.goodMin <= b.goodMax && b.goodMax <= b.warnMax,
  { message: "Bands must satisfy warnMin <= goodMin <= goodMax <= warnMax" }
);

const bandsByMetric = z.object(Object.fromEntries(MONITOR_METRICS.map((key) => [key, band.optional()]))).strict();

const power = z.object({
  source: z.enum(POWER_SOURCES).optional(),
  level: z.number().min(0).max(100).nullable().optional()
});

const deviceSerial = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9._:\-]*$/, "Device id may contain letters, digits and . _ : -");

export const homeIdParam = z.object({
  params: z.object({ id: objectId }).passthrough()
}).passthrough();

export const saveHomeSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    title: z.string().trim().max(200).optional(),
    city: z.string().trim().max(100).optional(),
    ownerName: z.string().trim().max(120).optional(),
    ownerPhone: z.string().trim().max(30).optional(),
    ownerEmail: z.union([z.literal(""), z.string().trim().email().max(200)]).optional(),
    organic: z.boolean().optional(),
    app: z.object({
      installed: z.boolean().optional(),
      lastOpenAt: nullableDate.optional(),
      pushEnabled: z.boolean().optional(),
      visible: z.array(metric).max(MONITOR_METRICS.length).optional()
    }).optional()
  })
}).passthrough();

export const createDeviceSchema = z.object({
  body: z.object({
    id: deviceSerial,
    type: z.enum(DEVICE_TYPES),
    model: z.string().trim().max(120).optional(),
    firmware: z.string().trim().max(60).optional(),
    homeId: objectId.nullable().optional(),
    installedOn: nullableDate.optional(),
    status: z.enum(DEVICE_STATUSES).optional(),
    power: power.optional()
  })
}).passthrough();

export const saveDeviceSchema = z.object({
  params: z.object({ id: deviceSerial }).passthrough(),
  body: z.object({
    model: z.string().trim().max(120).optional(),
    firmware: z.string().trim().max(60).optional(),
    homeId: objectId.nullable().optional(),
    installedOn: nullableDate.optional(),
    status: z.enum(DEVICE_STATUSES).optional(),
    power: power.optional(),
    note: z.string().trim().max(500).optional()
  })
}).passthrough();

export const replaceDeviceSchema = z.object({
  params: z.object({ id: deviceSerial }).passthrough(),
  body: z.object({
    newId: deviceSerial,
    model: z.string().trim().max(120).optional()
  })
}).passthrough();

export const readingsSchema = z.object({
  params: z.object({ homeId: objectId }).passthrough(),
  query: z.object({
    range: z.enum(["24h", "7d", "30d"]).optional()
  }).passthrough().optional()
}).passthrough();

export const saveRangesSchema = z.object({
  body: z.object({
    global: bandsByMetric.optional(),
    overrides: z.record(objectId, bandsByMetric).optional()
  }).refine((b) => b.global !== undefined || b.overrides !== undefined, { message: "global or overrides is required" })
}).passthrough();

export const alertIdParam = z.object({
  params: z.object({ id: objectId }).passthrough()
}).passthrough();

export const saveAlertSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    status: z.enum(ALERT_STATUSES).optional(),
    assigneeId: z.string().trim().max(80).nullable().optional(),
    ticket: z.object({
      contractId: z.string().trim().min(1).max(80),
      repairId: z.string().trim().min(1).max(80),
      at: isoDate.optional()
    }).nullable().optional(),
    ownerNotified: z.boolean().optional()
  })
}).passthrough();

export const alertNoteSchema = z.object({
  params: z.object({ id: objectId }).passthrough(),
  body: z.object({
    text: z.string().trim().min(1).max(2000)
  })
}).passthrough();

export const ingestSchema = z.object({
  body: z.object({
    readings: z.array(z.object({
      metric,
      value: z.number().finite(),
      recordedAt: isoDate.optional()
    }).refine((r) => !r.recordedAt || r.recordedAt.getTime() <= Date.now() + MAX_FUTURE_SKEW_MS, {
      message: "recordedAt cannot be in the future",
      path: ["recordedAt"]
    })).min(1).max(100)
  })
}).passthrough();
