import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./monitoring.range.schema.js";

// timestamps stay off: `updatedAt` is an explicit field (the dashboard shows when thresholds last changed).
const schema = new mongoose.Schema(schemaDefinition, { collection: collectionName, minimize: false, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const MonitorRange = mongoose.models.MonitorRange || mongoose.model("MonitorRange", schema);
