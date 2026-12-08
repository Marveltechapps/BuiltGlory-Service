import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./care.savedSearchAlert.schema.js";

const schema = new mongoose.Schema(schemaDefinition, { timestamps: true, collection: collectionName, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const SavedSearchAlert = mongoose.models.SavedSearchAlert || mongoose.model("SavedSearchAlert", schema);
