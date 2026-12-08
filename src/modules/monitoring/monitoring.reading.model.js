import mongoose from "mongoose";
import { schemaDefinition, configureSchema, collectionName } from "./monitoring.reading.schema.js";

const schema = new mongoose.Schema(schemaDefinition, { timestamps: true, collection: collectionName, toJSON: { virtuals: true }, toObject: { virtuals: true } });
configureSchema?.(schema);
export const MonitorReading = mongoose.models.MonitorReading || mongoose.model("MonitorReading", schema);
