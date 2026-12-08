import { Router } from "express";
import { authenticate, requireAnyPermission } from "../../middleware/auth.js";
import { validateZod } from "../../middleware/validateZod.js";
import { controller } from "./organic.controller.js";
import { saveDraftSchema, publishSchema, saveBytesSchema } from "./organic.schemas.js";
import { controller as monitoring } from "../monitoring/monitoring.controller.js";
import {
  saveHomeSchema, homeIdParam, createDeviceSchema, saveDeviceSchema, replaceDeviceSchema, readingsSchema,
  saveRangesSchema, saveAlertSchema, alertNoteSchema, ingestSchema
} from "../monitoring/monitoring.schemas.js";

/**
 * Organic page / Built Glory Bytes / lead tags (/admin/organic/*) and home monitoring (/admin/monitoring/*,
 * POST /monitoring/ingest). Specific paths are registered before parameterised ones.
 */
const router = Router();

const CONTENT = ["content.write"];
const MONITOR_READ = ["monitoring.read"];
const MONITOR_WRITE = ["monitoring.write"];

/* ---------- organic ---------- */
router.get("/organic/page", controller.publicPage);
router.get("/organic/bytes", controller.publicBytes);
router.get("/admin/organic/page", authenticate("admin"), requireAnyPermission(CONTENT), controller.page);
router.patch("/admin/organic/page/draft", authenticate("admin"), requireAnyPermission(CONTENT), validateZod(saveDraftSchema), controller.saveDraft);
router.post("/admin/organic/page/publish", authenticate("admin"), requireAnyPermission(CONTENT), validateZod(publishSchema), controller.publish);
router.get("/admin/organic/bytes", authenticate("admin"), requireAnyPermission(CONTENT), controller.bytes);
router.patch("/admin/organic/bytes", authenticate("admin"), requireAnyPermission(CONTENT), validateZod(saveBytesSchema), controller.saveBytes);
router.get("/admin/organic/lead-tags", authenticate("admin"), requireAnyPermission(["leads.organic", "enquiries.read", "content.write"]), controller.leadTags);
router.get("/admin/organic/overview", authenticate("admin"), requireAnyPermission(["content.write", "leads.organic", "monitoring.read"]), controller.overview);

/* ---------- monitoring: collections and specific paths first ---------- */
router.get("/admin/monitoring/homes", authenticate("admin"), requireAnyPermission(MONITOR_READ), monitoring.homes);
router.get("/admin/monitoring/devices", authenticate("admin"), requireAnyPermission(MONITOR_READ), monitoring.devices);
router.post("/admin/monitoring/devices", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(createDeviceSchema), monitoring.createDevice);
router.get("/admin/monitoring/ranges", authenticate("admin"), requireAnyPermission(MONITOR_READ), monitoring.ranges);
router.patch("/admin/monitoring/ranges", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(saveRangesSchema), monitoring.saveRanges);
router.get("/admin/monitoring/alerts", authenticate("admin"), requireAnyPermission(MONITOR_READ), monitoring.alerts);

/* ---------- monitoring: parameterised paths ---------- */
router.patch("/admin/monitoring/homes/:id", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(saveHomeSchema), monitoring.saveHome);
router.post("/admin/monitoring/homes/:id/resend-alert", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(homeIdParam), monitoring.resendAlert);
router.post("/admin/monitoring/devices/:id/replace", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(replaceDeviceSchema), monitoring.replaceDevice);
router.patch("/admin/monitoring/devices/:id", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(saveDeviceSchema), monitoring.saveDevice);
router.get("/admin/monitoring/readings/:homeId", authenticate("admin"), requireAnyPermission(MONITOR_READ), validateZod(readingsSchema), monitoring.readings);
router.post("/admin/monitoring/alerts/:id/notes", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(alertNoteSchema), monitoring.addNote);
router.patch("/admin/monitoring/alerts/:id", authenticate("admin"), requireAnyPermission(MONITOR_WRITE), validateZod(saveAlertSchema), monitoring.saveAlert);

/* ---------- device ingest: authenticated by `Authorization: Device <ingestToken>` inside the service ---------- */
router.post("/monitoring/ingest", validateZod(ingestSchema), monitoring.ingest);

export default router;
