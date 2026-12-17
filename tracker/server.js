// Break Tracker — pulls TikTok Shop orders during a live and tracks P/L per round.
// Zero dependencies. Node 18+.  Run:  node server.js     (mock mode: MOCK=1 node server.js)
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// ---------- config ----------
const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
fs.mkdirSync(DATA, { recursive: true });
loadEnv(path.join(ROOT, ".env"));

let generatedSessionSecret = false;
const CFG = {
  port: +(process.env.PORT || 3000),
  appKey: process.env.TTS_APP_KEY || "",
  appSecret: process.env.TTS_APP_SECRET || "",
  serviceId: process.env.TTS_SERVICE_ID || "",
  region: (process.env.TTS_REGION || "US").toUpperCase(),
  pollSec: +(process.env.POLL_SECONDS || 10),
  // which money field counts as "what we made": sub_total = item price (the bid), total_amount = incl. shipping/tax
  amountField: process.env.AMOUNT_FIELD || "sub_total",
  mock: process.env.MOCK === "1",
  password: process.env.PASSWORD || "",
  overlayKey: process.env.OVERLAY_KEY || "",
  sessionSecret: loadSessionSecret(),
};
const API = "https://open-api.tiktokglobalshop.com";
const AUTH_HOST = "https://auth.tiktok-shops.com";
const AUTHORIZE = CFG.region === "US"
  ? "https://services.us.tiktokshop.com/open/authorize"
  : "https://services.tiktokshop.com/open/authorize";

function loadEnv(f) {
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
function loadSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(DATA, "session_secret");
  try {
    const s = fs.readFileSync(f, "utf8").trim();
    if (s) return s;
  } catch {}
  const s = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(f, s + "\n");
  generatedSessionSecret = true;
  return s;
}
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8")); } catch { return d; } };
const writeJSON = (f, v) => {
  const p = path.join(DATA, f); fs.writeFileSync(p + ".tmp", JSON.stringify(v, null, 2)); fs.renameSync(p + ".tmp", p);
};

// ---------- state ----------
// db = { current: streamId|null, streams: { id: Stream } }
// Stream = { id, name, start, end, feePct, rounds:[Round], orders:{orderId: Order}, manual:[...] }
// Round  = { id, name, start, packs, ppp }
// Order  = { id, buyer, amount, status: paid|pending|failed, created, roundId, raw_status }
const db = readJSON("streams.json", { current: null, streams: {} });
let tokens = readJSON("tokens.json", null);
let lastPollMsg = "idle", lastPollOk = null;
const save = () => writeJSON("streams.json", db);
const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString("hex");
const r2 = n => Math.round(n * 100) / 100;
const cur = () => db.streams[db.current];

const PRESET_COSTS = ["Classic Collection Pack", "Pikachu Day Promo", "Pikachu Night Promo", "Espeon Promo", "Umbreon Promo"];
function presetCosts() {
  return PRESET_COSTS.map(name => ({ id: uid(), name, amount: 0, preset: true }));
}
function copyCosts(list) {
  const src = list && list.length ? list : presetCosts();
  return src.map(c => ({ id: uid(), name: c.name, amount: Math.max(0, +c.amount || 0), preset: !!c.preset }));
}
function roundCost(r) {
  const extra = (r.costs || []).reduce((sum, c) => sum + Math.max(0, +c.amount || 0), 0);
  return r2((r.packs * r.ppp) + extra);
}
let seededCosts = false;
for (const st of Object.values(db.streams)) {
  for (const r of st.rounds || []) if (!Array.isArray(r.costs)) { r.costs = presetCosts(); seededCosts = true; }
}
if (seededCosts) save();

function startStream(name) {
  if (cur() && !cur().end) endStream();
  const now = Date.now();
  const prev = Object.values(db.streams).sort((a, b) => b.start - a.start)[0];
  const s = { id: uid(), name: name || "Stream " + new Date(now).toLocaleString(), start: now, end: null,
    feePct: prev && prev.feePct ? prev.feePct : 6, rounds: [], orders: {}, manual: [] };
  s.rounds.push({ id: uid(), name: "Round 1", start: now, packs: 0, ppp: 0, costs: presetCosts() });
  db.streams[s.id] = s; db.current = s.id; save(); return s;
}
function endStream() { const s = cur(); if (s) { s.end = Date.now(); save(); } }
function newRound() {
  const s = cur(); if (!s) return;
  const last = s.rounds[s.rounds.length - 1];
  s.rounds.push({ id: uid(), name: "Round " + (s.rounds.length + 1), start: Date.now(), packs: last ? last.packs : 0, ppp: last ? last.ppp : 0, costs: copyCosts(last && last.costs) });
  save();
}
function roundFor(s, t) {
  let r = s.rounds[0];
  for (const x of s.rounds) if (x.start <= t) r = x;
  return r.id;
}

