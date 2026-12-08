import { asyncHandler } from "../../utils/asyncHandler.js";
import { ok } from "../../utils/response.js";
import { service } from "./monitoring.service.js";

export const controller = {
  homes: asyncHandler(async (req, res) => ok(res, await service.homes())),
  saveHome: asyncHandler(async (req, res) => ok(res, await service.saveHome(req.params.id, req.body, req.actor))),
  resendAlert: asyncHandler(async (req, res) => ok(res, await service.resendAlert(req.params.id, req.actor))),

  devices: asyncHandler(async (req, res) => ok(res, await service.devices())),
  createDevice: asyncHandler(async (req, res) => ok(res, await service.createDevice(req.body, req.actor))),
  saveDevice: asyncHandler(async (req, res) => ok(res, await service.saveDevice(req.params.id, req.body, req.actor))),
  replaceDevice: asyncHandler(async (req, res) => ok(res, await service.replaceDevice(req.params.id, req.body, req.actor))),

  readings: asyncHandler(async (req, res) => ok(res, await service.readings(req.params.homeId, req.query?.range || "24h"))),

  ranges: asyncHandler(async (req, res) => ok(res, await service.ranges())),
  saveRanges: asyncHandler(async (req, res) => ok(res, await service.saveRanges(req.body, req.actor))),

  alerts: asyncHandler(async (req, res) => ok(res, await service.alerts())),
  saveAlert: asyncHandler(async (req, res) => ok(res, await service.saveAlert(req.params.id, req.body, req.actor))),
  addNote: asyncHandler(async (req, res) => ok(res, await service.addNote(req.params.id, req.body.text, req.actor))),

  ingest: asyncHandler(async (req, res) => ok(res, await service.ingest(req.headers.authorization, req.body)))
};
