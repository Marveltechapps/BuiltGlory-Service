import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import { bearer, seedAdmin, setupIntegrationDb } from "./helpers/integrationHarness.js";
import organicRoutes from "../modules/organic/organic.routes.js";
import { errorHandler, notFoundHandler } from "../modules/error/index.js";
import { MonitorHome } from "../modules/monitoring/monitoring.home.model.js";
import { MonitorAlert } from "../modules/monitoring/monitoring.alert.model.js";
import { MonitorDevice } from "../modules/monitoring/monitoring.device.model.js";
import { emptyPageContent } from "../modules/organic/organic.service.js";

// Mounts only the organic + monitoring router so the suite does not depend on routes/index.js wiring.
const app = express();
app.use(express.json());
app.use("/api/v1", organicRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

setupIntegrationDb();

const api = (token) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set("Authorization", bearer(token)),
  post: (url, body) => request(app).post(`/api/v1${url}`).set("Authorization", bearer(token)).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set("Authorization", bearer(token)).send(body)
});

const seedHome = (overrides = {}) => MonitorHome.create({ title: "Lake View", city: "Chennai", ownerName: "Asha", ownerPhone: "+91 9000000001", organic: true, ...overrides });

describe("monitoring admin + ingest APIs", () => {
  test("rejects missing tokens and admins without monitoring permissions", async () => {
    expect((await request(app).get("/api/v1/admin/monitoring/homes")).status).toBe(401);
    const { token } = await seedAdmin({ role: "support", permissions: ["support.read"] });
    expect((await api(token).get("/admin/monitoring/homes")).status).toBe(403);
    expect((await api(token).get("/admin/organic/page")).status).toBe(403);
    const reader = await seedAdmin({ role: "monitoring_operator", permissions: ["monitoring.read"] });
    expect((await api(reader.token).get("/admin/monitoring/homes")).status).toBe(200);
    expect((await api(reader.token).post("/admin/monitoring/devices", { id: "AIR-9", type: "air" })).status).toBe(403);
  });

  test("device create -> ingest -> readings -> alert lifecycle", async () => {
    const { token } = await seedAdmin();
    const home = await seedHome();

    const invalid = await api(token).post("/admin/monitoring/devices", { id: "AIR-1", type: "plasma" });
    expect(invalid.status).toBe(400);

    const created = await api(token).post("/admin/monitoring/devices", { id: "AIR-1", type: "air", model: "BG-A1", homeId: String(home._id), power: { source: "battery", level: 80 } });
    expect(created.status).toBe(200);
    expect(created.body.data.id).toBe("AIR-1");
    expect(created.body.data.ingestToken).toMatch(/^bgd_/);
    expect(created.body.data.power).toEqual({ source: "battery", level: 80 });
    const { ingestToken } = created.body.data;

    expect((await api(token).post("/admin/monitoring/devices", { id: "AIR-1", type: "air" })).status).toBe(409);
    const listed = await api(token).get("/admin/monitoring/devices");
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0].ingestToken).toBeUndefined();
    expect(await MonitorDevice.findOne({ serial: "AIR-1" })).not.toHaveProperty("ingestTokenHash", ingestToken);

    // Device auth
    expect((await request(app).post("/api/v1/monitoring/ingest").send({ readings: [{ metric: "aqi", value: 40 }] })).status).toBe(401);
    expect((await request(app).post("/api/v1/monitoring/ingest").set("Authorization", "Device nope").send({ readings: [{ metric: "aqi", value: 40 }] })).status).toBe(401);

    const ingest = (readings) => request(app).post("/api/v1/monitoring/ingest").set("Authorization", `Device ${ingestToken}`).send({ readings });
    const good = await ingest([{ metric: "aqi", value: 40 }, { metric: "humidity", value: 45 }]);
    expect(good.status).toBe(200);
    expect(good.body.data.accepted).toBe(2);
    expect(good.body.data.alertsOpened).toBe(0);
    expect((await MonitorDevice.findOne({ serial: "AIR-1" })).status).toBe("online");

    // Outside the good band -> alert; outside warn band -> "alert" level
    const warn = await ingest([{ metric: "aqi", value: 80 }]);
    expect(warn.body.data.alertsOpened).toBe(1);
    const dup = await ingest([{ metric: "aqi", value: 150 }]);
    expect(dup.body.data.alertsOpened).toBe(0);
    const pm = await ingest([{ metric: "pm25", value: 90 }]);
    expect(pm.body.data.alertsOpened).toBe(1);

    const alerts = await api(token).get("/admin/monitoring/alerts");
    expect(alerts.body.data).toHaveLength(2);
    const aqiAlert = alerts.body.data.find((row) => row.metric === "aqi");
    expect(aqiAlert).toMatchObject({ level: "warning", status: "open", deviceId: "AIR-1", homeId: String(home._id), ticket: null, resolvedAt: null });
    expect(alerts.body.data.find((row) => row.metric === "pm25").level).toBe("alert");

    const readings = await api(token).get(`/admin/monitoring/readings/${home._id}?range=24h`);
    expect(readings.status).toBe(200);
    expect(readings.body.data.points.length).toBeGreaterThan(0);
    expect(readings.body.data.latest.aqi).toBe(150);
    expect(readings.body.data.latestAt).toBeTruthy();
    expect((await api(token).get(`/admin/monitoring/readings/${home._id}?range=1y`)).status).toBe(400);
    const empty = await api(token).get(`/admin/monitoring/readings/${(await seedHome({ title: "Empty" }))._id}?range=7d`);
    expect(empty.body.data).toMatchObject({ points: [], latest: {}, latestAt: null });

    // Alert workflow
    const note = await api(token).post(`/admin/monitoring/alerts/${aqiAlert.id}/notes`, { text: "Called owner" });
    expect(note.body.data.notes).toHaveLength(1);
    expect((await api(token).post(`/admin/monitoring/alerts/${aqiAlert.id}/notes`, { text: "" })).status).toBe(400);
    const ack = await api(token).patch(`/admin/monitoring/alerts/${aqiAlert.id}`, { status: "acknowledged", assigneeId: "tech-1" });
    expect(ack.body.data).toMatchObject({ status: "acknowledged", assigneeId: "tech-1" });
    const repeat = await ingest([{ metric: "aqi", value: 160 }]);
    expect(repeat.body.data.alertsOpened).toBe(0);
    const resolved = await api(token).patch(`/admin/monitoring/alerts/${aqiAlert.id}`, { status: "resolved", ticket: { contractId: "c1", repairId: "r1" } });
    expect(resolved.body.data.status).toBe("resolved");
    expect(resolved.body.data.resolvedAt).toBeTruthy();
    expect(resolved.body.data.ticket).toMatchObject({ contractId: "c1", repairId: "r1" });
    expect((await api(token).patch(`/admin/monitoring/alerts/${aqiAlert.id}`, { status: "acknowledged" })).status).toBe(422);
    // A new breach after resolution opens a fresh alert; reopening the old one then conflicts.
    expect((await ingest([{ metric: "aqi", value: 170 }])).body.data.alertsOpened).toBe(1);
    expect((await api(token).patch(`/admin/monitoring/alerts/${aqiAlert.id}`, { status: "open" })).status).toBe(409);
    expect(await MonitorAlert.countDocuments({ homeId: home._id, metric: "aqi" })).toBe(2);
  });

  test("device edit, replace and deactivated ingest", async () => {
    const { token } = await seedAdmin();
    const home = await seedHome();
    const created = await api(token).post("/admin/monitoring/devices", { id: "W-1", type: "water", homeId: String(home._id) });
    const oldToken = created.body.data.ingestToken;

    const saved = await api(token).patch("/admin/monitoring/devices/W-1", { firmware: "1.2.0", status: "needs_service", note: "Filter clogged" });
    expect(saved.body.data).toMatchObject({ firmware: "1.2.0", status: "needs_service" });
    expect(saved.body.data.history.map((entry) => entry.text)).toContain("Filter clogged");
    expect((await api(token).patch("/admin/monitoring/devices/NOPE", { firmware: "x" })).status).toBe(404);

    const replaced = await api(token).post("/admin/monitoring/devices/W-1/replace", { newId: "W-2", model: "BG-W2" });
    expect(replaced.status).toBe(200);
    const [old, fresh] = replaced.body.data;
    expect(old).toMatchObject({ id: "W-1", status: "inactive", replacedBy: "W-2" });
    expect(fresh).toMatchObject({ id: "W-2", type: "water", homeId: String(home._id), model: "BG-W2" });
    expect(fresh.ingestToken).toMatch(/^bgd_/);
    expect((await api(token).post("/admin/monitoring/devices/W-1/replace", { newId: "W-3", model: "x" })).status).toBe(409);

    const stale = await request(app).post("/api/v1/monitoring/ingest").set("Authorization", `Device ${oldToken}`).send({ readings: [{ metric: "tds", value: 100 }] });
    expect(stale.status).toBe(409);
    const live = await request(app).post("/api/v1/monitoring/ingest").set("Authorization", `Device ${fresh.ingestToken}`).send({ readings: [{ metric: "tds", value: 100 }] });
    expect(live.status).toBe(200);
  });

  test("ranges seed defaults and validate bands; homes patch + resend", async () => {
    const { token } = await seedAdmin();
    const ranges = await api(token).get("/admin/monitoring/ranges");
    expect(ranges.body.data.global.aqi).toEqual({ goodMin: 0, goodMax: 50, warnMin: 0, warnMax: 100 });
    expect(ranges.body.data.global.ph).toEqual({ goodMin: 6.5, goodMax: 8.5, warnMin: 6, warnMax: 9 });
    expect(ranges.body.data.overrides).toEqual({});

    const home = await seedHome();
    const bad = await api(token).patch("/admin/monitoring/ranges", { global: { aqi: { goodMin: 10, goodMax: 5, warnMin: 0, warnMax: 100 } } });
    expect(bad.status).toBe(400);
    const next = await api(token).patch("/admin/monitoring/ranges", {
      global: { aqi: { goodMin: 0, goodMax: 60, warnMin: 0, warnMax: 120 } },
      overrides: { [String(home._id)]: { co2: { goodMin: 400, goodMax: 900, warnMin: 400, warnMax: 1400 } } }
    });
    expect(next.body.data.global.aqi.goodMax).toBe(60);
    expect(next.body.data.global.pm25.goodMax).toBe(12);
    expect(next.body.data.overrides[String(home._id)].co2.goodMax).toBe(900);

    const patched = await api(token).patch(`/admin/monitoring/homes/${home._id}`, { ownerName: "Asha K", app: { installed: true, visible: ["aqi", "ph"] } });
    expect(patched.body.data).toMatchObject({ ownerName: "Asha K", city: "Chennai" });
    expect(patched.body.data.app).toMatchObject({ installed: true, visible: ["aqi", "ph"] });
    expect((await api(token).patch(`/admin/monitoring/homes/${new mongoose.Types.ObjectId()}`, { title: "x" })).status).toBe(404);

    const resent = await api(token).post(`/admin/monitoring/homes/${home._id}/resend-alert`, {});
    expect(resent.status).toBe(200);
    expect(resent.body.data.app.sent).toHaveLength(1);
    expect(resent.body.data.app.sent[0].text).toBe("Your home monitoring needs attention");
    expect(resent.body.data.app.lastAlertSentAt).toBeTruthy();
    expect((await api(token).get("/admin/monitoring/homes")).body.data).toHaveLength(1);
  });
});