function summary(s) {
  const rounds = s.rounds.map(r => ({ ...r, cost: roundCost(r), rev: 0, pending: 0, fail: 0, n: 0, orders: [] }));
  const byId = Object.fromEntries(rounds.map(r => [r.id, r]));
  const all = [...Object.values(s.orders), ...s.manual.map(m => ({ ...m, manual: true }))];
  for (const o of all.sort((a, b) => a.created - b.created)) {
    const r = byId[o.roundId] || rounds[rounds.length - 1];
    r.orders.push(o);
    if (o.status === "paid") { r.rev += o.amount; r.n++; }
    else if (o.status === "pending") r.pending += o.amount;
    else r.fail += o.amount;
  }
  const t = { cost: 0, rev: 0, fee: 0, net: 0, pending: 0, fail: 0 };
  for (const r of rounds) {
    r.rev = r2(r.rev); r.pending = r2(r.pending); r.fail = r2(r.fail);
    r.fee = r2(r.rev * (s.feePct || 0) / 100);
    r.net = r2(r.rev - r.fee - r.cost);
    for (const k in t) t[k] += r[k];
  }
  for (const k in t) t[k] = r2(t[k]);
  return { id: s.id, name: s.name, start: s.start, end: s.end, feePct: s.feePct, totals: t, rounds };
}
function statePayload() {
  return {
    mode: CFG.mock ? "mock" : (tokens ? "live" : "not-connected"),
    poll: { msg: lastPollMsg, ok: lastPollOk, every: CFG.pollSec },
    current: cur() ? summary(cur()) : null,
    history: Object.values(db.streams).sort((a, b) => b.start - a.start)
      .map(s => { const x = summary(s); return { id: x.id, name: x.name, start: x.start, end: x.end, net: x.totals.net }; }),
  };
}

// ---------- live push to browser (SSE) ----------
const clients = new Set();
function broadcast() {
  const msg = "data: " + JSON.stringify(statePayload()) + "\n\n";
  for (const res of clients) res.write(msg);
}

// ---------- TikTok Shop API ----------
function sign(pathname, params, body) {
  const keys = Object.keys(params).filter(k => k !== "sign" && k !== "access_token").sort();
  let s = pathname + keys.map(k => k + params[k]).join("");
  if (body) s += body;
  s = CFG.appSecret + s + CFG.appSecret;
  return crypto.createHmac("sha256", CFG.appSecret).update(s).digest("hex");
}
async function tts(method, pathname, query = {}, bodyObj) {
  await ensureToken();
  const params = { app_key: CFG.appKey, timestamp: Math.floor(Date.now() / 1000), ...query };
  if (tokens.shop_cipher && pathname !== "/authorization/202309/shops") params.shop_cipher = tokens.shop_cipher;
  const body = bodyObj ? JSON.stringify(bodyObj) : "";
  params.sign = sign(pathname, params, body);
  const url = API + pathname + "?" + new URLSearchParams(params);
  const res = await fetch(url, { method, headers: { "content-type": "application/json", "x-tts-access-token": tokens.access_token }, body: body || undefined });
  const j = await res.json();
  if (j.code !== 0) throw new Error(`TikTok ${pathname}: ${j.code} ${j.message}`);
  return j.data;
}
async function tokenCall(params) {
  const url = AUTH_HOST + "/api/v2/token/" + (params.grant_type === "refresh_token" ? "refresh" : "get") + "?" +
    new URLSearchParams({ app_key: CFG.appKey, app_secret: CFG.appSecret, ...params });
  const j = await (await fetch(url)).json();
  if (j.code !== 0) throw new Error("token: " + j.code + " " + j.message);
  return j.data;
}
async function exchangeCode(code) {
  const d = await tokenCall({ auth_code: code, grant_type: "authorized_code" });
  tokens = { access_token: d.access_token, access_expires: d.access_token_expire_in * 1000,
    refresh_token: d.refresh_token, refresh_expires: d.refresh_token_expire_in * 1000, seller: d.seller_name };
  const shops = await tts("GET", "/authorization/202309/shops");
  const shop = (shops.shops || [])[0];
  if (!shop) throw new Error("No shop authorized for this app");
  tokens.shop_cipher = shop.cipher; tokens.shop_name = shop.name;
  writeJSON("tokens.json", tokens);
}
async function ensureToken() {
  if (!tokens) throw new Error("Not connected — open /connect");
  if (Date.now() < tokens.access_expires - 3600e3) return;
  const d = await tokenCall({ refresh_token: tokens.refresh_token, grant_type: "refresh_token" });
  Object.assign(tokens, { access_token: d.access_token, access_expires: d.access_token_expire_in * 1000,
    refresh_token: d.refresh_token, refresh_expires: d.refresh_token_expire_in * 1000 });
  writeJSON("tokens.json", tokens);
}

