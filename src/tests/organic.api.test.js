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

describe("organic admin APIs", () => {
  test("content_editor can load and publish the organic page", async () => {
    const { token } = await seedRole("content_editor");
    const page = await api(token).get("/admin/organic/page");
    expect(page.status).toBe(200);
    expect(page.body.data.published).toBeTruthy();
    expect(Array.isArray(page.body.data.published.tabs)).toBe(true);

    const draft = await api(token).patch("/admin/organic/page/draft", {
      content: {
        ...page.body.data.published,
        hero: { ...page.body.data.published.hero, headline: "Organic homes live" }
      }
    });
    expect(draft.status).toBe(200);
    expect(draft.body.data.draft?.hero?.headline).toBe("Organic homes live");

    const published = await api(token).post("/admin/organic/page/publish", {
      content: draft.body.data.draft,
      note: "First publish"
    });
    expect(published.status).toBe(200);
    expect(published.body.data.published.hero.headline).toBe("Organic homes live");
    expect(published.body.data.version).toBeGreaterThanOrEqual(1);
  });

  test("bytes require all five panels and disclaimer for plot/commercial", async () => {
    const { token } = await seedRole("content_editor");
    const bytes = await api(token).get("/admin/organic/bytes");
    expect(bytes.status).toBe(200);
    expect(bytes.body.data).toHaveLength(5);

    const panels = bytes.body.data.map((panel) => ({
      ...panel,
      disclaimer: panel.key === "plots_land" || panel.key === "commercial" ? "Returns are not guaranteed." : panel.disclaimer || ""
    }));
    const saved = await api(token).patch("/admin/organic/bytes", { panels });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toHaveLength(5);
  });

  test("support role cannot edit organic content", async () => {
    const { token } = await seedRole("support");
    expect((await api(token).get("/admin/organic/page")).status).toBe(403);
  });

  test("lead tags and overview return maps/aggregates", async () => {
    const { token } = await seedRole("content_editor");
    const tags = await api(token).get("/admin/organic/lead-tags");
    expect(tags.status).toBe(200);
    expect(tags.body.data).toEqual(expect.objectContaining({ callbacks: expect.any(Object), buyEnquiries: expect.any(Object) }));

    const overview = await api(token).get("/admin/organic/overview");
    expect(overview.status).toBe(200);
    expect(overview.body.data).toEqual(expect.objectContaining({
      leads: expect.any(Number),
      monitoredHomes: expect.any(Number),
      openAlerts: expect.any(Number)
    }));
  });
});
