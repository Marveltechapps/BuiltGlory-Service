import mongoose from "mongoose";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";

const { Mixed } = mongoose.Schema.Types;

/** organicPages. Singleton (key "organic"). referenceId prefix: BG-ORG. */
export const collectionName = "organicPages";
export const ORGANIC_PAGE_KEY = "organic";
export const MAX_PAGE_VERSIONS = 20;

const versionSchema = new mongoose.Schema({
  version: { type: Number, required: true, min: 1 },
  at: { type: Date, default: Date.now },
  by: { type: String, trim: true, maxlength: 120, default: "" },
  note: { type: String, trim: true, maxlength: 500, default: "" },
  content: { type: Mixed, required: true }
}, { _id: true });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("organicPages") },
  key: { type: String, required: true, unique: true, index: true, default: ORGANIC_PAGE_KEY },
  published: { type: Mixed, required: true },
  draft: { type: Mixed, default: null },
  draftSavedAt: { type: Date, default: null },
  /** Bumped only on publish. 0 until the first publish. */
  version: { type: Number, default: 0, min: 0 },
  publishedAt: { type: Date, default: null },
  publishedBy: { type: String, trim: true, maxlength: 120, default: "" },
  versions: { type: [versionSchema], default: [], validate: arrayMax(MAX_PAGE_VERSIONS) }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
};
