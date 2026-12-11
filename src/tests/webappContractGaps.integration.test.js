import request from "supertest";
import { app, bearer, models, seedAcquisition, seedAdmin, seedBuyEnquiry, seedCustomer, seedProperty, seedSalesDeal, seedSellRequest, setupIntegrationDb } from "./helpers/integrationHarness.js";
import { normalizeRegistrationAppointment, offerDeadlineFor } from "../utils/dealSchedule.js";

setupIntegrationDb();

const as = (token) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set("Authorization", bearer(token)),
  post: (url, body) => request(app).post(`/api/v1${url}`).set("Authorization", bearer(token)).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set("Authorization", bearer(token)).send(body)
});

describe("deal schedule helpers", () => {
  test("registration appointment is always {date,time,office,address}", () => {
    expect(normalizeRegistrationAppointment("SRO Jayanagar")).toEqual({ date: null, time: null, office: "SRO Jayanagar", address: null });
    expect(normalizeRegistrationAppointment({ appointmentDate: "2026-12-20T00:00:00.000Z", appointmentTime: "11:00 AM", venue: "SRO", officeAddress: "4th Block" }))
      .toEqual({ date: "2026-12-20", time: "11:00 AM", office: "SRO", address: "4th Block" });
    expect(normalizeRegistrationAppointment({ appointment: { date: "2026-12-21", time: "10:00 AM" }, office: "SRO" }))
      .toEqual({ date: "2026-12-21", time: "10:00 AM", office: "SRO", address: null });
    expect(normalizeRegistrationAppointment({})).toBeNull();
    expect(normalizeRegistrationAppointment(null)).toBeNull();
  });

  test("offer deadline falls back to offer time + 7 days", () => {
    const deadline = new Date("2026-12-10T00:00:00.000Z");
    expect(offerDeadlineFor({ negotiation: { deadline } }).toISOString()).toBe(deadline.toISOString());
    expect(offerDeadlineFor({ negotiation: { offeredAt: "2026-12-01T00:00:00.000Z" } }).toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(offerDeadlineFor({ negotiation: {} })).toBeNull();
  });
});

describe("public organic content", () => {
  test("GET /organic/page and /organic/bytes are public and read-only", async () => {
    const page = await request(app).get("/api/v1/organic/page");
    expect(page.status).toBe(200);
    expect(page.body.data).toEqual(expect.objectContaining({ content: expect.any(Object) }));

    const bytes = await request(app).get("/api/v1/organic/bytes");
    expect(bytes.status).toBe(200);
    expect(bytes.body.data).toHaveLength(5);
    expect(bytes.body.data.every((panel) => panel.updatedBy === undefined)).toBe(true);
  });
});

describe("property offer + verification", () => {
  test("admin sets offer/verification; public view exposes isVerified and live offer only", async () => {
    const { admin, token: adminToken } = await seedAdmin();
    await models.Admin.updateOne({ _id: admin._id }, { $set: { phone: "+91 9000000002", publicProfile: { rating: 4.8, ratingCount: 3 } } });
    const property = await seedProperty({ status: "available", isPublished: true, assignedTo: admin._id });
    const expiresAt = new Date(Date.now() + 3 * 86400000).toISOString();
    const updated = await as(adminToken).patch(`/admin/properties/${property._id}`, {
      offer: { label: "Festive price", price: 950000, expiresAt },
      verification: { isVerified: true, title: { status: "passed" } }
    });
    expect(updated.status).toBe(200);

    const stored = await models.Property.findById(property._id).lean();
    expect(stored.offer).toEqual(expect.objectContaining({ label: "Festive price", price: 950000 }));
    expect(stored.verification.isVerified).toBe(true);
    expect(stored.verification.verifiedAt).toBeTruthy();
    expect(stored.verification.title.status).toBe("passed");

    const pub = await request(app).get(`/api/v1/properties/${property._id}`);
    expect(pub.status).toBe(200);
    expect(pub.body.data.isVerified).toBe(true);
    expect(pub.body.data.offer).toEqual(expect.objectContaining({ label: "Festive price", price: 950000 }));
    expect(pub.body.data.verification?.verifiedBy).toBeUndefined();
    expect(pub.body.data.assignedTo).toBeUndefined();
    expect(pub.body.data.assignedAdvisor).toEqual(expect.objectContaining({ name: "Admin", phone: "+91 9000000002", rating: 4.8 }));

    await models.Property.updateOne({ _id: property._id }, { $set: { "offer.expiresAt": new Date(Date.now() - 1000) } });
    const expired = await request(app).get(`/api/v1/properties/${property._id}`);
    expect(expired.body.data.offer).toBeNull();
  });
});

describe("buyer enquiry NRI + snapshot", () => {
  test("PATCH /me/buy-enquiries/:id/nri merges the plan and owner-only", async () => {
    const { user, token } = await seedCustomer({ userType: "nri" });
    const { token: otherToken } = await seedCustomer();
    const property = await seedProperty();
    const enquiry = await seedBuyEnquiry(user._id, property._id);

    const saved = await as(token).patch(`/me/buy-enquiries/${enquiry._id}/nri`, { plan: "maintain", country: "UAE", services: ["rent_collection"] });
    expect(saved.status).toBe(200);
    expect(saved.body.data.nri).toEqual(expect.objectContaining({ plan: "maintain", country: "UAE", services: ["rent_collection"] }));
    expect(saved.body.data.propertySnapshot.coverPhoto).toBe("s3://bucket/photo.jpg");

    const merged = await as(token).patch(`/me/buy-enquiries/${enquiry._id}/nri`, { plan: "self" });
    expect(merged.status).toBe(200);
    expect(merged.body.data.nri).toEqual(expect.objectContaining({ plan: "self", country: "UAE" }));

    expect((await as(token).patch(`/me/buy-enquiries/${enquiry._id}/nri`, { plan: "bogus" })).status).toBe(400);
    expect([403, 404]).toContain((await as(otherToken).patch(`/me/buy-enquiries/${enquiry._id}/nri`, { plan: "self" })).status);
  });
});

describe("support ticket resolve without a message", () => {
  test("customer can mark resolved with only { resolve: true }", async () => {
    const { user, token } = await seedCustomer();
    const ticket = await as(token).post("/support/tickets", { category: "general", subject: "Help", message: "Need help with my account" });
    expect(ticket.status).toBe(201);
    const id = ticket.body.data._id || ticket.body.data.id;

    expect((await as(token).post(`/me/support/tickets/${id}/responses`, {})).status).toBe(400);
    const resolved = await as(token).post(`/me/support/tickets/${id}/responses`, { resolve: true });
    expect(resolved.status).toBeLessThan(300);
    const stored = await models.SupportTicket.findById(id).lean();
    expect(stored.status).toBe("resolved");
    expect(stored.responses.at(-1)).toEqual(expect.objectContaining({ responderType: "system", message: "Marked as resolved by customer." }));
    expect(String(stored.userId)).toBe(String(user._id));
  });
});

describe("display data on customer lists", () => {
  test("/me/visits rows carry coverPhoto, sellerDisplayName and assignedAdvisor", async () => {
    const { admin } = await seedAdmin({ role: "super_admin" });
    await models.Admin.updateOne({ _id: admin._id }, { $set: { phone: "+91 9000000001", publicProfile: { rating: 4.6, ratingCount: 12 } } });
    const { user, token } = await seedCustomer();
    const property = await seedProperty({ assignedTo: admin._id });
    await models.Visit.collection.insertOne({
      buyerId: user._id, propertyId: property._id, visitType: "physical", visitDate: new Date("2026-12-20T00:00:00.000Z"),
      visitTime: "11:00 AM", status: "scheduled", isDeleted: false, createdAt: new Date(), updatedAt: new Date()
    });

    const res = await as(token).get("/me/visits");
    expect(res.status).toBe(200);
    expect(res.body.data[0].propertySnapshot.coverPhoto).toBe("s3://bucket/photo.jpg");
    expect(res.body.data[0].sellerDisplayName).toBe("Builtglory");
    expect(res.body.data[0].assignedAdvisor).toEqual(expect.objectContaining({ name: "Admin", phone: "+91 9000000001", rating: 4.6 }));
  });

  test("/me/deals rows carry coverPhoto for buyer and seller sides", async () => {
    const { user, token } = await seedCustomer({ role: "both" });
    const property = await seedProperty();
    await seedSalesDeal(user._id, property._id, { stage: "negotiation" });
    const sellRequest = await seedSellRequest(user._id, { status: "negotiating" });
    await seedAcquisition(sellRequest._id, user._id, { stage: "negotiation", builtgloryOffer: 850000, negotiation: { builtgloryOffer: 850000 } });

    const res = await as(token).get("/me/deals");
    expect(res.status).toBe(200);
    const buyer = res.body.data.find((row) => row.side === "buyer");
    const seller = res.body.data.find((row) => row.side === "seller");
    expect(buyer.coverPhoto).toBe("s3://bucket/photo.jpg");
    expect(buyer.propertyId).toBe(String(property._id));
    expect(buyer.tokenPaid).toBe(false);
    if (seller) expect(seller.coverPhoto).toBe("s3://bucket/photo.jpg");
  });
});
