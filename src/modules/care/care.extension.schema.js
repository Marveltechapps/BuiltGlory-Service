import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";
import { CARE_ENTITY_TYPES } from "./care.constants.js";

const { ObjectId, Mixed } = mongoose.Schema.Types;

/** careExtensions: one overlay document per (entityType, entityId). referenceId prefix: BG-CEXT. */
export const collectionName = "careExtensions";

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("careExtensions") },
  entityType: { type: String, enum: CARE_ENTITY_TYPES, required: true },
  entityId: { type: ObjectId, required: true },
  data: { type: Mixed, default: {} },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ entityType: 1, entityId: 1 }, { unique: true });
};
