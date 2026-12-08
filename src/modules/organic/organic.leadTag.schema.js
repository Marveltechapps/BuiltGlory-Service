import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";

const { ObjectId } = mongoose.Schema.Types;

/** organicLeadTags. referenceId prefix: BG-OLT. Derived from callbacks + buyEnquiries. */
export const collectionName = "organicLeadTags";

export const LEAD_KINDS = ["callbacks", "buyEnquiries"];
export const LEAD_SOURCES = ["organic_expert", "organic_explore", "organic_build"];

const buildSchema = new mongoose.Schema({
  plotSize: { type: String, trim: true, maxlength: 80, default: "" },
  budget: { type: String, trim: true, maxlength: 80, default: "" },
  city: { type: String, trim: true, maxlength: 80, default: "" },
  timeline: { type: String, trim: true, maxlength: 80, default: "" }
}, { _id: false });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("organicLeadTags") },
  kind: { type: String, enum: LEAD_KINDS, required: true },
  entityId: { type: ObjectId, required: true },
  source: { type: String, enum: LEAD_SOURCES, required: true },
  tab: { type: String, trim: true, maxlength: 80, default: null },
  at: { type: Date, required: true, default: Date.now },
  converted: { type: Boolean, default: false },
  build: { type: buildSchema, default: null }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ kind: 1, entityId: 1 }, { unique: true });
  schema.index({ at: -1 });
  schema.index({ source: 1, at: -1 });
};
