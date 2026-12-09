// QA: Sell→Acquisition and Buy→Sales pipeline alignment. Every branch (rejected / on_hold / lost / re_engagement),
// invalid transitions, permissions and the enquiry↔deal link are driven through HTTP and checked in MongoDB.
import { jest } from "@jest/globals";
import { setupIntegrationDb, seedAdmin } from "../helpers/integrationHarness.js";
import { env } from "../../config/env.js";
import { api, find, col, oid, expectStatus, otpLogin, completeKyc, sellPayload, listedProperty } from "./qaHelpers.js";

jest.setTimeout(120_000);
setupIntegrationDb();
beforeEach(() => { env.SMS_DELIVERY_MODE = "log"; });

const stage = (kind, id, token, body) => api("patch", `/admin/${kind === "acq" ? "acquisitions" : "sales/deals"}/${id}/stage`, token).send(body);

const newSellRequest = async () => {
  const seller = await otpLogin();
  const sell = expectStatus(await api("post", "/sell-requests", seller.token).send(sellPayload()), [200, 201], "sell-create");
  return { seller, sellId: sell.body.data._id };
};

const newEnquiry = async (propertyId) => {
  const buyer = await otpLogin();
  const enq = expectStatus(await api("post", "/buy-enquiries", buyer.token).send({ propertyId, preferredContact: "phone", interestType: "more_details" }), 201, "enquiry");
  return { buyer, enquiryId: enq.body.data._id };
};

