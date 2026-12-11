import { asyncHandler } from "../../utils/asyncHandler.js";
import { ok, created } from "../../utils/response.js";
import { service } from "./customerRequests.service.js";

export const controller = {
  getAdminCustomerRequests: asyncHandler(async (req, res) => {
    const result = await service.adminList(req.query);
    ok(res, result.data, result.meta);
  }),
  createAdminCustomerRequest: asyncHandler(async (req, res) => {
    created(res, await service.adminCreate(req.body, req.actor, req));
  }),
  reviewAdminCustomerRequest: asyncHandler(async (req, res) => {
    ok(res, await service.adminReview(req.params.requestId, req.body, req.actor, req));
  }),
  cancelAdminCustomerRequest: asyncHandler(async (req, res) => {
    ok(res, await service.adminCancel(req.params.requestId, req.body, req.actor, req));
  }),
  getMeCustomerRequests: asyncHandler(async (req, res) => {
    const result = await service.customerList(req.query, req.actor);
    ok(res, result.data, result.meta);
  }),
  submitMeCustomerRequest: asyncHandler(async (req, res) => {
    ok(res, await service.customerSubmit(req.params.requestId, req.body, req.actor, req));
  })
};
