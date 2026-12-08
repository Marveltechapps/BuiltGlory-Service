import mongoose from "mongoose";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";
import { NRI_SERVICE_KEYS, NRI_STATUSES } from "./care.constants.js";

const { ObjectId, Mixed } = mongoose.Schema.Types;

/** nriContracts. referenceId prefix: BG-NRI. quote/handover/ops/billing mirror the dashboard NriContract shape. */
export const collectionName = "nriContracts";

const statusHistorySchema = new mongoose.Schema({
  status: { type: String, enum: NRI_STATUSES, required: true },
  at: { type: Date, default: Date.now },
  /** Admin id that made the change. */
  by: { type: String },
  byName: { type: String },
  note: { type: String, maxlength: 1000 }
}, { _id: false });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("nriContracts") },
  ownerName: { type: String, required: true, trim: true, maxlength: 120 },
  ownerUserId: { type: ObjectId, ref: "User", default: null },
  enquiryId: { type: ObjectId, ref: "BuyEnquiry", default: null },
  country: { type: String, trim: true, maxlength: 80, default: "" },
  dialCode: { type: String, trim: true, maxlength: 10, default: "" },
  phone: { type: String, required: true, trim: true, maxlength: 30 },
  email: { type: String, trim: true, lowercase: true, maxlength: 200, default: "" },
  property: {
    id: { type: ObjectId, ref: "Property", default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    sizeSqft: { type: Number, min: 0, default: 0 }
  },
  services: { type: [{ type: String, enum: NRI_SERVICE_KEYS }], default: [] },
  /** Admin or care staff id. */
  rmId: { type: String, default: null },
  coordinatorId: { type: String, default: null },
  status: { type: String, enum: NRI_STATUSES, default: "quote_pending", index: true },
  statusHistory: { type: [statusHistorySchema], default: [], validate: arrayMax(200) },
  quote: { type: Mixed, default: null },
  handover: { type: Mixed, default: null },
  ops: { type: Mixed, default: () => ({}) },
  billing: { type: Mixed, default: () => ({}) },
  createdBy: { type: ObjectId, ref: "Admin" },
  updatedBy: { type: ObjectId, ref: "Admin" }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ createdAt: -1 });
  schema.index({ enquiryId: 1 }, { sparse: true });
  schema.index({ "property.id": 1 }, { sparse: true });
};