// TikTok order status -> ours
function mapStatus(st) {
  if (st === "CANCELLED") return "failed";
  if (st === "UNPAID") return "pending";
  return "paid"; // ON_HOLD, AWAITING_SHIPMENT, AWAITING_COLLECTION, IN_TRANSIT, DELIVERED, COMPLETED
}
async function fetchOrdersSince(sec) {
  const out = []; let page_token;
  for (let i = 0; i < 20; i++) {
    const q = { page_size: 100, sort_field: "create_time", sort_order: "ASC" };
    if (page_token) q.page_token = page_token;
    const d = await tts("POST", "/order/202309/orders/search", q, { create_time_ge: sec });
    out.push(...(d.orders || []));
    if (!d.next_page_token) break;
    page_token = d.next_page_token;
  }
  return out;
}
function payNum(pay, k) { return r2(parseFloat(pay[k] ?? 0) || 0); }
// Counted number is the sale minus the referral %. Shipping is shown so we can see it.
// A flag is only for an extra charge we do not recognize, such as an auto-enrolled program fee.
function orderParts(pay) {
  const sale = payNum(pay, "sub_total");
  const shipping = payNum(pay, "shipping_fee");
  const tax = payNum(pay, "tax");
  const lines = [];
  const add = (label, amount, flag) => { if (amount) lines.push({ label, amount, flag: !!flag }); };
  add("Shipping paid by buyer", shipping, false);
  add("Seller discount", payNum(pay, "seller_discount"), false);
  add("Platform discount", payNum(pay, "platform_discount"), false);
  add("Seller shipping discount", payNum(pay, "shipping_fee_seller_discount"), false);
  add("Platform shipping discount", payNum(pay, "shipping_fee_platform_discount"), false);
  add("Cofunded shipping discount", payNum(pay, "shipping_fee_cofunded_discount"), false);
  const orig = payNum(pay, "original_total_product_price");
  if (orig && orig !== sale) add("Original item price", orig, false);
  const origShip = payNum(pay, "original_shipping_fee");
  if (origShip && origShip !== shipping) add("Original shipping", origShip, false);
  if (tax) add("Tax, not kept", tax, false);
  const known = new Set(["currency", "sub_total", "shipping_fee", "seller_discount", "platform_discount", "tax", "total_amount", "original_total_product_price", "original_shipping_fee", "product_tax", "shipping_fee_tax", "item_insurance_tax", "shipping_fee_seller_discount", "shipping_fee_platform_discount", "shipping_fee_cofunded_discount"]);
  for (const [k, v] of Object.entries(pay)) {
    if (known.has(k)) continue;
    const n = r2(parseFloat(v) || 0);
    if (n) add(k.replace(/_/g, " "), n, true);
  }
  return { sale, lines, flag: lines.some(l => l.flag) };
}
function ingest(s, list) {
  let changed = false;
  for (const o of list) {
    const pay = o.payment || {};
    const amount = r2(parseFloat(pay[CFG.amountField] ?? pay.total_amount ?? 0) || 0);
    const parts = orderParts(pay);
    const created = (o.create_time || 0) * 1000;
    const status = mapStatus(o.status);
    const ex = s.orders[o.id];
    const buyer = (o.recipient_address && o.recipient_address.name) || o.buyer_email || ("buyer " + String(o.user_id || "").slice(-4));
    const partsJson = JSON.stringify(parts);
    if (!ex) {
      s.orders[o.id] = { id: o.id, buyer, amount, status, raw_status: o.status, created, roundId: roundFor(s, created), parts };
      changed = true;
    } else if (ex.status !== status || ex.amount !== amount || JSON.stringify(ex.parts) !== partsJson) {
      ex.status = status; ex.raw_status = o.status; ex.amount = amount; ex.parts = parts; changed = true;
    }
  }
  return changed;
}

