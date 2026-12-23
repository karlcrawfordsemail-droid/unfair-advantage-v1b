// Karl's private controls for shop links (used by /shops.html). Signed in as the owner only.
// POST { token, action }
//   "list"
//   "create", name, ownerEmail          -> new link (60 days, first 50 vendors)
//   "update", id, name?, ownerEmail?
//   "close" / "open", id                -> turn the link off or back on
//   "paid", id, dollars                 -> record a payment made to the shop
import crypto from "node:crypto";
import { emailFromToken, cleanEmail } from "../lib/allowance.js";
import { getShop, saveShop, listShops, recordPayout, report, TRIAL_DAYS, VENDOR_CAP } from "../lib/shops.js";

const OWNER_EMAIL = "karlcrawfordsemail@gmail.com";
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const b = await req.json();
    if ((await emailFromToken(b.token)) !== OWNER_EMAIL) return json({ error: "Sign in to PriceThisThing with the owner email first." }, 403);
    const name = String(b.name || "").trim().slice(0, 80);
    const ownerEmail = cleanEmail(b.ownerEmail);
    if (b.action === "create") {
      if (!name || !ownerEmail) return json({ error: "Enter the shop's name and the owner's email." }, 400);
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30).replace(/-$/, "");
      const id = `${slug || "shop"}-${crypto.randomBytes(3).toString("hex")}`;
      await saveShop({ id, name, ownerEmail, days: TRIAL_DAYS, cap: VENDOR_CAP, created: new Date().toISOString(), startedAt: null });
    } else if (b.action !== "list") {
      const shop = await getShop(b.id);
      if (!shop) return json({ error: "Shop not found." }, 404);
      if (b.action === "update") {
        if (b.ownerEmail && !ownerEmail) return json({ error: "That email doesn't look right." }, 400);
        await saveShop({ ...shop, ...(name ? { name } : {}), ...(ownerEmail ? { ownerEmail } : {}) });
      } else if (b.action === "close" || b.action === "open") await saveShop({ ...shop, closed: b.action === "close" });
      else if (b.action === "paid") {
        const cents = Math.round(parseFloat(b.dollars) * 100);
        const r = await report(shop);
        if (!(cents > 0) || cents > r.owed) return json({ error: `Enter an amount up to $${(r.owed / 100).toFixed(2)}.` }, 400);
        await recordPayout(shop, cents);
      } else return json({ error: "Unknown action" }, 400);
    }
    return json({ ok: true, shops: await listShops() });
  } catch (e) {
    console.log("shops error", String(e));
    return json({ error: "Something went wrong. Try again." }, 500);
  }
};
