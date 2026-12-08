import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./organic.page.schema.js";

const schema = new mongoose.Schema(schemaDefinition, { timestamps: true, minimize: false, collection: collectionName, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const OrganicPage = mongoose.models.OrganicPage || mongoose.model("OrganicPage", schema);