async function poll() {
  const s = cur();
  if (!s || s.end) { lastPollMsg = "no active stream"; return; }
  try {
    const list = CFG.mock ? mockOrders(s) : await fetchOrdersSince(Math.floor(s.start / 1000) - 60);
    const changed = ingest(s, list);
    lastPollOk = Date.now(); lastPollMsg = `ok · ${Object.keys(s.orders).length} orders`;
    if (changed) save();
  } catch (e) {
    lastPollMsg = "error: " + e.message; console.error(lastPollMsg);
  }
  broadcast();
}

// ---------- mock mode: fake orders so you can test without TikTok ----------
const mockBook = {};
function mockOrders(s) {
  const book = mockBook[s.id] || (mockBook[s.id] = []);
  if (Math.random() < 0.6) {
    const n = book.length + 1;
    book.push({ id: "MOCK" + s.id.slice(-4) + n, status: "UNPAID", create_time: Math.floor(Date.now() / 1000),
      payment: { sub_total: String([8, 10, 12, 15, 20, 25, 35][Math.floor(Math.random() * 7)]) },
      recipient_address: { name: ["mike_rips", "cardqueen", "jtcollects", "pokeboi", "lulu.tcg"][n % 5] } });
  }
  for (const o of book) if (o.status === "UNPAID" && Math.random() < 0.5) o.status = Math.random() < 0.15 ? "CANCELLED" : "AWAITING_SHIPMENT";
  return book;
}

