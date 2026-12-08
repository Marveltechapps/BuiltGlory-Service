import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { NOTIFICATION_EVENTS } from "./care.constants.js";

const { ObjectId } = mongoose.Schema.Types;

/** notificationTemplates: one document per event. Inactive templates never change existing notification copy. */
export const collectionName = "notificationTemplates";

export const schemaDefinition = {
  event: { type: String, enum: NOTIFICATION_EVENTS, required: true, unique: true },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  audience: { type: String, trim: true, maxlength: 100, default: "" },
  active: { type: Boolean, default: false },
  channels: {
    push: { type: Boolean, default: false },
    email: { type: Boolean, default: false },
    whatsapp: { type: Boolean, default: false }
  },
  title: { type: String, trim: true, maxlength: 200, default: "" },
  body: { type: String, maxlength: 2000, default: "" },
  variables: { type: [String], default: [] },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
};
