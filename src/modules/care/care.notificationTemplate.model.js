import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./care.notificationTemplate.schema.js";

const schema = new mongoose.Schema(schemaDefinition, { timestamps: true, collection: collectionName, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const NotificationTemplate = mongoose.models.NotificationTemplate || mongoose.model("NotificationTemplate", schema);
