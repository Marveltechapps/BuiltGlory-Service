import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";

const { ObjectId } = mongoose.Schema.Types;

/** monitorReadings. High-volume sensor points written by POST /monitoring/ingest. No soft delete / referenceId. */
export const collectionName = "monitorReadings";

export const AIR_METRICS = ["aqi", "pm25", "co2", "humidity", "temperature"];
export const WATER_METRICS = ["tds", "ph", "hardness"];
export const MONITOR_METRICS = [...AIR_METRICS, ...WATER_METRICS];

export const schemaDefinition = {
  homeId: { type: ObjectId, ref: "MonitorHome", required: true },
  deviceId: { type: ObjectId, ref: "MonitorDevice", required: true },
  metric: { type: String, enum: MONITOR_METRICS, required: true },
  value: { type: Number, required: true },
  recordedAt: { type: Date, required: true, default: Date.now }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ homeId: 1, recordedAt: -1 });
  schema.index({ deviceId: 1, recordedAt: -1 });
  schema.index({ homeId: 1, metric: 1, recordedAt: -1 });
};
