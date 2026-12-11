import request from "supertest";
import { app, bearer, models, seedAcquisition, seedAdmin, seedCustomer, seedProperty, seedSalesDeal, seedSellRequest, setupIntegrationDb } from "./helpers/integrationHarness.js";
import { CommunicationLog } from "../modules/communicationLogs/communicationLogs.model.js";
import { CustomerRequest } from "../modules/customerRequests/customerRequests.model.js";
import { service as dealService } from "../modules/salesDeals/salesDeals.service.js";
import { makeReferenceId } from "../utils/id.js";

setupIntegrationDb();

const api = (method, path, token) => {
  const req = request(app)[method](`/api/v1${path}`);
  return token ? req.set("Authorization", bearer(token)) : req;
};

const negotiationDeal = async () => {
  const buyer = await seedCustomer();
  const admin = await seedAdmin({ permissions: ["sales.read", "sales.write"] });
  const property = await seedProperty();
  const deal = await seedSalesDeal(buyer.user._id, property._id, { stage: "negotiation", financials: { tokenPaid: false, totalPaid: 0 } });
  return { buyer, admin, property, dealId: String(deal._id) };
};

const uploadedDoc = (ownerType, ownerId, uploadedBy, overrides = {}) => models.Document.create({
  referenceId: makeReferenceId("documents"),
  ownerType,
  ownerId,
  purpose: "deal_document",
  fileName: "proof.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1024,
  storageKey: `qa/${Date.now()}-${Math.random()}`,
  uploadedBy,
  uploadedByType: "customer",
  status: "uploaded",
  ...overrides
});

