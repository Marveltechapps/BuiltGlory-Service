import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";
import { SLA_KINDS } from "./care.constants.js";

const { ObjectId } = mongoose.Schema.Types;

/** careEscalations: one row per SLA alertKey (`${kind}:${entityId}`). referenceId prefix: BG-CESC. */
export const collectionName = "careEscalations";

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("careEscalations") },
  alertKey: { type: String, required: true, unique: true, trim: true },
  kind: { type: String, enum: SLA_KINDS, required: true },
  entityType: { type: String, required: true },
  entityId: { type: ObjectId, required: true },
  dueAt: { type: Date },
  escalatedAt: { type: Date, required: true, default: Date.now },
  /** Admin or care staff id. */
  to: { type: String, trim: true },
  toName: { type: String, trim: true, default: null },
  auto: { type: Boolean, default: false },
  note: { type: String, maxlength: 1000 },
  by: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ kind: 1, escalatedAt: -1 });
};
