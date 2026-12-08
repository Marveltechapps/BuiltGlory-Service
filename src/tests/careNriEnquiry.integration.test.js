import request from "supertest";
import { app, bearer, models, seedAdmin, seedBuyEnquiry, seedCustomer, seedProperty, setupIntegrationDb } from "./helpers/integrationHarness.js";
import { nriServiceKey } from "../modules/care/care.nriEnquiry.js";

setupIntegrationDb();

const WEB_SERVICES = {
  "Cleaning & upkeep": "cleaning",
  "Inspections with photo reports": "inspection",
  "Electricity, water & tax payments": "bills_dues",
  "Plumbing & electrical repairs": "repairs",
  "Society maintenance dues": "bills_dues",
  "Tenant search & rent collection": "tenant_rent",
  "Safe key custody": "key_custody",
  "Document custody": "document_custody"
};

const enquiryFor = async (overrides) => {
  const { user } = await seedCustomer();
  const property = await seedProperty();
  return seedBuyEnquiry(user._id, property._id, overrides);
};

describe("dashboard care data for customer NRI enquiries", () => {
  test("every web / app service label maps to a dashboard service key", () => {
    for (const [label, key] of Object.entries(WEB_SERVICES)) expect(nriServiceKey(label)).toBe(key);
    expect(nriServiceKey("pest_control")).toBe("pest_control");
    expect(nriServiceKey("Something else")).toBeNull();
  });

  test("ext map shows NRI choices from the enquiry field and legacy tags; admin data wins", async () => {
    const { token } = await seedAdmin();
    const fieldEnq = await enquiryFor({ nri: { plan: "maintain", country: "UAE", services: ["Cleaning & upkeep", "Society maintenance dues", "Electricity, water & tax payments"] } });
    const tagEnq = await enquiryFor({ enquiryTypes: ["Interest: Buying", "NRI plan: Buy only", "NRI country: USA"] });
    const plainEnq = await enquiryFor({});
    const savedEnq = await enquiryFor({ nri: { plan: "self", country: "UK" } });
    expect((await request(app).patch(`/api/v1/admin/care/ext/buyEnquiries/${savedEnq._id}`).set("Authorization", bearer(token)).send({ rmId: null, country: "Canada" })).status).toBe(200);

    const res = await request(app).get("/api/v1/admin/care/ext/buyEnquiries").set("Authorization", bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data[String(fieldEnq._id)]).toEqual({ nri: true, management: "buy_maintenance", country: "UAE", services: ["cleaning", "bills_dues"] });
    expect(res.body.data[String(tagEnq._id)]).toEqual({ nri: true, management: "buy_only", country: "USA" });
    expect(res.body.data[String(plainEnq._id)]).toBeUndefined();
    expect(res.body.data[String(savedEnq._id)]).toMatchObject({ nri: true, management: "buy_only", country: "Canada" });
  });

  test("an admin plan change is written back to the customer's enquiry", async () => {
    const { token } = await seedAdmin();
    const enq = await enquiryFor({ nri: { plan: "self", country: "UAE" } });
    const res = await request(app).patch(`/api/v1/admin/care/ext/buyEnquiries/${enq._id}`).set("Authorization", bearer(token)).send({ management: "buy_maintenance" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ nri: true, management: "buy_maintenance", country: "UAE" });
    const stored = await models.BuyEnquiry.findById(enq._id).lean();
    expect(stored.nri.plan).toBe("maintain");
    expect(stored.nri.planUpdatedAt).toBeTruthy();

    const legacy = await enquiryFor({ enquiryTypes: ["NRI plan: Buy + Builtglory Maintenance"] });
    await request(app).patch(`/api/v1/admin/care/ext/buyEnquiries/${legacy._id}`).set("Authorization", bearer(token)).send({ country: "Singapore" });
    expect((await models.BuyEnquiry.findById(legacy._id).lean()).nri).toMatchObject({ plan: "maintain", country: "Singapore" });

    const plain = await enquiryFor({});
    await request(app).patch(`/api/v1/admin/care/ext/buyEnquiries/${plain._id}`).set("Authorization", bearer(token)).send({ country: "Singapore" });
    expect((await models.BuyEnquiry.findById(plain._id).lean()).nri?.plan).toBeUndefined();
  });

  test("care overview counts customer NRI enquiries", async () => {
    const { token } = await seedAdmin();
    await enquiryFor({ nri: { plan: "maintain", country: "UAE" } });
    await enquiryFor({ nri: { plan: "self", country: "UAE" } });
    await enquiryFor({});
    const res = await request(app).get("/api/v1/admin/care/overview").set("Authorization", bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.nriEnquiries).toMatchObject({ count: 2, buyMaintenance: 1, sharePct: 50 });
  });
});
