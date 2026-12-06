// "Not ready yet? Get a reminder" — saves one reminder email to send later.
// POST { email, sendAt? } -> { ok: true, when }  or  { error }
// sendAt (ms) is the time the visitor picked; must be 30 min to 14 days from now.
// The email goes out once, the next morning at 10 AM Eastern (at least 6 hours
// from now), from netlify/functions/send-reminders.js. Nothing else is sent.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import { cleanEmail } from "../lib/allowance.js";
import { addToList } from "../lib/maillist.js";
import { notifyOwner } from "../lib/notify.js";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

// Next 10:00 AM in New York that is at least 6 hours away, as a UTC timestamp.
function nextMorning(now = Date.now()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const nyAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  const offset = nyAsUtc - Math.floor(now / 60000) * 60000; // New York minus UTC
  let target = Date.UTC(+p.year, +p.month - 1, +p.day, 10, 0) - offset;
  while (target < now + 6 * 3600 * 1000) target += 24 * 3600 * 1000;
  return target;
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body = {};
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const email = cleanEmail(body.email);
  if (!email) return json({ error: "Enter a valid email address." }, 400);

  const store = getStore({ name: "reminders", consistency: "strong" });
  const key = "r_" + crypto.createHash("sha256").update(email).digest("hex").slice(0, 32);
  let existing = null;
  try { existing = await store.get(key, { type: "json" }); } catch { existing = null; }
  const now = Date.now();
  const picked = Number(body.sendAt);
  const sendAt = picked >= now + 30 * 60000 && picked <= now + 14 * 86400000
    ? picked
    : (existing && existing.sendAt > now ? existing.sendAt : nextMorning());
  await store.setJSON(key, { email, sendAt, created: (existing && existing.created) || Date.now() });
  if (body.optIn === true) await addToList(email, "reminder");
  await notifyOwner(body.optIn === true ? "New reminder signup (also joined tips list)" : "New reminder signup", email);
  console.log(`[REMIND] saved, sends ${new Date(sendAt).toISOString()}`);
  return json({ ok: true, when: sendAt });
};
