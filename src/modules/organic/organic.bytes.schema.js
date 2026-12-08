import mongoose from "mongoose";
import { PROPERTY_TYPES } from "../../constants/enums.js";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";

/** organicBytes ("Built Glory Bytes" panels). One document per key. referenceId prefix: BG-OBY. */
export const collectionName = "organicBytes";

export const BYTES_KEYS = ["plots_land", "commercial", "3d_home", "residential", "organic_home"];
export const MAX_BYTES_STATS = 4;
export const MAX_BYTES_POINTS = 12;

const statSchema = new mongoose.Schema({
  id: { type: String, trim: true, maxlength: 60 },
  value: { type: String, trim: true, maxlength: 60, default: "" },
  label: { type: String, trim: true, maxlength: 120, default: "" }
}, { _id: false });

const pointSchema = new mongoose.Schema({
  id: { type: String, trim: true, maxlength: 60 },
  icon: { type: String, trim: true, maxlength: 60, default: "" },
  title: { type: String, trim: true, maxlength: 160, default: "" },
  description: { type: String, trim: true, maxlength: 600, default: "" }
}, { _id: false });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("organicBytes") },
  key: { type: String, enum: BYTES_KEYS, required: true, unique: true, index: true },
  name: { type: String, trim: true, maxlength: 120, default: "" },
  badge: { type: String, trim: true, maxlength: 80, default: "" },
  whyHeading: { type: String, trim: true, maxlength: 160, default: "" },
  title: { type: String, trim: true, maxlength: 200, default: "" },
  intro: { type: String, trim: true, maxlength: 1000, default: "" },
  stats: { type: [statSchema], default: [], validate: arrayMax(MAX_BYTES_STATS) },
  points: { type: [pointSchema], default: [], validate: arrayMax(MAX_BYTES_POINTS) },
  disclaimer: { type: String, trim: true, maxlength: 1500, default: "" },
  types: { type: [{ type: String, enum: PROPERTY_TYPES }], default: [] },
  updatedBy: { type: String, trim: true, maxlength: 120, default: "" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
};
