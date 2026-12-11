import mongoose from "mongoose";
import { ACTOR_TYPES, DOCUMENT_PURPOSES } from "../../constants/enums.js";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";

const { ObjectId } = mongoose.Schema.Types;

export const collectionName = "customerRequests";

/** Records an admin asks a customer to complete: a buyer's sales deal or a seller's sell request. */
export const REQUEST_ENTITY_TYPES = ["sales_deal", "sell_request"];
export const REQUEST_ITEM_KINDS = ["text", "number", "date", "document", "media"];
export const REQUEST_ITEM_STATUSES = ["pending", "submitted", "verified", "rejected"];
export const REQUEST_STATUSES = ["pending", "submitted", "verified", "rejected", "cancelled"];

const submissionSchema = new mongoose.Schema({
  value: { type: String, maxlength: 2000 },
  documentIds: { type: [{ type: ObjectId, ref: "Document" }], default: undefined, validate: arrayMax(10) },
  submittedAt: { type: Date, default: Date.now },
  reviewStatus: { type: String, enum: ["verified", "rejected"] },
  reviewNote: { type: String, maxlength: 1000 },
  reviewedAt: Date
}, { _id: false });

const itemSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true, maxlength: 80 },
  label: { type: String, required: true, trim: true, maxlength: 200 },
  kind: { type: String, enum: REQUEST_ITEM_KINDS, required: true },
  required: { type: Boolean, default: true },
  helpText: { type: String, maxlength: 500 },
  documentPurpose: { type: String, enum: DOCUMENT_PURPOSES },
  status: { type: String, enum: REQUEST_ITEM_STATUSES, default: "pending" },
  value: { type: String, maxlength: 2000 },
  documentIds: { type: [{ type: ObjectId, ref: "Document" }], default: undefined, validate: arrayMax(10) },
  submittedAt: Date,
  reviewedAt: Date,
  reviewNote: { type: String, maxlength: 1000 },
  /** Every submission is kept so rejected uploads stay auditable after a resubmit. */
  submissions: { type: [submissionSchema], default: undefined, validate: arrayMax(20) }
}, { _id: false });

const historySchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  action: { type: String, enum: ["created", "submitted", "verified", "rejected", "cancelled"], required: true },
  itemKey: String,
  note: { type: String, maxlength: 1000 },
  actorType: { type: String, enum: ACTOR_TYPES },
  actorId: ObjectId
}, { _id: false });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true },
  entityType: { type: String, enum: REQUEST_ENTITY_TYPES, required: true },
  entityId: { type: ObjectId, required: true },
  customerId: { type: ObjectId, ref: "User", required: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  message: { type: String, maxlength: 2000 },
  status: { type: String, enum: REQUEST_STATUSES, default: "pending" },
  items: { type: [itemSchema], validate: arrayMax(20) },
  dueAt: Date,
  createdBy: { type: ObjectId, ref: "Admin" },
  history: { type: [historySchema], default: undefined, validate: arrayMax(200) },
  lastActivityAt: { type: Date, default: Date.now }
};

export const configureSchema = (schema) => {
  schema.index({ entityType: 1, entityId: 1, createdAt: -1 });
  schema.index({ customerId: 1, status: 1, createdAt: -1 });
  applySchemaDefaults(schema);
};
