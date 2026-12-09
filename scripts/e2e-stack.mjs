// Isolated end-to-end stack for the web app, dashboard and mobile app suites.
//
//   node scripts/e2e-stack.mjs            start (keeps running until Ctrl+C)
//
// - MongoDB: in-memory replica set on :27018 (nothing touches Atlas)
// - Redis:   local server, database 14 (flushed on start)
// - API:     :5101, NODE_ENV=test, OTPs logged + readable from Redis, uploads on local disk
// - The API runs from BG-Service/.e2e, which has no .env, so no real credentials are loaded.
// - Writes BG-Service/.e2e/stack.json with URLs, admin login and fixture ids.
//
// Each suite runs its own stack so they never share data or credentials:
//   E2E_STACK_DIR (default .e2e), E2E_API_PORT, E2E_MONGO_PORT, E2E_REDIS_DB,
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD, E2E_WEB_URL, E2E_DASHBOARD_URL, E2E_EXTRA_ORIGINS (comma separated).
// E2E_REUSE=1 keeps an already-running stack for the same dir/port instead of failing (prints the ready line again).
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { MongoMemoryReplSet } from "mongodb-memory-server";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workDir = path.resolve(root, process.env.E2E_STACK_DIR || ".e2e");
const API_PORT = Number(process.env.E2E_API_PORT || 5101);
const MONGO_PORT = Number(process.env.E2E_MONGO_PORT || 27018);
const REDIS_DB = String(process.env.E2E_REDIS_DB || 14);
const API = `http://127.0.0.1:${API_PORT}`;
const ADMIN = {
  email: process.env.E2E_ADMIN_EMAIL || "e2e-admin@builtglory.test",
  password: process.env.E2E_ADMIN_PASSWORD || "E2eAdmin#2026"
};
const WEB_URL = process.env.E2E_WEB_URL || "http://localhost:3100";
const DASHBOARD_URL = process.env.E2E_DASHBOARD_URL || "http://localhost:5184";
const withLoopbackAliases = (url) => [url, url.replace("://localhost", "://127.0.0.1"), url.replace("://127.0.0.1", "://localhost")];
const WEB_ORIGINS = [...new Set([
  ...withLoopbackAliases(WEB_URL),
  ...withLoopbackAliases(DASHBOARD_URL),
  ...String(process.env.E2E_EXTRA_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean).flatMap(withLoopbackAliases)
])];
const STACK_FILE = path.join(workDir, "stack.json");

const log = (...args) => console.log("[e2e-stack]", ...args);

if (workDir === root || !path.basename(workDir).startsWith(".e2e")) {
  console.error(`[e2e-stack] refusing to use ${workDir}: E2E_STACK_DIR must be a .e2e* folder inside BG-Service`);
  process.exit(1);
}

// Reuse only a stack this script started for the same folder, port and in-memory database.
const healthy = await fetch(`${API}/health`).then((r) => r.ok, () => false);
if (healthy) {
  const existing = fs.existsSync(STACK_FILE) ? JSON.parse(fs.readFileSync(STACK_FILE, "utf8")) : null;
  const isolated = existing && existing.api === API && /^mongodb:\/\/127\.0\.0\.1:\d+\//.test(existing.mongoUri || "") && existing.admin?.email === ADMIN.email;
  if (process.env.E2E_REUSE === "1" && isolated) {
    log(`reusing running stack on ${API}`);
    log(`ready → ${path.relative(root, STACK_FILE)}`);
    setInterval(() => {}, 1 << 30);
    await new Promise(() => {});
  }
  console.error(`[e2e-stack] ${API} is already in use${isolated ? " by an isolated stack (set E2E_REUSE=1 to reuse it)" : " by a server that is not this isolated stack"}.`);
  process.exit(1);
}

fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });

let api;
const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ port: MONGO_PORT }] });
const fail = async (error) => {
  console.error("[e2e-stack] failed:", error?.stack || error);
  api?.kill();
  await mongo.stop().catch(() => {});
  process.exit(1);
};
process.on("unhandledRejection", fail);
process.on("uncaughtException", fail);
const mongoUri = mongo.getUri("builtglory-e2e");
log("mongo", mongoUri);

