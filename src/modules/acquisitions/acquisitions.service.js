import { createService } from "../../services/service.factory.js";
import { repository } from "./acquisitions.repository.js";
import { SellRequest } from "../sellRequests/sellRequests.model.js";
import { Property } from "../properties/properties.model.js";
import { User } from "../users/users.model.js";
import { domainError } from "./acquisitions.error.js";
import { makeReferenceId } from "../../utils/id.js";
import { writeAuditLog } from "../../services/audit.service.js";
import { withTransaction } from "../../database/transactions.js";
import { assertLegalVerification } from "../../services/legalDocumentRules.service.js";
import { DEFAULT_OFFER_VALIDITY_DAYS } from "../../utils/dealSchedule.js";
import { mergeAdminNegotiation } from "./acquisitions.offers.js";
const baseService = createService({ collection: "acquisitions", repository, workflowField: "stage", workflowMap: "acquisitionStage", ownerField: null });
const ACQUISITION_SELL_REQUEST_STATUSES = ["new", "under_review", "accepted", "approved", "active"];
const fillSnapshot = (snapshot, seller) => {
  const next = { ...snapshot };
  for (const key of ["name", "phone", "email", "userType", "kycStatus"]) {
    if ((next[key] === undefined || next[key] === null || next[key] === "") && seller?.[key]) next[key] = seller[key];
  }
  return next;
};
const sellerSnapshotFor = async (sellRequest) => {
  const snapshot = { ...(sellRequest.sellerSnapshot?.toObject?.() || sellRequest.sellerSnapshot || {}) };
  if (!sellRequest.sellerId) return snapshot;
  const seller = await User.findById(sellRequest.sellerId).select("name phone email userType kycStatus").lean();
  return fillSnapshot(snapshot, seller);
};
const linkSellRequest = (sellRequestId, acquisitionId, status) => {
  if (!sellRequestId || !acquisitionId) return Promise.resolve();
  const $set = { acquisitionId };
  if (status) $set.status = status;
  return SellRequest.updateOne({ _id: sellRequestId }, { $set });
};

/** Sell-request address uses `street`; Property address uses `line1` (QA-BUG-001). */
const mapSellAddressToProperty = (address) => {
  if (!address || typeof address !== "object") return address;
  const src = typeof address.toObject === "function" ? address.toObject() : { ...address };
  const { street, line1, ...rest } = src;
  return {
    ...rest,
    line1: line1 || street || undefined
  };
};

