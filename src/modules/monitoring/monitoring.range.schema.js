import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";

const { ObjectId, Mixed } = mongoose.Schema.Types;

/** monitorRanges. Singleton (key "ranges"). Global healthy bands per metric + per-home overrides. */
export const collectionName = "monitorRanges";
export const RANGES_KEY = "ranges";

/** Operating limits (not sample data). Seeded once on first read; admins can change them. */
export const DEFAULT_GLOBAL_RANGES = {
  aqi: { goodMin: 0, goodMax: 50, warnMin: 0, warnMax: 100 },
  pm25: { goodMin: 0, goodMax: 12, warnMin: 0, warnMax: 35 },
  co2: { goodMin: 400, goodMax: 800, warnMin: 400, warnMax: 1200 },
  humidity: { goodMin: 30, goodMax: 60, warnMin: 20, warnMax: 70 },
  temperature: { goodMin: 20, goodMax: 28, warnMin: 16, warnMax: 32 },
  tds: { goodMin: 0, goodMax: 150, warnMin: 0, warnMax: 300 },
  ph: { goodMin: 6.5, goodMax: 8.5, warnMin: 6, warnMax: 9 },
  hardness: { goodMin: 0, goodMax: 120, warnMin: 0, warnMax: 200 }
};

export const schemaDefinition = {
  key: { type: String, required: true, unique: true, index: true, default: RANGES_KEY },
  global: { type: Mixed, default: () => structuredClone(DEFAULT_GLOBAL_RANGES) },
  /** { [homeId]: Partial<Record<metric, band>> } */
  overrides: { type: Mixed, default: () => ({}) },
  updatedAt: { type: Date, default: Date.now },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
};
