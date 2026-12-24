// Shared rules for who may run a valuation, used by usage.js (check/consume)
// and start-valuation-background.js (enforces the ticket).
//
// Order of checks:
//   1. Personal unlimited key (UA_UNLIMITED_KEYS)           -> unlimited
//   2. Whitelisted device id (UA_UNLIMITED_DEVICES)         -> unlimited
//   3. Family key (UA_FAMILY_KEYS)                          -> 20 per key
//   3b. Shared family link (UA_FAMILY_SHARED_KEYS)          -> sign in with email,
//       then 20 per email; at most UA_FAMILY_SHARED_CAP people (default 25)
//       per link. Past the cap, people get the normal free valuations.
//   3c. Shop link (?shop=..., rules in shops.js)         -> sign in with email; owner 25 per
//       30 days, vendors 3 each. Never overrides 1-3b or a subscription.
//   4. Signed-in subscriber (Basic 25 / Pro 50 per billing month),
//      then any 10-Pack credits once the month's are used
//   5. Signed-in, not subscribed                            -> 3 free in all per email,
//                                                              counting any used on this device
//                                                              before signing in, then 10-Packs
//   6. Not signed in                                        -> 2 free per device
// Free valuations also have two limits (limits.js): 5 per internet connection
// in 30 days without an email (after that, the email comes first), and 100 a
// day from all visitors together. Paid and family use is never blocked by these.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import { freeDailyMax, freePerConnection, freeUsedToday, freeUsedByConnection, newFreeMark, markFree, alertFreeFull, shopDailyMax, shopUsedToday, newShopMark, markShop, alertShopFull } from "./limits.js";
import { VENDOR_FREE, OWNER_MONTH, getShop, cleanShop, trialOpen, roomLeft, isOwner, ownerStatus, newOwnerMark, markOwner, join } from "./shops.js";

export const ANON_FREE = 2;        // no sign-in
export const FREE_TOTAL = 3;       // in all, once an email is entered
// Free valuations this email still has. Ones used on a device before signing in count too.
const emailFreeLeft = (r) => Math.max(0, FREE_TOTAL - (r.acct.freeUsed || 0) - Math.max(r.devUsed || 0, r.acct.anonUsed || 0));
export const FAMILY_LIMIT = 20;
const familySharedCap = () => { const n = parseInt(process.env.UA_FAMILY_SHARED_CAP, 10); return n > 0 ? n : 25; };
const memberHash = (email) => crypto.createHash("sha256").update("fam:" + email).digest("hex").slice(0, 16);
export const BASIC_LIMIT = 25;     // per billing month
export const PRO_LIMIT = 50;       // per billing month
export const PACK_SIZE = 10;
export const PACK_DAYS = 365;      // a 10-Pack is good for 12 months
export const REFUND_DAYS = 14;     // an unused 10-Pack can be refunded for 14 days
export const planLimit = (plan) => (plan === "pro" ? PRO_LIMIT : BASIC_LIMIT);
export function planFromPrice(priceId) {
  if (priceId && process.env.STRIPE_PRICE_PRO && priceId === process.env.STRIPE_PRICE_PRO) return "pro";
  return "basic";
}
// Unexpired 10-Packs with valuations left, soonest to expire first.
export function livePacks(acct) {
  const now = Date.now();
  return ((acct && acct.packs) || [])
    .filter((p) => p && !p.refunded && p.total - (p.used || 0) > 0 && Date.parse(p.expires) > now)
    .sort((a, b) => Date.parse(a.expires) - Date.parse(b.expires));
}
// 10-Packs the person can refund themselves: none used, bought in the last 14 days.
export function refundablePacks(acct) {
  const cutoff = Date.now() - REFUND_DAYS * 86400000;
  return ((acct && acct.packs) || []).filter((p) => p && !p.refunded && !(p.used > 0) && Date.parse(p.bought) > cutoff);
}
export const packLeft = (acct) => livePacks(acct).reduce((n, p) => n + (p.total - (p.used || 0)), 0);
const TICKET_MAX_USES = 2;         // original start + one automatic retry
const TICKET_TTL_MS = 30 * 60 * 1000;