const assertSellerKycVerified = async (acquisition) => {
  let kycStatus = acquisition.sellerSnapshot?.kycStatus;
  if (acquisition.sellerId) {
    const seller = await User.findById(acquisition.sellerId).select("kycStatus").lean();
    if (seller?.kycStatus) kycStatus = seller.kycStatus;
  }
  if (kycStatus !== "verified") {
    throw domainError("Seller KYC must be verified before token-to-seller or seller payout.");
  }
};
const buildAcquisitionFromSellRequest = (sellRequest, data = {}, sellerSnapshot) => ({
  ...data,
  stage: "pending_review",
  createdFrom: "sell_request",
  sellRequestId: sellRequest._id,
  sellerId: sellRequest.sellerId,
  sellerSnapshot,
  propertyTitle: sellRequest.propertyTitle,
  propertyType: sellRequest.propertyType,
  propertyLocation: [sellRequest.address?.locality, sellRequest.address?.city].filter(Boolean).join(", "),
  propertyCity: sellRequest.address?.city,
  askingPrice: sellRequest.askingPrice,
  photos: sellRequest.photos,
  propertyDetails: { address: sellRequest.address, specifications: sellRequest.specifications, amenities: sellRequest.amenities },
  lastActivityAt: new Date()
});
const normalizePropertyType = (value) => {
  const normalized = String(value || "").trim().toLowerCase().replace(/&/g, "and").replace(/[\s-]+/g, "_");
  const aliases = {
    plot: "plot", plots: "plot", apartment: "apartment", flat: "apartment", flats: "apartment",
    residential: "residential", house: "residential", commercial: "commercial", villa: "villa",
    organic_home: "organic_home", organic: "organic_home", "3d_printing": "3d_printing", "3d_print": "3d_printing",
    fractional: "fractional", ceo_mansion: "ceo_mansion", ceo: "ceo_mansion", holiday_home: "holiday_home",
    holiday: "holiday_home", land: "land", farmhouse: "farmhouse", farm: "farmhouse", nri: "nri", interior: "interior"
  };
  return aliases[normalized] || normalized;
};
const requiredText = (value) => String(value || "").trim();
const positiveNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};
const mergeSection = (before, extra, key) => ({ ...(before?.[key]?.toObject?.() || before?.[key] || {}), ...(extra?.[key] || {}) });
const buildUpdatePatch = (data = {}) => {
  const $set = { lastActivityAt: new Date() };
  if (data.assignedTo !== undefined) $set.assignedTo = data.assignedTo || null;
  if (data.priority !== undefined) $set.priority = data.priority;
  if (data.builtgloryOffer !== undefined) $set.builtgloryOffer = data.builtgloryOffer;
  if (data.agreedPrice !== undefined) $set.agreedPrice = data.agreedPrice;
  if (data.finalPurchasePrice !== undefined) $set.finalPurchasePrice = data.finalPurchasePrice;
  if (data.rejectionReason !== undefined) $set.rejectionReason = requiredText(data.rejectionReason) || null;
  if (data.onHoldReason !== undefined) $set.onHoldReason = requiredText(data.onHoldReason) || null;
  if (data.propertyDetails !== undefined) $set.propertyDetails = data.propertyDetails;
  if (data.valuation !== undefined) {
    $set.valuation = data.valuation;
    const offer = positiveNumber(data.valuation?.amount || data.valuation?.builtgloryValuation || data.builtgloryOffer);
    if (offer) $set.builtgloryOffer = offer;
  }
  if (data.negotiation !== undefined) {
    $set.negotiation = data.negotiation;
    const agreed = positiveNumber(data.negotiation?.agreedPrice || data.agreedPrice);
    if (agreed) $set.agreedPrice = agreed;
  }
  if (data.token !== undefined) $set.token = data.token;
  if (data.documentation !== undefined) $set.documentation = data.documentation;
  if (data.payout !== undefined) $set.payout = data.payout;
  return { $set };
};

