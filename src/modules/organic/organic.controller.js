import { asyncHandler } from "../../utils/asyncHandler.js";
import { ok } from "../../utils/response.js";
import { service } from "./organic.service.js";

export const controller = {
  page: asyncHandler(async (req, res) => ok(res, await service.page())),
  publicPage: asyncHandler(async (req, res) => ok(res, await service.publicPage())),
  publicBytes: asyncHandler(async (req, res) => ok(res, await service.publicBytes())),
  saveDraft: asyncHandler(async (req, res) => ok(res, await service.saveDraft(req.body.content, req.actor))),
  publish: asyncHandler(async (req, res) => ok(res, await service.publish(req.body, req.actor))),
  bytes: asyncHandler(async (req, res) => ok(res, await service.bytes())),
  saveBytes: asyncHandler(async (req, res) => ok(res, await service.saveBytes(req.body.panels, req.actor))),
  leadTags: asyncHandler(async (req, res) => ok(res, await service.leadTags())),
  overview: asyncHandler(async (req, res) => ok(res, await service.overview()))
};