const list = (v, clean) => String(v || "").split(",").map(clean).filter(Boolean);
const cleanKey = (k) => String(k || "").trim().toLowerCase();
export function cleanDeviceId(id) {
  return String(id || "").trim().replace(/^dev_/, "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}
export function cleanEmail(e) {
  const s = String(e || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200 ? s : "";
}
export const accountKey = (email) => "a_" + email.replace(/[^a-z0-9@._+-]/g, "");
export const hashCode = (email, code) => crypto.createHash("sha256").update(email + ":" + code).digest("hex");
export const customerKey = (cid) => "c_" + String(cid).replace(/[^a-zA-Z0-9_]/g, "");

export async function getJSON(store, key) {
  try { return (await store.get(key, { type: "json" })) || null; } catch { return null; }
}

export async function emailFromToken(token) {
  if (!token || typeof token !== "string" || token.length > 128) return "";
  const s = await getJSON(getStore({ name: "sessions", consistency: "strong" }), "s_" + token.replace(/[^a-f0-9]/g, ""));
  return s && s.email ? s.email : "";
}

// True when this signed-in email may buy at the family price: the key is a
// per-person family key, or a shared family link this email has joined.
export async function familyPriceFor(key, email) {
  const k = cleanKey(key);
  if (!k || !email) return false;
  if (list(process.env.UA_FAMILY_KEYS, cleanKey).includes(k)) return true;
  if (!list(process.env.UA_FAMILY_SHARED_KEYS, cleanKey).includes(k)) return false;
  const rec = (await getJSON(getStore({ name: "usage", consistency: "strong" }), "fshared_" + k)) || {};
  const members = Array.isArray(rec.members) ? rec.members : [];
  if (members.includes(memberHash(email))) return true;
  return members.length < familySharedCap(); // room left on the link: they'd be let in anyway
}

export function subscriptionActive(acct) {
  if (!acct || !acct.subscriptionId) return false;
  return ["active", "trialing", "past_due"].includes(acct.status);
}

// Works out the person's situation. Does not change anything.
export async function resolve({ deviceId, key, token, conn, shop: shopParam }) {
  const k = cleanKey(key);
  const dev = cleanDeviceId(deviceId);
  if (k && list(process.env.UA_UNLIMITED_KEYS, cleanKey).includes(k)) return { mode: "unlimited", key: k, dev };
  if (dev && list(process.env.UA_UNLIMITED_DEVICES, cleanDeviceId).includes(dev)) return { mode: "unlimited", dev };
  if (k && list(process.env.UA_FAMILY_KEYS, cleanKey).includes(k)) {
    // A family member who later subscribes (at the family price) counts as a subscriber.
    const fEmail = await emailFromToken(token);
    if (fEmail) {
      const fAcct = (await getJSON(getStore({ name: "accounts", consistency: "strong" }), accountKey(fEmail))) || { email: fEmail };
      if (subscriptionActive(fAcct)) return { mode: "subscriber", email: fEmail, acct: fAcct, dev, devUsed: ANON_FREE, familyKey: k };
    }
    return { mode: "family", key: k, dev, familyKey: k, ...(fEmail ? { email: fEmail } : {}) };
  }

  const usage = getStore({ name: "usage", consistency: "strong" });
  const devRec = dev ? await getJSON(usage, "dev_" + dev) : null;
  const devUsed = !dev ? ANON_FREE : devRec && typeof devRec.used === "number" ? devRec.used : 0;
  const email = await emailFromToken(token);
  const shared = k && list(process.env.UA_FAMILY_SHARED_KEYS, cleanKey).includes(k) ? k : "";
  const linkShop = !shared && cleanShop(shopParam) ? await getShop(shopParam) : null;
  if (linkShop && !email && (await roomLeft(linkShop))) return { mode: "shop_signin", shop: linkShop, dev, devRec, devUsed };
  if (shared && !email) return { mode: "family_signin", key: shared, dev, devRec, devUsed };
  if (email) {
    const acct = (await getJSON(getStore({ name: "accounts", consistency: "strong" }), accountKey(email))) || { email };
    if (subscriptionActive(acct)) return { mode: "subscriber", email, acct, dev, devRec, devUsed, ...(shared ? { familyKey: shared } : {}) };
    if (shared) {
      const m = memberHash(email);
      const rec = (await getJSON(usage, "fshared_" + shared)) || {};
      const members = Array.isArray(rec.members) ? rec.members : [];
      if (members.includes(m) || members.length < familySharedCap()) {
        return { mode: "family", key: shared, familyKey: shared, famId: shared + "-m-" + m, member: m, sharedNew: !members.includes(m), email, dev };
      }
      // Link is full: this person gets the normal free valuations.
    }
    // Shop links. The first shop a person signs in through is the one that counts.
    const known = acct.shopOwner || (acct.shop && acct.shop.id);
    const shop = known ? (linkShop && linkShop.id === known ? linkShop : await getShop(known)) : linkShop;
    const joinable = !known && shop && !shop.closed ? shop : null;
    if (shop && trialOpen(shop)) {
      // Also covers an owner who first signed in with another email that Karl then saved for the shop.
      if (isOwner(shop, email)) return { mode: "shop_owner", shop, email, acct, dev, joinable };
      const s = acct.shop;
      if (known ? !!(s && s.trial && (s.used || 0) < VENDOR_FREE) : await roomLeft(shop)) return { mode: "shop_vendor", shop, email, acct, dev, joinable };
    }
    return { mode: "free_email", joinable, email, acct, dev, devRec, devUsed: dev ? devUsed : 0, conn };
  }
  return { mode: "anon", dev, devRec, devUsed, conn };
}

// First sign-in through a shop link: remember the shop on the account.
export async function joinShop(r) {
  if (!r.joinable || !r.email) return false;
  const accounts = getStore({ name: "accounts", consistency: "strong" });
  const k = accountKey(r.email);
  const acct = (await getJSON(accounts, k)) || { email: r.email, created: new Date().toISOString(), freeUsed: 0 };
  if (acct.shop || acct.shopOwner) return true;
  await accounts.setJSON(k, { ...acct, ...(await join(r.joinable, r.email, acct)) });
  return true;
}

// Plain summary for the screen.
export async function summarize(r) {
  const out = { mode: r.mode, email: r.email || "", allowed: true, remaining: null, limit: null, needs: null };
  if (r.familyKey) out.familyPrice = true; // checkout applies the family discount (account.js)
  if (r.mode === "unlimited") { out.unlimited = true; return out; }
  if (r.mode === "family_signin") {
    // Shared family link, not signed in yet: sign in first to get your own 20.
    out.allowed = false; out.remaining = 0; out.limit = FAMILY_LIMIT; out.needs = "signin"; out.familyInvite = true;
    return out;
  }
  if (r.mode === "family") {
    const f = await getJSON(getStore({ name: "usage", consistency: "strong" }), "family_" + (r.famId || r.key).replace(/[^a-z0-9_-]/g, "").slice(0, 64));
    const used = f && typeof f.used === "number" ? f.used : 0;
    out.family = true; out.limit = FAMILY_LIMIT; out.remaining = Math.max(0, FAMILY_LIMIT - used);
    if (!out.remaining) { out.allowed = false; out.needs = "family_done"; }
    return out;
  }
  if (r.mode === "shop_signin") {
    out.allowed = false; out.remaining = 0; out.limit = VENDOR_FREE; out.needs = "signin"; out.shopInvite = true; out.shopName = r.shop.name;
    return out;
  }
  if (r.mode === "shop_owner" || r.mode === "shop_vendor") {
    out.shopName = r.shop.name;
    out.packLeft = packLeft(r.acct);
    out.refundable = refundablePacks(r.acct).map((p) => ({ id: p.id, bought: p.bought }));
    out.hasCustomer = !!r.acct.customerId;
    if (r.mode === "shop_owner") {
      const o = await ownerStatus(r.shop);
      out.limit = OWNER_MONTH; out.freeLeft = o.left; out.next = o.next; out.ends = o.ends;
    } else {
      out.limit = VENDOR_FREE; out.freeLeft = Math.max(0, VENDOR_FREE - ((r.acct.shop && r.acct.shop.used) || 0));
    }
    out.remaining = out.freeLeft + out.packLeft;
    if (!out.remaining) { out.allowed = false; out.needs = r.mode === "shop_owner" ? "owner_done" : "subscribe"; }
    else if ((await shopUsedToday()) >= shopDailyMax()) {
      out.shopFull = true; // today's limit for shop links: only paid 10-Pack credits can be used
      if (!out.packLeft) { out.allowed = false; out.needs = "free_full"; }
    }
    return out;
  }
  if (r.mode === "subscriber") {
    const used = r.acct.periodUsed || 0;
    out.plan = r.acct.plan === "pro" ? "pro" : "basic";
    out.limit = planLimit(out.plan);
    out.monthLeft = Math.max(0, out.limit - used);
    out.packLeft = packLeft(r.acct);
    out.refundable = refundablePacks(r.acct).map((p) => ({ id: p.id, bought: p.bought }));
    out.remaining = out.monthLeft + out.packLeft;
    out.periodEnd = r.acct.periodEnd || null;
    out.cancelAtPeriodEnd = !!r.acct.cancelAtPeriodEnd;
    if (!out.remaining) { out.allowed = false; out.needs = "month_done"; }
    return out;
  }
  if (r.mode === "free_email") {
    out.packLeft = packLeft(r.acct);
    out.refundable = refundablePacks(r.acct).map((p) => ({ id: p.id, bought: p.bought }));
    out.freeLeft = emailFreeLeft(r);
    out.remaining = out.freeLeft + out.packLeft;
    out.hasCustomer = !!r.acct.customerId;
    if (!out.remaining) { out.allowed = false; out.needs = "subscribe"; }
    else if (!out.packLeft && (await freeUsedToday()) >= freeDailyMax()) { out.allowed = false; out.needs = "free_full"; }
    return out;
  }
  const [connUsed, today] = await Promise.all([freeUsedByConnection(r.conn), freeUsedToday()]);
  out.remaining = Math.max(0, Math.min(ANON_FREE - r.devUsed, freePerConnection() - connUsed));
  out.withEmail = Math.max(0, FREE_TOTAL - r.devUsed); // free ones left in all, once they enter an email
  if (!out.remaining) { out.allowed = false; out.needs = "signin"; }
  else if (today >= freeDailyMax()) { out.allowed = false; out.needs = "free_full"; }
  return out;
}

// Where one valuation is counted, so a failed one can be given back.
async function adjust(bucket, id, delta) {
  const now = new Date().toISOString();
  const usage = getStore({ name: "usage", consistency: "strong" });
  const accounts = getStore({ name: "accounts", consistency: "strong" });
  const bump = (n) => Math.max(0, (n || 0) + delta);
  if (id.free) await markFree(id.free, delta > 0);
  if (id.shopDay) await markShop(id.shopDay, delta > 0);
  if (id.ownerMark) await markOwner(id.ownerMark, delta > 0);
  if (bucket === "key" || bucket === "family") {
    const k = (bucket === "key" ? "key_" : "family_") + id.key.replace(/[^a-z0-9_-]/g, "").slice(0, 64);
    const r = (await getJSON(usage, k)) || {};
    await usage.setJSON(k, { ...r, used: bump(r.used), at: now });
  } else if (bucket === "dev" || bucket === "unlimdev") {
    const k = "dev_" + id.dev;
    const r = (await getJSON(usage, k)) || {};
    await usage.setJSON(k, { ...r, used: bump(r.used), at: now, ...(bucket === "unlimdev" ? { unlimitedDevice: true } : {}) });
  } else if (bucket === "shop") {
    // Counts as this email's free valuations too, so nobody gets a second set later.
    const k = accountKey(id.email);
    const r = (await getJSON(accounts, k)) || { email: id.email };
    await accounts.setJSON(k, { ...r, shop: { ...(r.shop || {}), used: bump(r.shop && r.shop.used) }, freeUsed: bump(r.freeUsed), lastValuation: now });
  } else if (bucket === "pack") {
    const k = accountKey(id.email);
    const r = (await getJSON(accounts, k)) || { email: id.email };
    const packs = (r.packs || []).map((p) => (p.id === id.packId ? { ...p, used: bump(p.used) } : p));
    await accounts.setJSON(k, { ...r, packs, lastValuation: now });
  } else if (bucket === "period" || bucket === "free") {
    const k = accountKey(id.email);
    const r = (await getJSON(accounts, k)) || { email: id.email };
    const field = bucket === "period" ? "periodUsed" : "freeUsed";
    const anonUsed = bucket === "free" ? { anonUsed: Math.max(r.anonUsed || 0, id.anonUsed || 0) } : {};
    await accounts.setJSON(k, { ...r, ...anonUsed, [field]: bump(r[field]), lastValuation: now });
  }
}

// Uses one valuation and returns a ticket the valuation function will accept.
export async function consume(r) {
  const s = await summarize(r);
  if (!s.allowed) { if (s.needs === "free_full") await (s.shopFull ? alertShopFull() : alertFreeFull()); return s; }
  let bucket;
  if (r.mode === "unlimited") bucket = r.key ? "key" : "unlimdev";
  else if (r.mode === "family") bucket = "family";
  else if (r.mode === "subscriber") bucket = s.monthLeft > 0 ? "period" : "pack";
  else if (r.shop) bucket = s.freeLeft > 0 && !s.shopFull ? (r.mode === "shop_owner" ? "shopowner" : "shop") : "pack";
  else if (r.mode === "free_email" && s.freeLeft > 0) bucket = "free";
  else if (r.mode === "free_email") bucket = "pack";
  else bucket = "dev"; // not signed in
  const id = { key: (r.mode === "family" && r.famId) || r.key || "", dev: r.dev || "", email: r.email || "" };
  if (r.mode === "family" && r.sharedNew) {
    // First valuation through the shared family link: add this person to the link's list.
    const usage = getStore({ name: "usage", consistency: "strong" });
    const rec = (await getJSON(usage, "fshared_" + r.key)) || {};
    const members = Array.isArray(rec.members) ? rec.members : [];
    if (!members.includes(r.member)) await usage.setJSON("fshared_" + r.key, { ...rec, members: [...members, r.member], at: new Date().toISOString() });
  }
  if (bucket === "pack") id.packId = livePacks(r.acct)[0].id;
  if (r.mode === "anon" || bucket === "free") id.free = newFreeMark(r.conn);
  if (bucket === "shop" || bucket === "shopowner") id.shopDay = newShopMark();
  if (bucket === "shopowner") id.ownerMark = newOwnerMark(r.shop);
  if (bucket === "free") id.anonUsed = r.devUsed || 0;
  await adjust(bucket, id, +1);
  if (r.mode !== "unlimited") s.remaining -= 1;
  if (bucket === "period") s.monthLeft -= 1;
  if (bucket === "pack") s.packLeft -= 1;
  if (bucket === "free" || bucket === "shop" || bucket === "shopowner") s.freeLeft -= 1;
  if (r.mode === "anon") s.withEmail -= 1;

  const ticket = crypto.randomBytes(16).toString("hex");
  await getStore({ name: "tickets", consistency: "strong" }).setJSON("t_" + ticket, { created: Date.now(), uses: 0, mode: r.mode, bucket, id, charged: true });
  s.ticket = ticket;
  if (s.remaining === 0 && s.mode !== "unlimited") {
    s.needsNext = s.mode === "anon" ? "signin" : s.mode === "free_email" || s.mode === "shop_vendor" ? "subscribe" : s.mode === "shop_owner" ? "owner_done" : s.mode === "family" ? "family_done" : "month_done";
  }
  return s;
}

// Called by the valuation function. New jobs need a valid ticket; answers to a
// clarifying question reuse the job that was already approved.
export async function authorizeJob({ jobId, ticket, isResume }) {
  const tickets = getStore({ name: "tickets", consistency: "strong" });
  const jobKey = "j_" + String(jobId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 100);
  if (isResume && (await getJSON(tickets, jobKey))) return true;
  if (!ticket || typeof ticket !== "string") return false;
  const tKey = "t_" + ticket.replace(/[^a-f0-9]/g, "");
  const t = await getJSON(tickets, tKey);
  if (!t || Date.now() - t.created > TICKET_TTL_MS || t.uses >= TICKET_MAX_USES) return false;
  await tickets.setJSON(tKey, { ...t, uses: t.uses + 1 });
  await tickets.setJSON(jobKey, { at: Date.now(), ticket: tKey });
  return true;
}

// Gives back a ticket that never started a job (photo upload failed, etc.).
// A ticket that started any job is settled by the job instead.
export async function releaseTicket(ticket) {
  if (!ticket || typeof ticket !== "string") return;
  const tickets = getStore({ name: "tickets", consistency: "strong" });
  const tKey = "t_" + ticket.replace(/[^a-f0-9]/g, "");
  const t = await getJSON(tickets, tKey);
  if (!t || t.uses > 0 || !t.charged) return;
  await adjust(t.bucket, t.id, -1);
  await tickets.setJSON(tKey, { ...t, charged: false, uses: TICKET_MAX_USES }); // can't be used afterward
}

// Called when a job ends. A failed job gives the valuation back; a job that
// delivers a price keeps it counted. Each ticket counts at most once, so an
// error followed by a successful automatic retry counts one valuation.
// Every failure is logged in the Blobs "failures" store.
export async function settleJob(jobId, outcome, detail) {
  try {
    const tickets = getStore({ name: "tickets", consistency: "strong" });
    const j = await getJSON(tickets, "j_" + String(jobId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 100));
    const t = j && j.ticket ? await getJSON(tickets, j.ticket) : null;
    if (outcome !== "success") {
      await getStore({ name: "failures", consistency: "strong" }).setJSON("f_" + Date.now() + "_" + String(jobId).slice(-8), {
        at: new Date().toISOString(), jobId, outcome, detail: String(detail || "").slice(0, 500),
        mode: t ? t.mode : "", email: t && t.id ? t.id.email : "",
      });
    }
    if (!t) return;
    if (outcome === "success" && !t.charged) {
      await adjust(t.bucket, t.id, +1);
      await tickets.setJSON(j.ticket, { ...t, charged: true });
    } else if (outcome !== "success" && t.charged) {
      await adjust(t.bucket, t.id, -1);
      await tickets.setJSON(j.ticket, { ...t, charged: false });
    }
  } catch { /* never let accounting break the valuation */ }
}
