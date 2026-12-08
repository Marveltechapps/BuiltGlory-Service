import { createService } from "../../services/service.factory.js";
import { validatePropertyPublication } from "../../services/workflow.rules.js";
import { repository } from "./properties.repository.js";
import { resolvePropertyType } from "./properties.propertyType.utils.js";
import { domainError, forbidden } from "./properties.error.js";
import { resolveAddressCoordinates } from "../geo/geo.coordinates.js";

const baseService = createService({
  collection: "properties",
  repository,
  workflowField: "status",
  workflowMap: "propertyStatus",
  ownerField: null
});

const withResolvedType = async (data = {}) => {
  const payload = { ...data };
  if (payload.type || payload.specs) {
    payload.type = resolvePropertyType({ type: payload.type, specs: payload.specs });
  }
  if (payload.address && typeof payload.address === "object") {
    payload.address = await resolveAddressCoordinates(payload.address, { refine: true });
  }
  return payload;
};

/** Merge admin verification input over the stored block; checker identity and timestamps come from the server. */
const stampVerification = async (id, input, actor) => {
  const before = await repository.findById(id);
  const current = before.verification?.toObject?.() || before.verification || {};
  const now = new Date();
  const next = { ...current };
  for (const key of ["title", "legal", "site"]) {
    if (!input[key]) continue;
    next[key] = { ...(current[key] || {}), ...input[key], checkedAt: now, checkedBy: actor?.id };
  }
  if (input.isVerified !== undefined) {
    next.isVerified = input.isVerified === true || input.isVerified === "true";
    next.verifiedAt = next.isVerified ? now : null;
    next.verifiedBy = next.isVerified ? actor?.id : null;
  }
  return next;
};

const canPublish = (actor) =>
  actor?.role === "super_admin" || actor?.permissions?.includes("*") || actor?.permissions?.includes("properties.publish");

export const service = {
  ...baseService,
  async create(data, actor) {
    const payload = await withResolvedType(data);
    if (payload.status === "available") {
      if (!canPublish(actor)) throw forbidden("Publishing a property requires properties.publish.");
      validatePropertyPublication(payload);
      if (payload.isVisibleOnApp === undefined) payload.isVisibleOnApp = true;
    } else if (payload.status === "draft") {
      payload.isVisibleOnApp = false;
    }
    return baseService.create(payload, actor);
  },
  async update(id, data, actor, req) {
    const payload = await withResolvedType(data);
    if (payload.verification) payload.verification = await stampVerification(id, payload.verification, actor);
    return baseService.update(id, payload, actor, req);
  },
  async transition(id, to, actor, req, extra = {}) {
    if (to === "sold") {
      const before = await repository.findById(id);
      if (!["available", "reserved"].includes(before.status)) {
        throw domainError("Only available or reserved properties can be marked sold.");
      }
      if (!extra.closedDealId) {
        const { SalesDeal } = await import("../salesDeals/salesDeals.model.js");
        const deal = await SalesDeal.findOne({ propertyId: before._id, stage: "closed", isDeleted: { $ne: true } }).select("_id");
        if (!deal) throw domainError("Sold status requires a closed sales deal.");
        extra = { ...extra, closedDealId: deal._id };
      }
    }
    return baseService.transition(id, to, actor, req, extra);
  }
};
