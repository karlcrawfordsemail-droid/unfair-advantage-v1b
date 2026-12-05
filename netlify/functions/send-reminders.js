// Runs every hour. Sends any reminder emails that are due, then deletes them.
// Each address gets one email. Reminders are saved by netlify/functions/remind.js.
import { getStore } from "@netlify/blobs";

export const config = { schedule: "@hourly" };

const LINK = "https://pricethisthing.com/?utm_source=reminder&utm_medium=email";

export default async () => {
  if (!process.env.RESEND_API_KEY) { console.log("[REMIND] no RESEND_API_KEY"); return; }
  const from = process.env.RESEND_FROM || "PriceThisThing <onboarding@resend.dev>";
  const store = getStore({ name: "reminders", consistency: "strong" });
  const { blobs } = await store.list({ prefix: "r_" });
  let sent = 0, failed = 0;
  for (const b of blobs) {
    let r = null;
    try { r = await store.get(b.key, { type: "json" }); } catch { r = null; }
    if (!r || !r.email) { await store.delete(b.key); continue; }
    if (r.sendAt > Date.now()) continue;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [r.email],
        subject: "Your reminder: see what your things are worth",
        text:
`You asked for a reminder to try PriceThisThing.

Snap a photo of something you're curious about, a yard sale find, an estate piece, something from the attic, and get a price range based on real sales in about a minute.

Your first 3 are free. No card needed.

${LINK}

This is the only reminder we'll send. You're getting it because you asked for one at pricethisthing.com.`,
      }),
    });
    if (res.ok) { await store.delete(b.key); sent++; }
    else {
      failed++;
      console.log("[REMIND] Resend error", res.status, (await res.text().catch(() => "")).slice(0, 300));
      // try again next hour, but give up after 2 days
      if (Date.now() - r.sendAt > 2 * 86400000) await store.delete(b.key);
    }
  }
  console.log(`[REMIND] run: sent=${sent} failed=${failed} pending=${blobs.length - sent}`);
};
