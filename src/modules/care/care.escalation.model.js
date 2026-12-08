import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./care.escalation.schema.js";

const schema = new mongoose.Schema(schemaDefinition, { timestamps: true, collection: collectionName, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const CareEscalation = mongoose.models.CareEscalation || mongoose.model("CareEscalation", schema);
