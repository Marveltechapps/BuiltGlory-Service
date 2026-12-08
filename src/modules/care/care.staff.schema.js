import mongoose from "mongoose";
import { applySchemaDefaults } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";
import { CARE_STAFF_ROLES } from "./care.constants.js";

const { ObjectId } = mongoose.Schema.Types;

/** careStaff: field staff shown in care pickers (login operators are projected from admins, not stored here). */
export const collectionName = "careStaff";

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("careStaff") },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
  role: { type: String, enum: CARE_STAFF_ROLES, required: true },
  phone: { type: String, trim: true, maxlength: 30, default: "" },
  vehicle: { type: String, trim: true, maxlength: 120 },
  trade: { type: String, trim: true, maxlength: 120 },
  active: { type: Boolean, default: true },
  adminId: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ active: 1, role: 1 });
};
