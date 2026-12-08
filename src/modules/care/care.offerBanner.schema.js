import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";
import {
  BANNER_AUDIENCES,
  BANNER_LINK_TYPES,
  BANNER_PLACEMENTS,
  BANNER_PRESETS,
  BANNER_TEXT_TONES
} from "./care.constants.js";

const { ObjectId } = mongoose.Schema.Types;

/** offerBanners. referenceId prefix: BG-BAN. startAt/endAt are calendar dates (YYYY-MM-DD) as the dashboard sends them. */
export const collectionName = "offerBanners";

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("offerBanners") },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  tag: { type: String, trim: true, maxlength: 80, default: "" },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  subtitle: { type: String, trim: true, maxlength: 400, default: "" },
  cta: { type: String, trim: true, maxlength: 80, default: "" },
  image: { type: String, default: "" },
  preset: { type: String, enum: BANNER_PRESETS, default: "sunset" },
  textTone: { type: String, enum: BANNER_TEXT_TONES, default: "light" },
  link: {
    type: { type: String, enum: BANNER_LINK_TYPES, default: "none" },
    target: { type: String, trim: true, maxlength: 1000, default: "" }
  },
  placements: { type: [{ type: String, enum: BANNER_PLACEMENTS }], default: [] },
  audience: { type: String, enum: BANNER_AUDIENCES, default: "all" },
  startAt: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  endAt: { type: String, default: null, match: /^\d{4}-\d{2}-\d{2}$/ },
  enabled: { type: Boolean, default: true },
  order: { type: Number, default: 0, min: 0 },
  terms: { type: String, maxlength: 5000, default: "" },
  stats: {
    impressions: { type: Number, default: 0, min: 0 },
    clicks: { type: Number, default: 0, min: 0 }
  },
  createdBy: { type: ObjectId, ref: "Admin" },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ enabled: 1, order: 1 });
};
