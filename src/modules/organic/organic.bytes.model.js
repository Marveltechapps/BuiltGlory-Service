import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./organic.bytes.schema.js";

const schema = new mongoose.Schema(schemaDefinition, { timestamps: true, collection: collectionName, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const OrganicBytes = mongoose.models.OrganicBytes || mongoose.model("OrganicBytes", schema);
