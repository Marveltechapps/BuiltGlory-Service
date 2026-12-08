import request from "supertest";
import { app, bearer, seedAdmin, setupIntegrationDb } from "./helpers/integrationHarness.js";
import { ROLE_PERMISSIONS } from "../constants/permissions.js";

setupIntegrationDb();

const api = (token) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set("Authorization", bearer(token)),
  post: (url, body) => request(app).post(`/api/v1${url}`).set("Authorization", bearer(token)).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set("Authorization", bearer(token)).send(body)
});

const seedRole = (role) => seedAdmin({ role, permissions: ROLE_PERMISSIONS[role] });

describe("care + role APIs", () => {
  test("nri_rm can list contracts but cannot read care settings", async () => {
    const { token } = await seedRole("nri_rm");
    expect((await api(token).get("/admin/care/settings")).status).toBe(403);
    const contracts = await api(token).get("/admin/care/nri");
    expect(contracts.status).toBe(200);
    expect(Array.isArray(contracts.body.data)).toBe(true);
  });

  test("technician_vendor cannot list buy enquiries", async () => {
    const { token } = await seedRole("technician_vendor");
    expect((await api(token).get("/admin/buy-enquiries")).status).toBe(403);
  });

  test("care settings singleton seeds defaults and deep-merges", async () => {
    const { token } = await seedRole("super_admin");
    const get1 = await api(token).get("/admin/care/settings");
    expect(get1.status).toBe(200);
    expect(get1.body.data.sla.seniorResponseMins).toBe(30);

    const patch = await api(token).patch("/admin/care/settings", { sla: { seniorResponseMins: 45 } });
    expect(patch.status).toBe(200);
    expect(patch.body.data.sla.seniorResponseMins).toBe(45);
    expect(patch.body.data.sla.enquiryResponseMins).toBe(60);
  });

  test("NRI contract status machine and monitored home upsert", async () => {
    const { token } = await seedRole("nri_rm");
    const create = await api(token).post("/admin/care/nri", {
      ownerName: "Asha",
      phone: "9876543210",
      property: { title: "NRI Flat", city: "Chennai", sizeSqft: 1200 },
      services: ["key_custody", "inspection"]
    });
    expect([200, 201]).toContain(create.status);
    const id = create.body.data.id;

    expect((await api(token).patch(`/admin/care/nri/${id}`, { status: "active" })).status).toBe(422);

    const quote = await api(token).patch(`/admin/care/nri/${id}`, {
      status: "quote_sent",
      quote: { lines: [{ service: "key_custody", amount: 500 }], sizeSqft: 1200, gstPct: 18, billingCycle: "monthly" }
    });
    expect(quote.status).toBe(200);
    expect(quote.body.data.status).toBe("quote_sent");

    await api(token).patch(`/admin/care/nri/${id}`, { status: "accepted" });
    const keys = await api(token).patch(`/admin/care/nri/${id}`, {
      status: "keys_handed_over",
      handover: { date: "2026-04-01", rooms: [{ id: "r1", room: "Living", condition: "good", notes: "", media: [] }] }
    });
    expect(keys.status).toBe(200);

    const monitor = await seedRole("monitoring_operator");
    const homes = await api(monitor.token).get("/admin/monitoring/homes");
    expect(homes.status).toBe(200);
    expect(homes.body.data.some((h) => h.contractId === id || h.title === "NRI Flat")).toBe(true);
  });

  test("live banner mirrors into public content", async () => {
    const { token } = await seedRole("super_admin");
    const today = new Date().toISOString().slice(0, 10);
    const created = await api(token).post("/admin/care/banners", {
      name: "Festive",
      tag: "Offer",
      title: "Spring homes",
      subtitle: "Verified stock",
      cta: "Browse",
      image: "https://cdn.example/banner.jpg",
      preset: "emerald",
      textTone: "light",
      link: { type: "url", target: "/browse" },
      placements: ["web_home"],
      audience: "all",
      startAt: today,
      endAt: null,
      enabled: true,
      order: 0,
      terms: ""
    });
    expect([200, 201]).toContain(created.status);

    const publicContent = await request(app).get("/api/v1/content").query({ section: "banner" });
    expect(publicContent.status).toBe(200);
    expect(publicContent.body.data.some((item) => item.title === "Spring homes")).toBe(true);
  });
});