execFileSync("redis-cli", ["-n", REDIS_DB, "FLUSHDB"], { stdio: "ignore" });

const apiEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  NODE_ENV: "test",
  PORT: String(API_PORT),
  MONGODB_URI: mongoUri,
  REDIS_URL: `redis://127.0.0.1:6379/${REDIS_DB}`,
  JWT_ACCESS_SECRET: "e2e-access-secret-0123456789abcdef0123456789",
  JWT_REFRESH_SECRET: "e2e-refresh-secret-0123456789abcdef012345678",
  CORS_ORIGINS: WEB_ORIGINS.join(","),
  SMS_DELIVERY_MODE: "log",
  OTP_RESEND_SECONDS: "1",
  STORAGE_DRIVER: "local",
  LOCAL_STORAGE_DIR: path.join(workDir, "uploads"),
  LOCAL_STORAGE_PUBLIC_URL: `http://localhost:${API_PORT}/local-uploads`,
  APP_PUBLIC_URL: WEB_URL,
  LOG_LEVEL: "warn",
  SEED_ADMIN_EMAIL: ADMIN.email,
  SEED_ADMIN_PASSWORD: ADMIN.password
};

const runNode = (script, args = []) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(root, script), ...args], { cwd: workDir, env: apiEnv, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`${script} exited ${code}\n${out}`))));
});

log("seeding admin + content");
await runNode("scripts/seed.js");

const apiLog = fs.createWriteStream(path.join(workDir, "api.log"));
api = spawn(process.execPath, [path.join(root, "src/server.js")], { cwd: workDir, env: apiEnv, stdio: ["ignore", "pipe", "pipe"] });
api.stdout.pipe(apiLog);
api.stderr.pipe(apiLog);
api.on("exit", (code) => { log(`API exited (${code}); see .e2e/api.log`); shutdown(1); });

for (let i = 0; ; i += 1) {
  try {
    if ((await fetch(`${API}/health`)).ok) break;
  } catch { /* not up yet */ }
  if (i > 120) throw new Error("API did not start; see .e2e/api.log");
  await new Promise((r) => setTimeout(r, 500));
}
log("api", API);

