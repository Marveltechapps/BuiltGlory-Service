import mongoose from "mongoose";
import { applySchemaDefaults, arrayMax } from "../../database/schemaCommon.js";
import { makeReferenceId } from "../../utils/id.js";

const { ObjectId } = mongoose.Schema.Types;

/** monitoredHomes. referenceId prefix: BG-MH. Created by care when an NRI contract reaches keys_handed_over/active. */
export const collectionName = "monitoredHomes";

const sentLogSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  text: { type: String, maxlength: 1000 },
  by: { type: String }
}, { _id: false });

export const schemaDefinition = {
  referenceId: { type: String, required: true, unique: true, index: true, default: () => makeReferenceId("monitoredHomes") },
  // Left undefined (not null) when unlinked so the partial unique indexes below ignore the row.
  propertyId: { type: ObjectId, ref: "Property" },
  contractId: { type: ObjectId, ref: "NriContract" },
  title: { type: String, trim: true, maxlength: 200, default: "" },
  city: { type: String, trim: true, maxlength: 100, default: "" },
  ownerName: { type: String, trim: true, maxlength: 120, default: "" },
  ownerPhone: { type: String, trim: true, maxlength: 30, default: "" },
  ownerEmail: { type: String, trim: true, lowercase: true, maxlength: 200, default: "" },
  organic: { type: Boolean, default: false },
  app: {
    installed: { type: Boolean, default: false },
    lastOpenAt: { type: Date, default: null },
    pushEnabled: { type: Boolean, default: false },
    visible: { type: [String], default: [] },
    lastAlertSentAt: { type: Date, default: null },
    sent: { type: [sentLogSchema], default: [], validate: arrayMax(500) }
  }
};

export const configureSchema = (schema) => {
  applySchemaDefaults(schema);
  schema.index({ propertyId: 1 }, { unique: true, partialFilterExpression: { propertyId: { $type: "objectId" } } });
  schema.index({ contractId: 1 }, { unique: true, partialFilterExpression: { contractId: { $type: "objectId" } } });
  schema.index({ organic: 1 });
};