// ---------- auth ----------
const PUBLIC_PATHS = new Set(["/login", "/auth/callback", "/auth/code"]);
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const FAIL_WINDOW = 15 * 60 * 1000;
const FAIL_MAX = 5;
const failsByIp = new Map();

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// timingSafeEqual throws if the buffers differ in length, so compare a same-size dummy first.
function timingSafeStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    crypto.timingSafeEqual(ba, Buffer.alloc(ba.length));
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}
function httpsReq(req) {
  const h = req.headers["x-forwarded-proto"];
  const v = Array.isArray(h) ? h[0] : (h || "");
  return String(v).split(",")[0].trim().toLowerCase() === "https";
}
function clientIp(req) {
  const xf = req.headers["x-forwarded-for"];
  const raw = Array.isArray(xf) ? xf[0] : xf;
  if (raw) return String(raw).split(",")[0].trim();
  return req.socket.remoteAddress || "";
}
function recentFails(ip) {
  const now = Date.now();
  const list = (failsByIp.get(ip) || []).filter(t => now - t < FAIL_WINDOW);
  if (list.length) failsByIp.set(ip, list); else failsByIp.delete(ip);
  return list;
}
function cookieVal(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i === -1 || part.slice(0, i).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return ""; }
  }
  return "";
}
function newSession() {
  const exp = String(Date.now() + SESSION_MS);
  const sig = crypto.createHmac("sha256", CFG.sessionSecret).update(exp).digest("hex");
  return exp + "." + sig;
}
function sessionOk(req) {
  const token = cookieVal(req, "bt_session");
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const exp = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", CFG.sessionSecret).update(exp).digest("hex");
  if (!timingSafeStr(sig, expected)) return false;
  const n = Number(exp);
  return Number.isFinite(n) && n > Date.now();
}
function sessionCookie(req, token) {
  const parts = ["bt_session=" + encodeURIComponent(token), "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=" + (SESSION_MS / 1000)];
  if (httpsReq(req)) parts.push("Secure");
  return parts.join("; ");
}
function clearCookie(req) {
  const parts = ["bt_session=", "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (httpsReq(req)) parts.push("Secure");
  return parts.join("; ");
}
function overlayKeyOk(u) {
  if (!CFG.overlayKey) return false;
  return timingSafeStr(u.searchParams.get("key") || "", CFG.overlayKey);
}
function loginHtml(msg) {
  const err = msg ? `<p class="err">${escHtml(msg)}</p>` : "";
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Log in · Break Tracker</title>
<style>
:root{--bg:#0e0f12;--card:#17191e;--c2:#1f2229;--line:#2a2e37;--t:#eef0f4;--dn:#ff5c5c;--acc:#6aa8ff}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--bg);color:var(--t);font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
form{width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px}
h1{font-size:18px;margin:0 0 14px}
.err{color:var(--dn);margin:0 0 12px;font-size:14px}
input,button{width:100%;font:inherit;border-radius:10px;padding:12px}
input{color:var(--t);background:var(--c2);border:1px solid var(--line);margin-bottom:12px}
button{cursor:pointer;font-weight:600;color:#071324;background:var(--acc);border:1px solid var(--acc)}
</style></head><body>
<form method="post" action="/login">
  <h1>🎡 Break Tracker</h1>
  ${err}
  <input type="password" name="password" placeholder="Password" autofocus required autocomplete="current-password">
  <button type="submit">Log in</button>
</form></body></html>`;
}
const readRaw = (req, limit = 8192) => new Promise((resolve, reject) => {
  let b = "";
  req.on("data", c => { b += c; if (b.length > limit) { req.destroy(); reject(new Error("body too large")); } });
  req.on("end", () => resolve(b));
  req.on("error", reject);
});
async function handleLogin(req, res) {
  if (req.method === "GET") {
    if (CFG.password && sessionOk(req)) { res.writeHead(302, { location: "/" }); return res.end(); }
    return send(res, 200, loginHtml(""), "text/html");
  }
  if (req.method !== "POST") return send(res, 405, "method not allowed", "text/plain");
  const ip = clientIp(req);
  let body = "";
  try { body = await readRaw(req); } catch { return send(res, 400, "bad request", "text/plain"); }
  if (!CFG.password) { res.writeHead(302, { location: "/" }); return res.end(); }
  if (recentFails(ip).length >= FAIL_MAX) return send(res, 429, loginHtml("Too many attempts"), "text/html");
  const pw = new URLSearchParams(body).get("password") || "";
  if (!timingSafeStr(pw, CFG.password)) {
    const list = recentFails(ip);
    list.push(Date.now());
    failsByIp.set(ip, list);
    return send(res, 401, loginHtml("Wrong password"), "text/html");
  }
  failsByIp.delete(ip);
  res.writeHead(302, { location: "/", "set-cookie": sessionCookie(req, newSession()) });
  res.end();
}
// Returns true when the request is finished (login, logout, or a rejection).
async function guard(req, res, u) {
  if (u.pathname === "/login") { await handleLogin(req, res); return true; }
  if (req.method === "GET" && u.pathname === "/logout") {
    res.writeHead(302, { "set-cookie": clearCookie(req), location: "/login" });
    res.end();
    return true;
  }
  if (!CFG.password) return false;
  if (PUBLIC_PATHS.has(u.pathname)) return false;
  if ((u.pathname === "/overlay" || u.pathname === "/events") && overlayKeyOk(u)) return false;
  if (sessionOk(req)) return false;
  if (u.pathname === "/events" || u.pathname.startsWith("/api/")) {
    send(res, 401, { error: "unauthorized" });
    return true;
  }
  res.writeHead(302, { location: "/login" });
  res.end();
  return true;
}

// ---------- HTTP ----------
const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};
const readBody = req => new Promise(r => { let b = ""; req.on("data", c => b += c); req.on("end", () => { try { r(JSON.parse(b || "{}")); } catch { r({}); } }); });

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  try {
    if (await guard(req, res, u)) return;
    if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/overlay"))
      return send(res, 200, fs.readFileSync(path.join(ROOT, "public", u.pathname === "/" ? "index.html" : "overlay.html"), "utf8"), "text/html");
    if (u.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write("data: " + JSON.stringify(statePayload()) + "\n\n");
      clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (u.pathname === "/api/state") return send(res, 200, statePayload());

    // --- connect to TikTok ---
    if (u.pathname === "/connect") {
      if (!CFG.serviceId) return send(res, 400, "Set TTS_SERVICE_ID in .env first", "text/plain");
      res.writeHead(302, { location: AUTHORIZE + "?service_id=" + encodeURIComponent(CFG.serviceId) + "&state=" + uid() });
      return res.end();
    }
    if (u.pathname === "/auth/callback" || u.pathname === "/auth/code") {
      const code = u.searchParams.get("code");
      if (!code) return send(res, 200, `<form><p>Paste the auth code from the redirect URL:</p><input name=code size=60><button>Connect</button></form>`, "text/html");
      await exchangeCode(code);
      res.writeHead(302, { location: "/" }); return res.end();
    }

    // --- controls ---
    if (req.method === "POST" && u.pathname.startsWith("/api/")) {
      const b = await readBody(req); const s = cur();
      switch (u.pathname) {
        case "/api/stream/start": startStream(b.name); break;
        case "/api/stream/end": endStream(); break;
        case "/api/stream/select": if (db.streams[b.id]) db.current = b.id; save(); break;
        case "/api/stream/fee": if (s) { s.feePct = Math.max(0, +b.feePct || 0); save(); } break;
        case "/api/round/new": newRound(); break;
        case "/api/round/update": {
          const r = s && s.rounds.find(x => x.id === b.id);
          if (r) { if (b.packs != null) r.packs = Math.max(0, Math.round(+b.packs || 0)); if (b.ppp != null) r.ppp = Math.max(0, +b.ppp || 0); if (b.name != null) r.name = String(b.name).slice(0, 60); save(); }
          break;
        }
        case "/api/round/cost": {
          const r = s && s.rounds.find(x => x.id === b.roundId);
          const c = r && (r.costs || []).find(x => x.id === b.costId);
          if (c) { c.amount = Math.max(0, +b.amount || 0); save(); }
          break;
        }
        case "/api/round/cost/add": {
          const r = s && s.rounds.find(x => x.id === b.roundId);
          const name = String(b.name || "").trim().slice(0, 40);
          if (r && name) { r.costs = r.costs || []; r.costs.push({ id: uid(), name, amount: Math.max(0, +b.amount || 0), preset: false }); save(); }
          break;
        }
        case "/api/round/cost/delete": {
          const r = s && s.rounds.find(x => x.id === b.roundId);
          if (r) { r.costs = (r.costs || []).filter(c => c.preset || c.id !== b.costId); save(); }
          break;
        }
        case "/api/order/move": {
          const o = s && (s.orders[b.id] || s.manual.find(m => m.id === b.id));
          if (o && s.rounds.find(r => r.id === b.roundId)) { o.roundId = b.roundId; save(); }
          break;
        }
        case "/api/manual/add": // backup for off-platform sales
          if (s && +b.amount > 0) { s.manual.push({ id: uid(), buyer: b.buyer || "manual", amount: r2(+b.amount), status: "paid", created: Date.now(), roundId: s.rounds[s.rounds.length - 1].id }); save(); }
          break;
        case "/api/manual/toggle": {
          const m = s && s.manual.find(x => x.id === b.id);
          if (m) { m.status = m.status === "paid" ? "failed" : "paid"; save(); }
          break;
        }
        case "/api/manual/delete": if (s) { s.manual = s.manual.filter(x => x.id !== b.id); save(); } break;
        case "/api/poll": await poll(); break;
        default: return send(res, 404, { error: "unknown" });
      }
      broadcast(); return send(res, 200, { ok: true });
    }
    if (u.pathname === "/api/export.csv") {
      const s = cur(); if (!s) return send(res, 404, "no stream", "text/plain");
      const x = summary(s);
      const rows = [["round", "packs", "price_per_pack", "round_cost", "order_id", "buyer", "amount", "status", "time"]];
      for (const r of x.rounds) {
        if (!r.orders.length) rows.push([r.name, r.packs, r.ppp, r.cost, "", "", "", "", ""]);
        for (const o of r.orders) rows.push([r.name, r.packs, r.ppp, r.cost, o.id, o.buyer, o.amount, o.status, new Date(o.created).toISOString()]);
      }
      const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
      res.writeHead(200, { "content-type": "text/csv", "content-disposition": `attachment; filename="${x.name.replace(/[^\w-]+/g, "_")}.csv"` });
      return res.end(csv);
    }
    send(res, 404, "not found", "text/plain");
  } catch (e) {
    console.error(e); send(res, 500, { error: e.message });
  }
});

server.listen(CFG.port, () => {
  console.log(`\n  Break Tracker → http://localhost:${CFG.port}`);
  console.log(`  OBS overlay   → http://localhost:${CFG.port}/overlay${CFG.password ? "?key=<OVERLAY_KEY>" : ""}`);
  console.log(`  Mode: ${CFG.mock ? "MOCK (fake orders)" : tokens ? "LIVE · " + (tokens.shop_name || "") : "not connected → http://localhost:" + CFG.port + "/connect"}`);
  if (generatedSessionSecret) console.log("  Session secret saved to data/session_secret");
  if (!CFG.password) console.warn("  WARNING: PASSWORD is not set — the app is open (no login).");
  else if (!CFG.overlayKey) console.warn("  WARNING: OVERLAY_KEY is not set — the OBS overlay requires login.");
  console.log("");
});
setInterval(poll, CFG.pollSec * 1000);
