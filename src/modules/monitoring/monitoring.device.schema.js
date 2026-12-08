import mongoose from "mongoose";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";

const { ObjectId } = mongoose.Schema.Types;

/** monitorDevices. referenceId prefix: BG-MD. `serial` is the public device code the dashboard calls `id`. */
export const collectionName = "monitorDevices";

export const DEVICE_TYPES = ["air", "water"];
export const DEVICE_STATUSES = ["online", "offline", "needs_service", "inactive"];
export const POWER_SOURCES = ["battery", "mains"];

const historySchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  text: { type: String, trim: true, maxlength: 1000, required: true },
  by: { type: String, trim: true, maxlength: 120, default: "" }
}, { _id: true });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("monitorDevices") },
  serial: { type: String, required: true, unique: true, trim: true, maxlength: 64 },
  type: { type: String, enum: DEVICE_TYPES, required: true },
  model: { type: String, trim: true, maxlength: 120, default: "" },
  firmware: { type: String, trim: true, maxlength: 60, default: "" },
  homeId: { type: ObjectId, ref: "MonitorHome", default: null },
  installedOn: { type: Date, default: null },
  status: { type: String, enum: DEVICE_STATUSES, default: "offline" },
  lastSyncAt: { type: Date, default: null },
  power: {
    source: { type: String, enum: POWER_SOURCES, default: "mains" },
    level: { type: Number, min: 0, max: 100, default: null }
  },
  replacedBy: { type: ObjectId, ref: "MonitorDevice", default: null },
  /** sha256 of the ingest token. The raw token is returned once on create/replace and never stored. */
  ingestTokenHash: { type: String, select: false },
  history: { type: [historySchema], default: [], validate: arrayMax(500) }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ homeId: 1, status: 1 });
  schema.index({ status: 1, lastSyncAt: 1 });
  schema.index({ ingestTokenHash: 1 }, { unique: true, partialFilterExpression: { ingestTokenHash: { $type: "string" } } });
};