describe("buyer offers are records the buyer answers; stages stay admin-controlled", () => {
  test("admin offer → buyer accept → admin opens token payment → token accepted", async () => {
    const { buyer, admin, dealId } = await negotiationDeal();

    const first = await api("patch", `/admin/sales/deals/${dealId}/offer`, admin.token).send({ offeredPrice: 9500000, offerId: "offer-1", message: "Opening offer" });
    expect(first.status).toBe(200);
    const retry = await api("patch", `/admin/sales/deals/${dealId}/offer`, admin.token).send({ offeredPrice: 9500000, offerId: "offer-1" });
    expect(retry.status).toBe(200);
    expect((await models.SalesDeal.findById(dealId)).negotiation.offers).toHaveLength(1);

    expect((await api("patch", `/admin/sales/deals/${dealId}/offer`, admin.token).send({ offeredPrice: 9200000, offerId: "offer-2" })).status).toBe(200);
    const view = await api("get", `/me/deals/${dealId}`, buyer.token);
    expect(view.status).toBe(200);
    expect(view.body.data.offers.map((offer) => [offer.offerId, offer.status])).toEqual([["offer-1", "superseded"], ["offer-2", "pending"]]);
    expect(view.body.data.offers[0].createdBy).toBeUndefined();
    expect(view.body.data.tokenPayment).toBeNull();

    expect((await api("post", "/payments/token", buyer.token).send({ dealId, amount: 250000, method: "bank" })).status).toBe(422);
    expect((await api("post", `/me/deals/${dealId}/offer-decision`, buyer.token).send({ offerId: "offer-1", decision: "accepted" })).status).toBe(409);

    const [a, b] = await Promise.all([
      api("post", `/me/deals/${dealId}/offer-decision`, buyer.token).send({ offerId: "offer-2", decision: "accepted" }),
      api("post", `/me/deals/${dealId}/offer-decision`, buyer.token).send({ offerId: "offer-2", decision: "accepted" })
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const accepted = await models.SalesDeal.findById(dealId);
    expect(accepted.stage).toBe("negotiation");
    expect(accepted.financials.agreedPrice).toBe(9200000);
    expect(await CommunicationLog.countDocuments({ entityType: "sales_deal", entityId: accepted._id, summary: "Negotiation accepted: offer-2", actorType: "customer" })).toBe(1);

    expect((await api("patch", `/admin/sales/deals/${dealId}/stage`, admin.token).send({ stage: "token_payment" })).status).toBe(200);
    const pay = await api("post", "/payments/token", buyer.token).send({ dealId, amount: 250000, method: "bank", transactionReference: "UTR-QA-1" });
    expect(pay.status).toBe(201);
    const pending = await api("get", `/me/deals/${dealId}`, buyer.token);
    expect(pending.body.data.tokenPayment).toEqual(expect.objectContaining({ referenceId: pay.body.data.referenceId, status: "pending" }));

    expect((await api("patch", `/admin/payments/${pay.body.data._id}/verify`, admin.token).send({ decision: "paid", notes: "UTR matched" })).status).toBe(200);
    const paid = await api("get", `/me/deals/${dealId}`, buyer.token);
    expect(paid.body.data.tokenPayment.status).toBe("paid");
    expect(paid.body.data.financials.tokenPaid).toBe(true);
    expect((await api("post", "/payments/token", buyer.token).send({ dealId, amount: 250000, method: "bank" })).status).toBeLessThan(300);
    expect(await models.Payment.countDocuments({ dealId, type: "token" })).toBe(1);
  });

  test("a token payment submitted before Token Payment cannot be verified, only rejected, and leaves the deal alone", async () => {
    const { buyer, admin, property, dealId } = await negotiationDeal();
    // Shape of a payment the old API accepted while the deal was still negotiating.
    const stray = await models.Payment.create({
      referenceId: makeReferenceId("payments"),
      userId: buyer.user._id,
      dealId,
      propertyId: property._id,
      type: "token",
      amount: 250000,
      currency: "INR",
      method: "bank",
      gateway: "escrow",
      status: "pending"
    });
    const listed = await api("get", `/admin/payments?dealId=${dealId}&type=token`, admin.token);
    expect(listed.status).toBe(200);
    expect(listed.body.data.map((row) => [row.referenceId, row.status])).toEqual([[stray.referenceId, "pending"]]);

    const verify = await api("patch", `/admin/payments/${stray._id}/verify`, admin.token).send({ decision: "paid", notes: "UTR matched" });
    expect(verify.status).toBe(422);
    expect(verify.body.message || JSON.stringify(verify.body)).toMatch(/Move the deal to Token Payment/);
    expect((await models.Payment.findById(stray._id)).status).toBe("pending");
    const untouched = await models.SalesDeal.findById(dealId);
    expect(untouched.stage).toBe("negotiation");
    expect(untouched.financials.tokenPaid).toBe(false);
    expect(untouched.financials.totalPaid).toBe(0);
    expect((await models.Property.findById(property._id)).status).toBe("available");

    expect((await api("patch", `/admin/payments/${stray._id}/verify`, admin.token).send({ decision: "rejected" })).status).toBe(422);
    const rejected = await api("patch", `/admin/payments/${stray._id}/verify`, admin.token).send({ decision: "rejected", notes: "Paid before the deal was agreed" });
    expect(rejected.status).toBe(200);
    const view = await api("get", `/me/deals/${dealId}`, buyer.token);
    expect(view.body.data.tokenPayment).toEqual(expect.objectContaining({ referenceId: stray.referenceId, status: "rejected", rejectionReason: "Paid before the deal was agreed" }));
    expect(view.body.data.stage).toBe("negotiation");
    expect(view.body.data.financials.tokenPaid).toBe(false);
    expect((await models.Payment.findById(stray._id)).amount).toBe(250000);
  });

  test("seller payout and registration confirmations wait for Builtglory to confirm the deal", async () => {
    const seller = await seedCustomer({ role: "seller" });
    const sellRequest = await seedSellRequest(seller.user._id, { status: "negotiating" });
    const acquisition = await seedAcquisition(sellRequest._id, seller.user._id, { stage: "negotiation", builtgloryOffer: 850000, negotiation: { builtgloryOffer: 850000 } });
    const payoutPath = `/me/sell-requests/${sellRequest._id}/payout-schedule/confirm`;
    const registrationPath = `/me/sell-requests/${sellRequest._id}/registration/confirm`;

    const early = await api("post", payoutPath, seller.token).send({});
    expect(early.status).toBe(422);
    expect(early.body.error.message).toBe("Builtglory has not confirmed this deal yet.");
    expect((await api("post", registrationPath, seller.token).send({ documentsReady: ["Sale deed"] })).status).toBe(422);
    expect((await models.Acquisition.findById(acquisition._id)).payout?.sellerConfirmedAt ?? null).toBeNull();

    await models.Acquisition.updateOne({ _id: acquisition._id }, { $set: { stage: "seller_payout" } });
    expect((await api("post", payoutPath, seller.token).send({})).status).toBe(200);
    expect((await api("post", registrationPath, seller.token).send({ documentsReady: ["Sale deed"] })).status).toBe(200);
    const confirmed = await models.Acquisition.findById(acquisition._id);
    expect(confirmed.payout.sellerConfirmedAt).toBeInstanceOf(Date);
    expect(confirmed.documentation.documentsReady).toEqual(["Sale deed"]);
  });

  test("buyer rejection is logged, needs no stage change, and other buyers cannot answer", async () => {
    const { buyer, admin, dealId } = await negotiationDeal();
    const other = await seedCustomer();
    expect((await api("patch", `/admin/sales/deals/${dealId}/offer`, admin.token).send({ offeredPrice: 8000000, offerId: "offer-low" })).status).toBe(200);

    expect([404, 422]).toContain((await api("post", `/me/deals/${dealId}/offer-decision`, other.token).send({ offerId: "offer-low", decision: "accepted" })).status);
    expect((await api("post", `/me/deals/${dealId}/offer-decision`, buyer.token).send({ offerId: "offer-low", decision: "maybe" })).status).toBe(400);

    const rejected = await api("post", `/me/deals/${dealId}/offer-decision`, buyer.token).send({ offerId: "offer-low", decision: "rejected", notes: "Too low for this locality" });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.offers[0]).toEqual(expect.objectContaining({ status: "rejected", responseNotes: "Too low for this locality" }));
    const deal = await models.SalesDeal.findById(dealId);
    expect(deal.stage).toBe("negotiation");
    expect(deal.financials.agreedPrice ?? null).toBeNull();
    expect(await CommunicationLog.countDocuments({ entityId: deal._id, summary: "Negotiation rejected: offer-low" })).toBe(1);

    await models.SalesDeal.updateOne({ _id: dealId }, { $set: { stage: "site_visits" } });
    expect((await api("patch", `/admin/sales/deals/${dealId}/offer`, admin.token).send({ offeredPrice: 8100000, offerId: "offer-early" })).status).toBe(422);
  });

  test("deal stage moves keep the linked enquiry status in step, forward only", async () => {
    const buyer = await seedCustomer();
    const property = await seedProperty();
    const enquiry = await models.BuyEnquiry.create({
      referenceId: makeReferenceId("buyEnquiries"),
      buyerId: buyer.user._id,
      propertyId: property._id,
      status: "new",
      preferredContact: "phone",
      interestType: "schedule_visit"
    });
    const deal = await seedSalesDeal(buyer.user._id, property._id, { stage: "active_leads", sourceEnquiryId: enquiry._id });
    const actor = { type: "admin", id: buyer.user._id, role: "super_admin" };
    await dealService.transition(deal._id, "site_visits", actor, {}, {});
    expect((await models.BuyEnquiry.findById(enquiry._id)).status).toBe("visit_scheduled");
    await dealService.transition(deal._id, "negotiation", actor, {}, {});
    expect((await models.BuyEnquiry.findById(enquiry._id)).status).toBe("negotiating");
  });
});

describe("customer requests: admin asks, customer submits, admin verifies", () => {
  test("required fields, document ownership, rejection with resubmission history, and verification", async () => {
    const { buyer, admin, dealId } = await negotiationDeal();
    const other = await seedCustomer();

    const missingItems = await api("post", "/admin/customer-requests", admin.token).send({ entityType: "sales_deal", entityId: dealId, title: "Need details", items: [] });
    expect(missingItems.status).toBe(400);

    const created = await api("post", "/admin/customer-requests", admin.token).send({
      entityType: "sales_deal",
      entityId: dealId,
      title: "Loan details",
      message: "We need these to plan the payment schedule.",
      items: [
        { label: "Bank name", kind: "text" },
        { label: "Sanctioned amount", kind: "number" },
        { label: "Sanction letter", kind: "document" },
        { label: "Co-applicant name", kind: "text", required: false }
      ]
    });
    expect(created.status).toBe(201);
    const requestId = created.body.data._id;
    expect(created.body.data.items.map((item) => item.key)).toEqual(["bank_name", "sanctioned_amount", "sanction_letter", "co_applicant_name"]);
    expect(String(created.body.data.customerId)).toBe(String(buyer.user._id));

    const mine = await api("get", `/me/customer-requests?entityType=sales_deal&entityId=${dealId}`, buyer.token);
    expect(mine.status).toBe(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].createdBy).toBeUndefined();
    expect((await api("get", "/me/customer-requests", other.token)).body.data).toHaveLength(0);
    expect((await api("post", `/me/customer-requests/${requestId}/submit`, other.token).send({ items: [{ key: "bank_name", value: "HDFC" }] })).status).toBe(404);

    const missing = await api("post", `/me/customer-requests/${requestId}/submit`, buyer.token).send({ items: [{ key: "bank_name", value: "HDFC" }] });
    expect(missing.status).toBe(422);
    expect(missing.body.error.message).toContain("Sanctioned amount");

    const badNumber = await api("post", `/me/customer-requests/${requestId}/submit`, buyer.token).send({ items: [{ key: "bank_name", value: "HDFC" }, { key: "sanctioned_amount", value: "lots" }] });
    expect(badNumber.status).toBe(422);

    const foreignDoc = await uploadedDoc("sales_deal", dealId, other.user._id);
    const foreign = await api("post", `/me/customer-requests/${requestId}/submit`, buyer.token).send({ items: [
      { key: "bank_name", value: "HDFC" }, { key: "sanctioned_amount", value: "6000000" }, { key: "sanction_letter", documentIds: [String(foreignDoc._id)] }
    ] });
    expect(foreign.status).toBe(422);

    const letter = await uploadedDoc("sales_deal", dealId, buyer.user._id);
    const submitted = await api("post", `/me/customer-requests/${requestId}/submit`, buyer.token).send({ items: [
      { key: "bank_name", value: "HDFC" }, { key: "sanctioned_amount", value: "6000000" }, { key: "sanction_letter", documentIds: [String(letter._id)] }
    ] });
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe("submitted");
    expect((await api("post", `/me/customer-requests/${requestId}/submit`, buyer.token).send({ items: [{ key: "bank_name", value: "ICICI" }] })).status).toBe(422);

    expect((await api("patch", `/admin/customer-requests/${requestId}/review`, admin.token).send({ items: [{ key: "sanction_letter", decision: "rejected" }] })).status).toBe(422);
    const reviewed = await api("patch", `/admin/customer-requests/${requestId}/review`, admin.token).send({ items: [
      { key: "bank_name", decision: "verified" }, { key: "sanctioned_amount", decision: "verified" }, { key: "sanction_letter", decision: "rejected", note: "Letter is unsigned" }
    ] });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.data.status).toBe("rejected");

    const view = (await api("get", "/me/customer-requests", buyer.token)).body.data[0];
    expect(view.items.find((item) => item.key === "sanction_letter")).toEqual(expect.objectContaining({ status: "rejected", reviewNote: "Letter is unsigned" }));

    const signed = await uploadedDoc("sales_deal", dealId, buyer.user._id);
    const resubmitted = await api("post", `/me/customer-requests/${requestId}/submit`, buyer.token).send({ items: [{ key: "sanction_letter", documentIds: [String(signed._id)] }] });
    expect(resubmitted.status).toBe(200);
    expect(resubmitted.body.data.status).toBe("submitted");

    const verified = await api("patch", `/admin/customer-requests/${requestId}/review`, admin.token).send({ items: [{ key: "sanction_letter", decision: "verified" }] });
    expect(verified.body.data.status).toBe("verified");
    const stored = await CustomerRequest.findById(requestId).lean();
    const letterItem = stored.items.find((item) => item.key === "sanction_letter");
    expect(letterItem.submissions.map((entry) => entry.reviewStatus)).toEqual(["rejected", "verified"]);
    expect(stored.history.map((entry) => entry.action)).toEqual(expect.arrayContaining(["created", "submitted", "rejected", "verified"]));
    expect((await api("patch", `/admin/customer-requests/${requestId}/cancel`, admin.token).send({})).status).toBe(422);
  });

  test("seller requests attach to the sell request and accept only photos or videos for media items", async () => {
    const seller = await seedCustomer({ role: "seller" });
    const admin = await seedAdmin({ permissions: ["acquisitions.read", "acquisitions.write"] });
    const sellRequest = await seedSellRequest(seller.user._id, { status: "accepted" });
    const created = await api("post", "/admin/customer-requests", admin.token).send({
      entityType: "sell_request", entityId: String(sellRequest._id), title: "More photos", items: [{ label: "Kitchen photos", kind: "media" }]
    });
    expect(created.status).toBe(201);
    expect(created.body.data.items[0].documentPurpose).toBe("property_media");
    const requestId = created.body.data._id;
    const pdf = await uploadedDoc("sell_request", sellRequest._id, seller.user._id);
    expect((await api("post", `/me/customer-requests/${requestId}/submit`, seller.token).send({ items: [{ key: "kitchen_photos", documentIds: [String(pdf._id)] }] })).status).toBe(422);
    const photo = await uploadedDoc("sell_request", sellRequest._id, seller.user._id, { purpose: "property_media", mimeType: "image/jpeg", fileName: "kitchen.jpg" });
    const video = await uploadedDoc("sell_request", sellRequest._id, seller.user._id, { purpose: "property_media", mimeType: "video/mp4", fileName: "walkthrough.mp4" });
    const ok = await api("post", `/me/customer-requests/${requestId}/submit`, seller.token).send({ items: [{ key: "kitchen_photos", documentIds: [String(photo._id), String(video._id)] }] });
    expect(ok.status).toBe(200);
    expect(ok.body.data.items[0].documentIds).toHaveLength(2);
    const cancelled = await api("patch", `/admin/customer-requests/${requestId}/cancel`, admin.token).send({ reason: "Inspection covered it" });
    expect(cancelled.body.data.status).toBe("cancelled");
    expect((await api("get", "/me/customer-requests", seller.token)).body.data).toHaveLength(0);
  });
});