describe("Sell → Acquisition pipeline", () => {
  test("submitted sell request is persisted and Accept for Acquisition links it", async () => {
    const { token } = await seedAdmin();
    const { seller, sellId } = await newSellRequest();
    const sellDoc = await find("sellrequests", sellId);
    expect(String(sellDoc.sellerId)).toBe(seller.userId);
    expect(sellDoc.propertyTitle).toBe("QA Lifecycle Plot");
    const acq = expectStatus(await api("post", `/admin/sell-requests/${sellId}/create-acquisition`, token).send({}), 201, "accept");
    const acqDoc = await find("acquisitions", acq.body.data._id);
    expect(acqDoc).toEqual(expect.objectContaining({ stage: "pending_review", isOpen: true, createdFrom: "sell_request" }));
    expect(String(acqDoc.sellRequestId)).toBe(sellId);
    const linked = await find("sellrequests", sellId);
    expect(String(linked.acquisitionId)).toBe(String(acqDoc._id));
    expect(linked.status).toBe("accepted");
  });

  test("parallel Accept for Acquisition and list backfill create exactly one open acquisition", async () => {
    const { token } = await seedAdmin();
    const { sellId } = await newSellRequest();
    const results = await Promise.all([
      ...[1, 2, 3].map(() => api("post", `/admin/sell-requests/${sellId}/create-acquisition`, token).send({})),
      ...[1, 2].map(() => api("get", "/admin/acquisitions?limit=5", token))
    ]);
    expect(results.map((r) => r.status)).not.toContain(500);
    expect(await col("acquisitions").countDocuments({ sellRequestId: oid(sellId) })).toBe(1);
    const ids = new Set(results.slice(0, 3).map((r) => r.body.data?._id));
    expect(ids.size).toBe(1);
  });

  test("rejected: reason required, sell request follows, reconsider reopens both", async () => {
    const { token } = await seedAdmin();
    const { sellId } = await newSellRequest();
    const acqId = (await api("post", `/admin/sell-requests/${sellId}/create-acquisition`, token).send({})).body.data._id;
    expect((await stage("acq", acqId, token, { stage: "rejected" })).status).toBe(422);
    expectStatus(await stage("acq", acqId, token, { stage: "rejected", rejectionReason: "Title not clear" }), 200, "reject");
    let acq = await find("acquisitions", acqId);
    expect(acq).toEqual(expect.objectContaining({ stage: "rejected", isOpen: false, rejectionReason: "Title not clear" }));
    expect((await find("sellrequests", sellId)).status).toBe("rejected");
    expect((await stage("acq", acqId, token, { stage: "site_inspection" })).status).toBe(409);
    expectStatus(await stage("acq", acqId, token, { stage: "pending_review", notes: "Docs received" }), 200, "reconsider");
    acq = await find("acquisitions", acqId);
    expect(acq).toEqual(expect.objectContaining({ stage: "pending_review", isOpen: true, rejectionReason: null }));
    expect((await find("sellrequests", sellId)).status).toBe("under_review");
  });

  test("on_hold: reason required, resume only to the held stage", async () => {
    const { token } = await seedAdmin();
    const { sellId } = await newSellRequest();
    const acqId = (await api("post", `/admin/sell-requests/${sellId}/create-acquisition`, token).send({})).body.data._id;
    expectStatus(await stage("acq", acqId, token, { stage: "site_inspection" }), 200, "inspect");
    expect((await stage("acq", acqId, token, { stage: "on_hold" })).status).toBe(422);
    expectStatus(await stage("acq", acqId, token, { stage: "on_hold", onHoldReason: "Seller travelling" }), 200, "hold");
    expect((await find("acquisitions", acqId))).toEqual(expect.objectContaining({ stage: "on_hold", onHoldReason: "Seller travelling" }));
    expect((await stage("acq", acqId, token, { stage: "valuation" })).status).toBe(422);
    expectStatus(await stage("acq", acqId, token, { stage: "site_inspection" }), 200, "resume");
    const acq = await find("acquisitions", acqId);
    expect(acq.stage).toBe("site_inspection");
    expect(acq.onHoldReason).toBeNull();
    expect(acq.stageHistory.map((h) => h.to)).toEqual(["site_inspection", "on_hold", "site_inspection"]);
  });

  test("gates and invalid transitions are rejected without changing the record", async () => {
    const { token } = await seedAdmin();
    const { seller, sellId } = await newSellRequest();
    const acqId = (await api("post", `/admin/sell-requests/${sellId}/create-acquisition`, token).send({})).body.data._id;
    // Workflow-map violations are 409; business-rule gates are 422.
    expect([409, 422]).toContain((await stage("acq", acqId, token, { stage: "acquired" })).status);
    expect((await stage("acq", acqId, token, { stage: "valuation" })).status).toBe(409);
    expectStatus(await stage("acq", acqId, token, { stage: "site_inspection" }), 200, "inspect");
    expectStatus(await stage("acq", acqId, token, { stage: "valuation" }), 200, "valuation");
    expect((await stage("acq", acqId, token, { stage: "negotiation" })).status).toBe(422); // no valuation amount
    expectStatus(await stage("acq", acqId, token, { stage: "negotiation", valuation: { amount: 2300000 } }), 200, "negotiation");
    expect((await stage("acq", acqId, token, { stage: "token_to_seller", negotiation: { agreedPrice: 2350000 } })).status).toBe(422); // seller KYC
    await completeKyc(seller, token);
    expectStatus(await stage("acq", acqId, token, { stage: "token_to_seller", negotiation: { agreedPrice: 2350000 } }), 200, "token");
    expect((await stage("acq", acqId, token, { stage: "documentation" })).status).toBe(422); // token not paid
    expect((await find("acquisitions", acqId)).stage).toBe("token_to_seller");
    expectStatus(await stage("acq", acqId, token, { stage: "token_to_seller" }), [200, 422], "repeat-same-stage");
    expect((await find("acquisitions", acqId)).stage).toBe("token_to_seller");
  });

  test("permissions: read-only admin and customers cannot move acquisitions", async () => {
    const { token } = await seedAdmin();
    const { token: readOnly } = await seedAdmin({ role: "custom", permissions: ["acquisitions.read", "enquiries.read"] });
    const { seller, sellId } = await newSellRequest();
    const acqId = (await api("post", `/admin/sell-requests/${sellId}/create-acquisition`, token).send({})).body.data._id;
    expect((await stage("acq", acqId, readOnly, { stage: "site_inspection" })).status).toBe(403);
    expect((await api("post", `/admin/sell-requests/${sellId}/create-acquisition`, readOnly).send({})).status).toBe(403);
    expect([401, 403]).toContain((await stage("acq", acqId, seller.token, { stage: "site_inspection" })).status);
    expect((await stage("acq", acqId, null, { stage: "site_inspection" })).status).toBe(401);
    expect((await find("acquisitions", acqId)).stage).toBe("pending_review");
  });
});