export const service = {
  ...baseService,
  async update(id, data, actor, req) {
    if (data?.stage) throw domainError("Use the stage endpoint to change acquisition stage.");
    const patch = buildUpdatePatch(data);
    if (data?.negotiation !== undefined) {
      const before = await repository.findById(id);
      const merged = mergeAdminNegotiation(before, data.negotiation || {});
      patch.$set.negotiation = merged.negotiation;
      if (merged.builtgloryOffer) patch.$set.builtgloryOffer = merged.builtgloryOffer;
    }
    return baseService.update(id, patch, actor, req);
  },
  async syncFromSellRequests(actor) {
    const sellRequests = await SellRequest.find({
      status: { $in: ACQUISITION_SELL_REQUEST_STATUSES },
      isDeleted: { $ne: true }
    }).select("_id");
    for (const sellRequest of sellRequests) {
      const active = await repository.findOne({
        sellRequestId: sellRequest._id,
        stage: { $nin: ["rejected", "acquired"] }
      });
      if (active) continue;
      try {
        await this.create({ sellRequestId: sellRequest._id }, actor);
      } catch {
        // Ignore individual backfill failures so listing still works.
      }
    }
  },
  async list(query, actor) {
    await this.syncFromSellRequests(actor);
    return baseService.list(query, actor);
  },
  async create(data, actor) {
    if (data.sellRequestId) {
      const sellRequest = await SellRequest.findById(data.sellRequestId);
      if (!sellRequest || sellRequest.isDeleted) throw domainError("Sell request not found.");
      if (!ACQUISITION_SELL_REQUEST_STATUSES.includes(sellRequest.status)) {
        throw domainError("Acquisition requires a submitted sell request.");
      }
      const active = await repository.findOne({ sellRequestId: sellRequest._id, stage: { $nin: ["rejected"] } });
      if (active) {
        await linkSellRequest(sellRequest._id, active._id, data.acceptSellRequest ? "accepted" : undefined);
        return active;
      }
      const sellerSnapshot = await sellerSnapshotFor(sellRequest);
      const { acceptSellRequest, ...createData } = data;
      let created;
      try {
        created = await baseService.create(buildAcquisitionFromSellRequest(sellRequest, createData, sellerSnapshot), actor);
      } catch (error) {
        if (error?.code !== 11000) throw error;
        const winner = await repository.findOne({ sellRequestId: sellRequest._id, stage: { $nin: ["rejected"] } });
        if (!winner) throw error;
        await linkSellRequest(sellRequest._id, winner._id, acceptSellRequest ? "accepted" : undefined);
        return winner;
      }
      // QA-BUG-002: only the admin "Accept for Acquisition" path flips sell-request status.
      // Auto-ensure on sell submit / list backfill must keep status as new/under_review for admin review.
      await linkSellRequest(sellRequest._id, created._id, acceptSellRequest ? "accepted" : undefined);
      return created;
    }
    return baseService.create({ ...data, createdFrom: data.createdFrom || "manual", lastActivityAt: new Date() }, actor);
  },
  async transition(id, to, actor, req, extra = {}) {
    const before = await repository.findById(id);
    const valuation = mergeSection(before, extra, "valuation");
    const negotiation = mergeSection(before, extra, "negotiation");
    const token = mergeSection(before, extra, "token");
    const documentation = mergeSection(before, extra, "documentation");
    const payout = mergeSection(before, extra, "payout");
    const builtgloryOffer = positiveNumber(extra.builtgloryOffer || valuation.amount || valuation.builtgloryValuation || before.builtgloryOffer);
    const agreedPrice = positiveNumber(extra.agreedPrice || negotiation.agreedPrice || before.agreedPrice);
    if (before.stage === "on_hold" && to !== "rejected") {
      const heldStage = [...(before.stageHistory || [])].reverse().find((entry) => entry?.to === "on_hold" && entry.from && entry.from !== "on_hold")?.from;
      if (!heldStage) throw domainError("This deal cannot be resumed because the stage it was held from is unknown.");
      if (to !== heldStage) throw domainError(`Resume can only return to ${heldStage}.`);
    }
    if (to === "negotiation" && !builtgloryOffer) {
      throw domainError("Valuation amount is required before negotiation.");
    }
    // QA-BUG-003: enforce seller KYC before money leaves / seller token stages.
    if (to === "token_to_seller" || to === "seller_payout") {
      await assertSellerKycVerified(before);
    }
    if (to === "token_to_seller" && !agreedPrice) {
      throw domainError("Agreed price is required before seller token.");
    }
    if (to === "documentation" && !(token.paid || extra.token?.paid)) {
      throw domainError("Seller token payment must be recorded before documentation.");
    }
    if (to === "seller_payout") {
      assertLegalVerification({ documentation: { ...(before.documentation || {}), ...documentation }, action: "seller payout" });
    }
    if (to === "acquired" && !(payout.completed || extra.payout?.completed)) {
      throw domainError("Completed payout is required before marking acquired.");
    }
    if (to === "rejected" && !requiredText(extra.rejectionReason || extra.reason)) throw domainError("Rejection reason is required.");
    if (to === "on_hold" && !requiredText(extra.onHoldReason || extra.reason || extra.notes)) throw domainError("Hold reason is required.");
    // Every offer carries an expiry so the seller countdown always renders.
    const offerDeadline = to === "negotiation" && !negotiation.deadline
      ? { ...negotiation, offeredAt: negotiation.offeredAt || new Date(), deadline: new Date(Date.now() + DEFAULT_OFFER_VALIDITY_DAYS * 24 * 60 * 60 * 1000) }
      : null;
    const patch = {
      ...extra,
      lastActivityAt: new Date(),
      ...(extra.valuation && { valuation }),
      ...(extra.negotiation && { negotiation }),
      ...(offerDeadline && { negotiation: offerDeadline }),
      ...(extra.token && { token }),
      ...(extra.documentation && { documentation }),
      ...(extra.payout && { payout }),
      ...(builtgloryOffer ? { builtgloryOffer } : {}),
      ...(agreedPrice ? { agreedPrice } : {}),
      ...(to === "rejected" ? { rejectionReason: requiredText(extra.rejectionReason || extra.reason) } : {}),
      ...(to === "on_hold" ? { onHoldReason: requiredText(extra.onHoldReason || extra.reason || extra.notes) } : {}),
      ...(to === "pending_review" && before.stage === "rejected" ? { rejectionReason: null } : {}),
      ...(before.stage === "on_hold" && to !== "on_hold" ? { onHoldReason: extra.onHoldReason === undefined ? null : extra.onHoldReason } : {})
    };
    delete patch.stage;
    delete patch.status;
    delete patch.decision;
    const doc = await baseService.transition(id, to, actor, req, patch);
    // QA-BUG-002: keep sell-request status aligned with acquisition lifecycle.
    if (before.sellRequestId && to === "acquired") {
      await SellRequest.updateOne({ _id: before.sellRequestId }, { $set: { status: "sold" } });
    } else if (before.sellRequestId && to === "rejected") {
      await SellRequest.updateOne({ _id: before.sellRequestId }, { $set: { status: "rejected" } });
    } else if (before.sellRequestId && to === "pending_review" && before.stage === "rejected") {
      await SellRequest.updateOne({ _id: before.sellRequestId, status: "rejected" }, { $set: { status: "under_review" } });
    }
    return doc;
  },
  async convertToProperty(id, data, actor, req) {
    const acquisition = await repository.findById(id);
    if (acquisition.stage !== "acquired") throw domainError("Only acquired assets can convert to property drafts.");
    const existing = acquisition.propertyId
      ? await Property.findOne({ _id: acquisition.propertyId, isDeleted: { $ne: true } })
      : await Property.findOne({ acquisitionId: acquisition._id, isDeleted: { $ne: true } });
    if (existing) {
      if (String(acquisition.propertyId || "") !== String(existing._id)) await repository.update(id, { propertyId: existing._id });
      return existing;
    }
    return withTransaction(async (session) => {
      const details = acquisition.propertyDetails?.toObject?.() || acquisition.propertyDetails || {};
      const address = data.address || mapSellAddressToProperty(details.address);
      const property = await Property.create([{
        referenceId: makeReferenceId("properties"),
        title: data.title || acquisition.propertyTitle,
        description: data.description || acquisition.propertyTitle,
        type: normalizePropertyType(data.type || acquisition.propertyType),
        price: data.price || acquisition.finalPurchasePrice || acquisition.agreedPrice || acquisition.askingPrice,
        address,
        specs: details.specifications || {},
        amenities: details.amenities || [],
        media: { photos: acquisition.photos || [] },
        source: "acquired",
        status: "draft",
        isVisibleOnApp: false,
        acquisitionId: acquisition._id,
        sellerId: acquisition.sellerId || undefined
      }], { session }).then((rows) => rows[0]);
      await repository.update(id, { propertyId: property._id }, { session });
      await writeAuditLog({ actor, action: "acquisitions.converted_to_property", resourceType: "acquisitions", resourceId: acquisition._id, before: acquisition.toObject(), after: { propertyId: property._id, referenceId: property.referenceId }, req }, { session });
      return property;
    });
  }
};