const call = async (method, url, { token, body, form } = {}) => {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API}/api/v1${url}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(json).slice(0, 400)}`);
  return json.data;
};

/** Small solid-colour PNG so listings have a real, browser-loadable photo. */
const png = (r, g, b, size = 96) => {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3).fill(Buffer.from([r, g, b]))]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};
fs.writeFileSync(path.join(workDir, "sample.png"), png(46, 125, 50));
fs.writeFileSync(path.join(workDir, "sample.pdf"), "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

const admin = await call("POST", "/auth/admin/login", { body: ADMIN });
const token = admin.accessToken;

const FIXTURES = [
  { key: "villa", type: "villa", title: "E2E Lakeview Villa", price: 18500000, locality: "Saravanampatti", city: "Coimbatore", pincode: "641035", isFeatured: true, specs: { bhk: 4, builtUpArea: 3200, plotArea: 4800, facing: "East" }, colour: [46, 125, 50] },
  { key: "apartment", type: "apartment", title: "E2E Skyline Apartment", price: 9200000, locality: "Whitefield", city: "Bengaluru", pincode: "560066", isFeatured: true, specs: { bhk: 3, builtUpArea: 1650, carpetArea: 1400, floor: 7, totalFloors: 14, reraNumber: "PRM/KA/RERA/1251/446/PR/E2E" }, colour: [21, 101, 192] },
  { key: "nri", type: "nri", title: "E2E NRI Garden Residence", price: 12500000, locality: "Anna Nagar", city: "Chennai", pincode: "600040", specs: { bhk: 3, builtUpArea: 1900, floor: 2, totalFloors: 6, reraNumber: "TN/01/Building/0001/2026" }, colour: [123, 31, 162] },
  { key: "plot", type: "plot", title: "E2E Corner Plot", price: 3600000, locality: "Kovaipudur", city: "Coimbatore", pincode: "641042", specs: { plotArea: 2400, facing: "North", roadWidth: 30 }, colour: [245, 124, 0] },
  { key: "organic", type: "organic_home", title: "E2E Organic Farm Home", price: 7400000, locality: "Thondamuthur", city: "Coimbatore", pincode: "641109", specs: { bhk: 2, builtUpArea: 1400, plotArea: 10000 }, colour: [104, 159, 56] },
  { key: "commercial", type: "commercial", title: "E2E High Street Shop", price: 15500000, locality: "RS Puram", city: "Coimbatore", pincode: "641002", specs: { builtUpArea: 1200, subType: "Shop" }, colour: [96, 125, 139] },
  { key: "farmhouse", type: "farmhouse", title: "E2E Upcoming Farmhouse", price: 22000000, locality: "Karamadai", city: "Coimbatore", pincode: "641104", isUpcoming: true, launchDate: new Date(Date.now() + 20 * 86400000).toISOString(), specs: { bhk: 5, plotArea: 43560 }, colour: [141, 110, 99] },
  { key: "holiday", type: "holiday_home", title: "E2E Hillside Holiday Home", price: 9900000, locality: "Coonoor", city: "Nilgiris", pincode: "643101", specs: { bhk: 3, builtUpArea: 2100 }, colour: [0, 137, 123] }
];

const properties = {};
for (const [index, f] of FIXTURES.entries()) {
  const created = await call("POST", "/admin/properties", {
    token,
    body: {
      title: f.title,
      description: `${f.title} — fixture listing created by the E2E stack.`,
      type: f.type,
      status: "draft",
      price: f.price,
      isNegotiable: index % 2 === 0,
      address: { line1: `${index + 1} E2E Street`, locality: f.locality, city: f.city, state: f.city === "Bengaluru" ? "Karnataka" : "Tamil Nadu", pincode: f.pincode, latitude: 11 + index * 0.05, longitude: 76.9 + index * 0.05 },
      specs: f.specs,
      amenities: ["Parking", "Security", "Power Backup"],
      highlights: ["Clear title", "Ready to move"]
    }
  });
  const id = String(created._id || created.id);
  const form = new FormData();
  form.append("file", new Blob([png(...f.colour)], { type: "image/png" }), `${f.key}.png`);
  form.append("purpose", "property_media");
  form.append("ownerType", "property");
  form.append("ownerId", id);
  form.append("documentType", "photo");
  const doc = await call("POST", "/documents", { token, form });
  await call("PATCH", `/admin/properties/${id}`, {
    token,
    body: {
      media: { photos: [doc.url], coverPhoto: doc.url },
      isVisibleOnApp: true,
      isFeatured: Boolean(f.isFeatured),
      isUpcoming: Boolean(f.isUpcoming),
      ...(f.launchDate ? { launchDate: f.launchDate } : {})
    }
  });
  await call("PATCH", `/admin/properties/${id}/status`, { token, body: { status: "available" } });
  properties[f.key] = { id, title: f.title, type: f.type, price: f.price, photo: doc.url };
}
log(`fixtures: ${Object.keys(properties).length} published properties`);

const state = {
  api: API,
  apiV1: `${API}/api/v1`,
  mongoUri,
  redisDb: REDIS_DB,
  admin: ADMIN,
  web: WEB_URL,
  dashboard: DASHBOARD_URL,
  samplePng: path.join(workDir, "sample.png"),
  samplePdf: path.join(workDir, "sample.pdf"),
  properties,
  startedAt: new Date().toISOString()
};
fs.writeFileSync(STACK_FILE, JSON.stringify(state, null, 2));
log(`ready → ${path.relative(root, STACK_FILE)}`);

let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  fs.rmSync(STACK_FILE, { force: true });
  api.kill();
  await mongo.stop().catch(() => {});
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
setInterval(() => {}, 1 << 30);
