import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { CARE_SETTINGS_KEY } from "./care.constants.js";

const { ObjectId, Mixed } = mongoose.Schema.Types;

/**
 * careSettings singleton (key "care"). Defaults are written explicitly by the service on first read ($setOnInsert),
 * so nested paths intentionally carry no schema defaults. `filters`, `home` and `categories` are Mixed because their
 * items carry display keys (e.g. `isNew`) that collide with Mongoose reserved names.
 */
export const collectionName = "careSettings";

export const schemaDefinition = {
  key: { type: String, required: true, unique: true, default: CARE_SETTINGS_KEY, index: true },
  sla: {
    seniorResponseMins: { type: Number, min: 0 },
    enquiryResponseMins: { type: Number, min: 0 },
    sellCallbackMins: { type: Number, min: 0 },
    offerDueHours: { type: Number, min: 0 },
    advisorCallHours: { type: Number, min: 0 },
    docPickupHours: { type: Number, min: 0 },
    inspectionDays: { type: Number, min: 0 },
    legalDays: { type: Number, min: 0 }
  },
  escalation: {
    autoEscalate: { type: Boolean },
    graceMins: { type: Number, min: 0 },
    channels: { type: [String], default: undefined },
    /** Admin or care staff id. */
    managerId: { type: String, default: null }
  },
  filters: { type: Mixed },
  home: { type: Mixed },
  categories: { type: [Mixed], default: undefined },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
};
