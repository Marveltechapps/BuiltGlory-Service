import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { ALERT_FREQUENCIES } from "./care.constants.js";

const { ObjectId } = mongoose.Schema.Types;

/** savedSearchAlerts: alert preferences layered on searchHistory rows. */
export const collectionName = "savedSearchAlerts";

export const schemaDefinition = {
  searchHistoryId: { type: ObjectId, ref: "SearchHistory", required: true, unique: true },
  alerts: {
    enabled: { type: Boolean, default: false },
    frequency: { type: String, enum: ALERT_FREQUENCIES, default: "daily" },
    channels: { type: [String], default: [] }
  },
  lastAlertAt: { type: Date, default: null },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ "alerts.enabled": 1 });
};
