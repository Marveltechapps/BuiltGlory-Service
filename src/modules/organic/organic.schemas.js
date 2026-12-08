import { z } from "zod";
import { PROPERTY_TYPES } from "../../constants/enums.js";
import { BYTES_KEYS, MAX_BYTES_POINTS, MAX_BYTES_STATS } from "./organic.bytes.schema.js";
import { MONITOR_METRICS } from "../monitoring/monitoring.reading.schema.js";

const BUTTON_ACTIONS = ["scroll_listings", "open_call_us", "open_build_request", "open_buy_results"];
const propertyType = z.enum(PROPERTY_TYPES);
const text = (max) => z.string().trim().max(max);

const button = z.object({ label: text(80), action: z.enum(BUTTON_ACTIONS) });

const tab = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(80),
  image: text(1000),
  types: z.array(propertyType).max(PROPERTY_TYPES.length),
  visible: z.boolean(),
  isAll: z.boolean().optional()
});

const card = z.object({ id: z.string().trim().min(1).max(60), icon: text(60), title: text(160), line: text(400), visible: z.boolean() });
const feature = z.object({ id: z.string().trim().min(1).max(60), icon: text(60), title: text(160), description: text(600), visible: z.boolean() });

const metricValues = z.object(Object.fromEntries(MONITOR_METRICS.map((key) => [key, z.number().finite()])));

export const pageContent = z.object({
  hero: z.object({ image: text(1000), badge: text(80), headline: text(200), intro: text(1000), primary: button, secondary: button }),
  tabs: z.array(tab).min(1).max(30),
  why: z.object({ title: text(200), text: text(1000), cards: z.array(card).max(12) }),
  wellness: z.object({ title: text(200), text: text(1000), features: z.array(feature).max(12) }),
  monitor: z.object({ showSample: z.boolean(), label: text(120), title: text(200), values: metricValues }),
  closing: z.object({ title: text(200), text: text(1000), buttons: z.tuple([button, button]) })
}).superRefine((content, ctx) => {
  if (!content.tabs.some((item) => item.isAll === true)) {
    ctx.addIssue({ code: "custom", path: ["tabs"], message: "tabs must include the All tab (isAll: true)" });
  }
  if (new Set(content.tabs.map((item) => item.id)).size !== content.tabs.length) {
    ctx.addIssue({ code: "custom", path: ["tabs"], message: "tab ids must be unique" });
  }
});

export const saveDraftSchema = z.object({
  body: z.object({ content: pageContent.nullable() })
}).passthrough();

export const publishSchema = z.object({
  body: z.object({
    content: pageContent,
    note: z.string().trim().min(1, "note is required").max(500)
  })
}).passthrough();

const bytesPanel = z.object({
  key: z.enum(BYTES_KEYS),
  name: text(120),
  badge: text(80),
  whyHeading: text(160),
  title: text(200),
  intro: text(1000),
  stats: z.array(z.object({ id: z.string().trim().max(60).optional(), value: text(60), label: text(120) })).max(MAX_BYTES_STATS),
  points: z.array(z.object({ id: z.string().trim().max(60).optional(), icon: text(60), title: text(160), description: text(600) })).max(MAX_BYTES_POINTS),
  disclaimer: text(1500),
  types: z.array(propertyType).max(PROPERTY_TYPES.length)
});

export const saveBytesSchema = z.object({
  body: z.object({ panels: z.array(bytesPanel).min(1).max(BYTES_KEYS.length) })
}).passthrough();