describe("organic admin APIs", () => {
  test("page defaults, draft, publish with versioning", async () => {
    const { token } = await seedAdmin();
    const initial = await api(token).get("/admin/organic/page");
    expect(initial.status).toBe(200);
    expect(initial.body.data).toMatchObject({ draft: null, version: 0 });
    expect(initial.body.data.published.tabs).toEqual([{ id: "all", name: "All", image: "", types: [], visible: true, isAll: true }]);
    expect(initial.body.data.published.monitor.showSample).toBe(false);

    const content = { ...emptyPageContent(), hero: { ...emptyPageContent().hero, headline: "Live well" } };
    const draft = await api(token).patch("/admin/organic/page/draft", { content });
    expect(draft.body.data.draft.hero.headline).toBe("Live well");
    expect(draft.body.data.draftSavedAt).toBeTruthy();
    expect(draft.body.data.version).toBe(0);
    expect((await api(token).patch("/admin/organic/page/draft", { content: { ...content, tabs: [] } })).status).toBe(400);

    expect((await api(token).post("/admin/organic/page/publish", { content })).status).toBe(400);
    let state;
    for (let i = 1; i <= 22; i += 1) {
      state = await api(token).post("/admin/organic/page/publish", { content, note: `release ${i}` });
      expect(state.status).toBe(200);
    }
    expect(state.body.data.version).toBe(22);
    expect(state.body.data.draft).toBeNull();
    expect(state.body.data.published.hero.headline).toBe("Live well");
    expect(state.body.data.versions).toHaveLength(20);
    expect(state.body.data.versions[0]).toMatchObject({ version: 22, note: "release 22" });

    const discard = await api(token).patch("/admin/organic/page/draft", { content: null });
    expect(discard.body.data.draft).toBeNull();
  });

  test("bytes ensure five panels and enforce disclaimers", async () => {
    const { token } = await seedAdmin();
    const initial = await api(token).get("/admin/organic/bytes");
    expect(initial.body.data.map((panel) => panel.key)).toEqual(["plots_land", "commercial", "3d_home", "residential", "organic_home"]);

    const panels = initial.body.data.map((panel) => ({ ...panel, title: `${panel.key} title`, disclaimer: panel.key === "plots_land" || panel.key === "commercial" ? "Returns are not guaranteed." : "" }));
    expect((await api(token).patch("/admin/organic/bytes", { panels: panels.slice(0, 4) })).status).toBe(422);
    const noDisclaimer = panels.map((panel) => (panel.key === "commercial" ? { ...panel, disclaimer: "  " } : panel));
    expect((await api(token).patch("/admin/organic/bytes", { panels: noDisclaimer })).status).toBe(422);

    const saved = await api(token).patch("/admin/organic/bytes", {
      panels: panels.map((panel) => (panel.key === "organic_home" ? { ...panel, stats: [{ value: "12", label: "Homes" }] } : panel))
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toHaveLength(5);
    expect(saved.body.data.find((panel) => panel.key === "organic_home").stats[0]).toMatchObject({ value: "12", label: "Homes" });
    expect(saved.body.data.find((panel) => panel.key === "plots_land").title).toBe("plots_land title");
  });

  test("lead tags and overview work on an empty database", async () => {
    const { token } = await seedAdmin();
    const tags = await api(token).get("/admin/organic/lead-tags");
    expect(tags.body.data).toEqual({ callbacks: {}, buyEnquiries: {} });
    const overview = await api(token).get("/admin/organic/overview");
    expect(overview.body.data).toMatchObject({
      pageVisits30d: 0, visitsChangePct: 0, leads: 0, converted: 0, convertedPct: 0,
      sensorsOnline: 0, sensorsOffline: 0, sensorsNeedService: 0, openAlerts: 0, avgIndoorAqi: null, monitoredHomes: 0
    });
  });
});
