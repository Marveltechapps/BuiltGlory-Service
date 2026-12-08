import mongoose from "mongoose";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";
import { MONITOR_METRICS } from "./monitoring.reading.schema.js";

const { ObjectId } = mongoose.Schema.Types;

/** monitorAlerts. referenceId prefix: BG-MA. */
export const collectionName = "monitorAlerts";

export const ALERT_LEVELS = ["warning", "alert"];
export const ALERT_STATUSES = ["open", "acknowledged", "resolved"];

const noteSchema = new mongoose.Schema({
  text: { type: String, trim: true, maxlength: 2000, required: true },
  at: { type: Date, default: Date.now },
  by: { type: String, trim: true, maxlength: 120, default: "" }
}, { _id: true });

const ticketSchema = new mongoose.Schema({
  contractId: { type: String, trim: true, maxlength: 80 },
  repairId: { type: String, trim: true, maxlength: 80 },
  at: { type: Date, default: Date.now }
}, { _id: false });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("monitorAlerts") },
  homeId: { type: ObjectId, ref: "MonitorHome", required: true },
  deviceId: { type: ObjectId, ref: "MonitorDevice", required: true },
  metric: { type: String, enum: MONITOR_METRICS, required: true },
  value: { type: Number, required: true },
  level: { type: String, enum: ALERT_LEVELS, required: true },
  at: { type: Date, default: Date.now, required: true },
  ownerNotified: { type: Boolean, default: false },
  status: { type: String, enum: ALERT_STATUSES, default: "open" },
  /** Derived (status !== "resolved" and not deleted). Backs the unique "one live alert per home+metric" index. */
  isActive: { type: Boolean, default: true },
  assigneeId: { type: String, trim: true, maxlength: 80, default: null },
  notes: { type: [noteSchema], default: [], validate: arrayMax(500) },
  ticket: { type: ticketSchema, default: null },
  resolvedAt: { type: Date, default: null }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.pre("validate", function deriveIsActive() {
    this.isActive = this.status !== "resolved" && this.isDeleted !== true;
  });
  schema.index({ homeId: 1, metric: 1 }, { unique: true, partialFilterExpression: { isActive: true } });
  schema.index({ status: 1, at: -1 });
  schema.index({ homeId: 1, at: -1 });
};