describe("Buy → Sales pipeline", () => {
  test("convert-to-deal links enquiry.dealId ↔ deal.sourceEnquiryId and is idempotent", async () => {
    const { token } = await seedAdmin();
    const { propertyId } = await listedProperty(token);
    const { buyer, enquiryId } = await newEnquiry(propertyId);
    expect(String((await find("buyenquiries", enquiryId)).buyerId)).toBe(buyer.userId);
    const first = expectStatus(await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({ priority: "high", financials: { offeredPrice: 2900000 } }), 201, "convert");
    const dealId = first.body.data._id;
    const deal = await find("salesdeals", dealId);
    expect(deal).toEqual(expect.objectContaining({ stage: "active_leads", priority: "high", isOpen: true }));
    expect(deal.financials.offeredPrice).toBe(2900000);
    expect(String(deal.sourceEnquiryId)).toBe(enquiryId);
    expect(String((await find("buyenquiries", enquiryId)).dealId)).toBe(dealId);
    const again = expectStatus(await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({}), 200, "convert-again");
    expect(again.body.data._id).toBe(dealId);
    expect(await col("salesdeals").countDocuments({ sourceEnquiryId: oid(enquiryId) })).toBe(1);
    const enriched = expectStatus(await api("get", `/admin/buy-enquiries/${enquiryId}`, token), 200, "enquiry-detail");
    expect(String(enriched.body.data.deal?._id)).toBe(dealId);
  });

  test("convert-to-deal ignores client-supplied stage, buyer and deletion fields", async () => {
    const { token } = await seedAdmin();
    const { propertyId } = await listedProperty(token);
    const { buyer, enquiryId } = await newEnquiry(propertyId);
    const res = expectStatus(await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({ stage: "closed", isDeleted: true, buyerId: String(oid("0".repeat(24))), closedAt: new Date().toISOString() }), 201, "convert");
    const deal = await find("salesdeals", res.body.data._id);
    expect(deal.stage).toBe("active_leads");
    expect(deal.isDeleted).toBe(false);
    expect(deal.closedAt).toBeUndefined();
    expect(String(deal.buyerId)).toBe(buyer.userId);
  });

  test("legacy POST /admin/sales/deals keeps enquiry.dealId in sync and blocks duplicates", async () => {
    const { token } = await seedAdmin();
    const { propertyId } = await listedProperty(token);
    const { buyer, enquiryId } = await newEnquiry(propertyId);
    const created = expectStatus(await api("post", "/admin/sales/deals", token).send({ buyerId: buyer.userId, propertyId, sourceEnquiryId: enquiryId, stage: "active_leads" }), 201, "legacy-create");
    const dealId = created.body.data._id;
    expect(String((await find("buyenquiries", enquiryId)).dealId)).toBe(dealId);
    expect((await api("post", "/admin/sales/deals", token).send({ buyerId: buyer.userId, propertyId, sourceEnquiryId: enquiryId })).status).toBe(422);
    const converted = expectStatus(await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({}), 200, "convert-existing");
    expect(converted.body.data._id).toBe(dealId);
    expect(await col("salesdeals").countDocuments({ sourceEnquiryId: oid(enquiryId) })).toBe(1);
  });

  test("lost → re_engagement → active_leads, and a lost deal allows a fresh conversion", async () => {
    const { token } = await seedAdmin();
    const { propertyId } = await listedProperty(token);
    const { enquiryId } = await newEnquiry(propertyId);
    const dealId = (await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({})).body.data._id;
    expectStatus(await stage("sales", dealId, token, { stage: "site_visits" }), 200, "site_visits");
    expect((await stage("sales", dealId, token, { stage: "lost" })).status).toBe(422);
    expectStatus(await api("patch", `/admin/sales/deals/${dealId}/lost`, token).send({ lostReason: "Budget mismatch" }), 200, "lost");
    let deal = await find("salesdeals", dealId);
    expect(deal).toEqual(expect.objectContaining({ stage: "lost", isOpen: false, lostReason: "Budget mismatch" }));
    expect((await stage("sales", dealId, token, { stage: "negotiation" })).status).toBe(409);
    expectStatus(await stage("sales", dealId, token, { stage: "re_engagement", reengagement: { plan: { reason: "Price drop", approach: "Call" } } }), 200, "re_engagement");
    expectStatus(await stage("sales", dealId, token, { stage: "active_leads" }), 200, "reactivated");
    deal = await find("salesdeals", dealId);
    expect(deal).toEqual(expect.objectContaining({ stage: "active_leads", isOpen: true }));
    expect(deal.stageHistory.map((h) => h.to)).toEqual(["site_visits", "lost", "re_engagement", "active_leads"]);
    expect((await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({})).body.data._id).toBe(dealId);
  });

  test("stage_payment branch: token gate, interior design and documentation", async () => {
    const { token } = await seedAdmin();
    const { propertyId } = await listedProperty(token);
    const { enquiryId } = await newEnquiry(propertyId);
    const dealId = (await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({})).body.data._id;
    expect((await stage("sales", dealId, token, { stage: "negotiation" })).status).toBe(409); // skip site_visits
    expectStatus(await stage("sales", dealId, token, { stage: "site_visits" }), 200, "site_visits");
    expectStatus(await stage("sales", dealId, token, { stage: "negotiation" }), 200, "negotiation");
    expect((await stage("sales", dealId, token, { stage: "token_payment" })).status).toBe(422); // no agreed price
    expectStatus(await api("patch", `/admin/sales/deals/${dealId}/offer`, token).send({ agreedPrice: 2850000 }), 200, "offer");
    expectStatus(await stage("sales", dealId, token, { stage: "token_payment" }), 200, "token_payment");
    expect((await stage("sales", dealId, token, { stage: "stage_payment" })).status).toBe(422); // token not recorded
    // Exact dashboard body (TokenPaymentStage): the client-only proofLogId must not break the update.
    expectStatus(await api("patch", `/admin/sales/deals/${dealId}/token-payment`, token).send({
      tokenAmount: 100000,
      tokenPaid: true,
      tokenPayment: { amount: 100000, method: "upi", paymentDate: "2026-12-09", reference: "QA-UTR-TOKEN", proofUrl: null, notes: "", proofLogId: null }
    }), 200, "token-recorded");
    expect((await find("salesdeals", dealId)).financials.tokenPayment).toEqual(expect.objectContaining({ amount: 100000, method: "upi", reference: "QA-UTR-TOKEN" }));
    expectStatus(await stage("sales", dealId, token, { stage: "stage_payment" }), 200, "stage_payment");
    // Exact dashboard body (StagePaymentStage): paid milestones carry paidAmount, which must count toward totalPaid.
    expectStatus(await api("patch", `/admin/sales/deals/${dealId}/payment-plan`, token).send({
      paymentType: "stage",
      totalPaid: 100000 + 900000,
      stagePayment: {
        milestones: [
          { id: "ms-1", index: 1, name: "Foundation", plannedAmount: 900000, paidAmount: 900000, status: "paid", proofStatus: "submitted" },
          { id: "ms-2", index: 2, name: "Roof", plannedAmount: 925000, paidAmount: null, status: "in_progress", proofStatus: "none" },
          { id: "ms-3", index: 3, name: "Handover", plannedAmount: 925000, paidAmount: null, status: "pending", proofStatus: "none" }
        ],
        planSentAt: null,
        planBuyerStatus: "none"
      }
    }), 200, "stage-milestone");
    expect((await find("salesdeals", dealId)).financials.totalPaid).toBe(1_000_000);
    expectStatus(await stage("sales", dealId, token, { stage: "interior_design" }), 200, "interior_design");
    expectStatus(await stage("sales", dealId, token, { stage: "documentation" }), 200, "documentation");
    expect((await stage("sales", dealId, token, { stage: "closed" })).status).toBe(422); // payment / KYC incomplete
    const deal = await find("salesdeals", dealId);
    expect(deal.stage).toBe("documentation");
    expect(deal.financials.tokenPaid).toBe(true);
    expect(deal.stageHistory.map((h) => h.to)).toEqual(["site_visits", "negotiation", "token_payment", "stage_payment", "interior_design", "documentation"]);
    expect((await find("properties", propertyId)).status).toBe("reserved");
  });

  test("permissions: read-only admin and customers cannot convert or move deals", async () => {
    const { token } = await seedAdmin();
    const { token: readOnly } = await seedAdmin({ role: "custom", permissions: ["sales.read", "enquiries.read"] });
    const { propertyId } = await listedProperty(token);
    const { buyer, enquiryId } = await newEnquiry(propertyId);
    expect((await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, readOnly).send({})).status).toBe(403);
    expect([401, 403]).toContain((await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, buyer.token).send({})).status);
    expect(await col("salesdeals").countDocuments({ sourceEnquiryId: oid(enquiryId) })).toBe(0);
    const dealId = (await api("post", `/admin/buy-enquiries/${enquiryId}/convert-to-deal`, token).send({})).body.data._id;
    expect((await stage("sales", dealId, readOnly, { stage: "site_visits" })).status).toBe(403);
    expect((await find("salesdeals", dealId)).stage).toBe("active_leads");
  });
});
