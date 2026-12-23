// Safeguards on free use, and the daily cost alert.
//
// Each count is one small Blobs entry per valuation, counted by listing them,
// so two valuations at the same moment can't overwrite each other's count.
//   fd_<day>/<mark>          one free valuation that day, from anybody
//   fc_<connection>/<time>_<mark>   one free valuation from that connection
//   sd_<day>/<mark>          one free valuation that day through a shop link (own limit, not in the 100)
//   sp_<day>/<job>_<n>_<micros>  what one run cost, in millionths of a dollar
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import { notifyOwner } from "./notify.js";

const num = (v, d) => { const n = parseFloat(v); return n > 0 ? n : d; };
export const freeDailyMax = () => num(process.env.FREE_DAILY_MAX, 100);      // all visitors together
export const freePerConnection = () => num(process.env.FREE_PER_CONNECTION, 5); // per connection, 30 days
export const shopDailyMax = () => num(process.env.SHOP_DAILY_MAX, 50);       // all shop links together
export const costAlertUsd = () => num(process.env.COST_ALERT_USD, 5);        // per day
const CONNECTION_DAYS = 30;

const store = () => getStore({ name: "limits", consistency: "strong" });
export const easternDay = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

// A one-way code for the visitor's internet connection. The address itself is
// never stored. IPv6 homes get a block of addresses, so only the block counts.
export function connectionId(req, context) {
  const ip = String((context && context.ip) || req.headers.get("x-nf-client-connection-ip") || "").trim().toLowerCase();
  if (!ip) return "";
  let net = ip.replace(/^::ffff:/, "");
  if (net.includes(":")) {
    const [head, tail] = net.split("::");
    const h = head ? head.split(":") : [];
    const t = tail ? tail.split(":") : [];
    const full = net.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
    net = full.slice(0, 4).map((x) => parseInt(x || "0", 16).toString(16)).join(":");
  }
  const secret = process.env.UNSUB_SECRET || process.env.RESEND_API_KEY || "ptt";
  return crypto.createHmac("sha256", secret).update("conn:" + net).digest("hex").slice(0, 24);
}

async function keys(prefix) {
  const { blobs } = await store().list({ prefix });
  return blobs.map((b) => b.key);
}

export async function freeUsedToday() {
  return (await keys(`fd_${easternDay()}/`)).length;
}
export async function freeUsedByConnection(conn) {
  if (!conn) return 0;
  const cutoff = Date.now() - CONNECTION_DAYS * 86400000;
  let n = 0;
  for (const k of await keys(`fc_${conn}/`)) {
    if (parseInt(k.split("/")[1], 10) > cutoff) n++;
    else await store().delete(k).catch(() => {});
  }
  return n;
}

export const newFreeMark = (conn) => ({ day: easternDay(), conn: conn || "", mark: Date.now() + "_" + crypto.randomBytes(5).toString("hex") });
// add = a free valuation was used; !add = it was given back.
export async function markFree(m, add) {
  if (!m || !m.mark) return;
  const ks = [`fd_${m.day}/${m.mark}`, ...(m.conn ? [`fc_${m.conn}/${m.mark}`] : [])];
  await Promise.all(ks.map((k) => (add ? store().setJSON(k, 1) : store().delete(k))));
}

export const shopUsedToday = async () => (await keys(`sd_${easternDay()}/`)).length;
export const newShopMark = () => `sd_${easternDay()}/${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;
export const markShop = (k, add) => (add ? store().setJSON(k, 1) : store().delete(k));

async function alertOnce(key, what) {
  const k = `al_${easternDay()}/${key}`;
  if ((await keys(k)).length) return;
  await store().setJSON(k, 1);
  await notifyOwner(what);
}
export async function alertFreeFull() {
  try { await alertOnce("free", `free valuations hit today's limit of ${freeDailyMax()}. They start again at midnight Eastern`); } catch { /* never block a valuation */ }
}

export async function alertShopFull() {
  try { await alertOnce("shop", `shop links hit today's limit of ${shopDailyMax()} free valuations. They start again at midnight Eastern`); } catch { /* never block a valuation */ }
}

// Adds one run's cost to the day and emails the owner once when the day passes the limit.
export async function recordCost(jobId, usd) {
  try {
    if (!(usd > 0)) return;
    const day = easternDay();
    const id = String(jobId).replace(/[^a-zA-Z0-9]/g, "").slice(-30);
    await store().setJSON(`sp_${day}/${id}_${crypto.randomBytes(3).toString("hex")}_${Math.round(usd * 1e6)}`, 1);
    const all = await keys(`sp_${day}/`);
    const total = all.reduce((s, k) => s + (parseInt(k.split("_").pop(), 10) || 0), 0) / 1e6;
    if (total >= costAlertUsd()) {
      const free = await freeUsedToday();
      await alertOnce("cost", `the app has cost $${total.toFixed(2)} so far today (${all.length} runs, ${free} free valuations). Alert is set at $${costAlertUsd().toFixed(2)}`);
    }
  } catch { /* never block a valuation */ }
}
