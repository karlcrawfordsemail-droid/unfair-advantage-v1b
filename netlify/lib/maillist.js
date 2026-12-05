// The opt-in mailing list: only people who ticked "Also send me occasional
// pricing tips and offers". Stores the email, where it came from, the exact
// wording they agreed to, and when.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

export const CONSENT_TEXT = "Also send me occasional pricing tips and offers. Unsubscribe anytime.";

export async function addToList(email, source) {
  const store = getStore({ name: "mail-list", consistency: "strong" });
  const key = keyFor(email);
  let prev = null;
  try { prev = await store.get(key, { type: "json" }); } catch { prev = null; }
  if (prev && !prev.unsubscribed) return;
  await store.setJSON(key, { email, source, consent: CONSENT_TEXT, consentAt: new Date().toISOString(), unsubscribed: false });
  console.log(`[LIST] added from ${source}`);
}

function secret() {
  return process.env.UNSUB_SECRET || process.env.RESEND_API_KEY || "ptt";
}
function keyFor(email) {
  return "m_" + crypto.createHash("sha256").update(email).digest("hex").slice(0, 32);
}
// A signed token so only the person with the email link can unsubscribe that address.
export function unsubToken(email) {
  return crypto.createHmac("sha256", secret()).update(String(email).toLowerCase()).digest("hex").slice(0, 32);
}
export function unsubLink(email) {
  return `https://pricethisthing.com/.netlify/functions/unsubscribe?e=${encodeURIComponent(email)}&t=${unsubToken(email)}`;
}
export async function unsubscribe(email) {
  const store = getStore({ name: "mail-list", consistency: "strong" });
  const key = keyFor(email);
  let prev = null;
  try { prev = await store.get(key, { type: "json" }); } catch { prev = null; }
  await store.setJSON(key, { ...(prev || { email }), unsubscribed: true, unsubscribedAt: new Date().toISOString() });
  console.log("[LIST] unsubscribed");
}

export async function listAll() {
  const store = getStore({ name: "mail-list", consistency: "strong" });
  const { blobs } = await store.list({ prefix: "m_" });
  const out = [];
  for (const b of blobs) {
    try { const r = await store.get(b.key, { type: "json" }); if (r) out.push(r); } catch { /* skip */ }
  }
  return out;
}
