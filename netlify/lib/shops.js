// Shop links: an antique mall owner tries the app free and passes one link to vendors.
//   pricethisthing.com/?shop=<id>
// - Owner (signs in with the shop's owner email): 25 free valuations per 30 days while the trial runs.
// - Vendors: 3 free valuations each after signing in. Open to every vendor in the shop.
//   200 is only a safety stop in case a link gets passed around in public; after it, people get
//   the normal free valuations.
// - The trial runs 60 days from the first sign-in through the link. An unused link expires 60 days after it's made.
// - A vendor who first came through the link and later pays earns the shop a flat share:
//   $1.50 a month (Basic), $2.00 a month (Pro), first 12 monthly payments; $0.75 per 10-Pack.
//
// Blobs store "shops":
//   s_<shop>                  the shop itself
//   v_<shop>/<person>         one vendor who signed in through the link { joined, trial }
//   t_<shop>/<person>         one vendor counted toward the safety stop
//   ou_<shop>/<n>/<mark>      one owner valuation in the trial's nth 30 days
//   pay_<shop>/<payment id>   one vendor payment that earned the shop a share
//   out_<shop>/<time>         one payment Karl made to the shop
//   flag_<shop>/<charge id>   a refund that needs a look before paying the shop
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

export const VENDOR_FREE = 3;
export const OWNER_MONTH = 25;
export const TRIAL_DAYS = 60;
export const VENDOR_CAP = 200;
export const SHARE_MONTHS = 12;
export const MIN_PAYOUT = 1000; // cents
const PERIOD_MS = 30 * 86400000;
// What the shop earns and the regular price it's based on, in cents. No share on discounted payments.
const SHARE = { basic: { cents: 150, price: 999 }, pro: { cents: 200, price: 1499 }, pack10: { cents: 75, price: 499 } };

const store = () => getStore({ name: "shops", consistency: "strong" });
export const cleanShop = (id) => String(id || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60);
const read = async (k) => { try { return (await store().get(k, { type: "json" })) || null; } catch { return null; } };
export const keys = async (prefix) => (await store().list({ prefix })).blobs.map((b) => b.key);
export const person = (email) => crypto.createHash("sha256").update("shop:" + email).digest("hex").slice(0, 20);

export async function getShop(id) {
  const k = cleanShop(id);
  return k ? await read("s_" + k) : null;
}
export const saveShop = (shop) => store().setJSON("s_" + shop.id, shop);

// "ready" = nobody has signed in yet, "running", "ended", or "closed" (turned off by Karl).
export function shopPhase(shop, now = Date.now()) {
  if (!shop || shop.closed) return "closed";
  const len = (shop.days || TRIAL_DAYS) * 86400000;
  if (!shop.startedAt) return now - Date.parse(shop.created) > len ? "ended" : "ready";
  return now - Date.parse(shop.startedAt) > len ? "ended" : "running";
}
export const trialOpen = (shop) => ["ready", "running"].includes(shopPhase(shop));
export const trialEnds = (shop) => (shop.startedAt ? new Date(Date.parse(shop.startedAt) + (shop.days || TRIAL_DAYS) * 86400000).toISOString() : null);
export const vendorsIn = async (shop) => (await keys(`t_${shop.id}/`)).length;
export const roomLeft = async (shop) => trialOpen(shop) && (await vendorsIn(shop)) < (shop.cap || VENDOR_CAP);
export const isOwner = (shop, email) => !!(shop && email && shop.ownerEmail && shop.ownerEmail === email);

const ownerPeriod = (shop) => (shop.startedAt ? Math.floor((Date.now() - Date.parse(shop.startedAt)) / PERIOD_MS) : 0);
export async function ownerStatus(shop) {
  const n = ownerPeriod(shop);
  const used = (await keys(`ou_${shop.id}/${n}/`)).length;
  const next = shop.startedAt ? Date.parse(shop.startedAt) + (n + 1) * PERIOD_MS : 0;
  const ends = trialEnds(shop);
  return { left: Math.max(0, OWNER_MONTH - used), next: next && ends && next < Date.parse(ends) ? new Date(next).toISOString() : null, ends };
}
export const newOwnerMark = (shop) => `ou_${shop.id}/${ownerPeriod(shop)}/${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;
export const markOwner = (k, add) => (add ? store().setJSON(k, 1) : store().delete(k));

// First sign-in through the link. Returns the fields to save on the account.
export async function join(shop, email, acct) {
  const now = new Date().toISOString();
  const owner = isOwner(shop, email);
  const trial = !owner && (await roomLeft(shop));
  if ((owner || trial) && shopPhase(shop) === "ready") await saveShop({ ...shop, startedAt: now });
  if (owner) return { shopOwner: shop.id };
  const p = person(email);
  await store().setJSON(`v_${shop.id}/${p}`, { joined: now, trial });
  if (trial) await store().setJSON(`t_${shop.id}/${p}`, 1);
  // The shop only earns a share on people who had never paid before they came through the link.
  return { shop: { id: shop.id, joined: now, trial, used: 0, share: !acct.customerId } };
}

// A vendor paid. id = Stripe invoice or checkout id, so each payment counts once.
export async function recordShare(email, acct, { kind, id, amount, pi }) {
  const s = acct && acct.shop;
  const rate = SHARE[kind];
  if (!s || !s.share || !rate || !id || !(amount >= rate.price)) return;
  const k = `pay_${s.id}/${id}`;
  if (await read(k)) return;
  const who = person(email);
  if (kind !== "pack10") {
    const earlier = (await Promise.all((await keys(`pay_${s.id}/`)).map(read))).filter((r) => r && r.who === who && r.kind !== "pack10");
    if (earlier.length >= SHARE_MONTHS) return;
  }
  await store().setJSON(k, { who, kind, amount, share: rate.cents, pi: pi || null, at: new Date().toISOString() });
}

// A payment was refunded: take the share back. If it can't be matched, flag it for Karl.
export async function reverseShare(acct, { chargeId, pi, invoice, full }) {
  const s = acct && acct.shop;
  if (!s || !s.share) return;
  const ks = await keys(`pay_${s.id}/`);
  let k = invoice && ks.find((x) => x === `pay_${s.id}/${invoice}`);
  if (!k && pi) for (const x of ks) { const r = await read(x); if (r && r.pi === pi) { k = x; break; } }
  if (k && full) { const r = await read(k); await store().setJSON(k, { ...r, refunded: true, share: 0 }); return; }
  await store().setJSON(`flag_${s.id}/${chargeId}`, { at: new Date().toISOString(), payment: k || null, full: !!full });
}

export async function report(shop) {
  const [vs, ts, pays, outs, flags, used] = await Promise.all([
    keys(`v_${shop.id}/`), keys(`t_${shop.id}/`),
    keys(`pay_${shop.id}/`).then((a) => Promise.all(a.map(read))), keys(`out_${shop.id}/`).then((a) => Promise.all(a.map(read))),
    keys(`flag_${shop.id}/`), keys(`ou_${shop.id}/`),
  ]);
  const good = pays.filter((p) => p && !p.refunded);
  const earned = good.reduce((n, p) => n + p.share, 0);
  const paid = outs.filter(Boolean).reduce((n, p) => n + p.cents, 0);
  return {
    ...shop, phase: shopPhase(shop), ends: trialEnds(shop), vendors: vs.length, trialVendors: ts.length,
    ownerUsed: used.length, payers: new Set(good.map((p) => p.who)).size, payments: good.length,
    earned, paid, owed: earned - paid, payable: earned - paid >= MIN_PAYOUT, flags: flags.length,
  };
}
export async function listShops() {
  const all = (await Promise.all((await keys("s_")).map(read))).filter(Boolean);
  return Promise.all(all.sort((a, b) => String(b.created).localeCompare(a.created)).map(report));
}
export const recordPayout = (shop, cents) => store().setJSON(`out_${shop.id}/${Date.now()}`, { cents, at: new Date().toISOString() });
