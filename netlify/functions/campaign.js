// Owner-only: send a marketing email to the opt-in list.
// POST { token, subject, text, id, mode: "test" | "all" }
//   test -> sends only to the owner
//   all  -> sends to everyone opted in and not unsubscribed; skips anyone already sent this campaign id
// Every email gets the mailing address and an unsubscribe link (required by CAN-SPAM).
import { getStore } from "@netlify/blobs";
import { emailFromToken } from "../lib/allowance.js";
import { listAll, unsubLink } from "../lib/maillist.js";

const OWNER_EMAIL = "karlcrawfordsemail@gmail.com";
// Mailing address shown in every marketing email (CAN-SPAM). Override with the MAIL_ADDRESS env var once there is a PO Box.
const MAIL_ADDRESS = process.env.MAIL_ADDRESS || "6511 Slater Rd., Chattanooga, TN 37412";
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });

function build(email, subject, text, from) {
  const link = unsubLink(email);
  const footer =
`

--
PriceThisThing (Crawford Marketing)
${MAIL_ADDRESS}

You're getting this because you ticked "Also send me occasional pricing tips and offers" at pricethisthing.com.
Unsubscribe: ${link}`;
  return {
    from, to: [email], subject, text: text + footer,
    headers: { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false }, 405);
  let b = {};
  try { b = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
  if ((await emailFromToken(b.token)) !== OWNER_EMAIL) return json({ ok: false }, 403);
  if (!process.env.RESEND_API_KEY) return json({ ok: false, error: "no RESEND_API_KEY" }, 500);
  if (!MAIL_ADDRESS) return json({ ok: false, error: "MAIL_ADDRESS not set. A mailing address is required in every marketing email." }, 400);
  const subject = String(b.subject || "").trim(), text = String(b.text || "").trim(), id = String(b.id || "").trim();
  if (!subject || !text || !id) return json({ ok: false, error: "subject, text and id are required" }, 400);
  const from = process.env.RESEND_FROM || "PriceThisThing <onboarding@resend.dev>";

  let to;
  const log = getStore({ name: "campaigns", consistency: "strong" });
  let already = {};
  if (b.mode === "all") {
    try { already = (await log.get("c_" + id, { type: "json" })) || {}; } catch { already = {}; }
    to = (await listAll()).filter((r) => !r.unsubscribed).map((r) => r.email).filter((e) => !already[e]);
  } else {
    to = [OWNER_EMAIL];
  }

  let sent = 0; const errors = [];
  for (let i = 0; i < to.length; i += 100) {
    const chunk = to.slice(i, i + 100);
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { "Authorization": "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(chunk.map((e) => build(e, b.mode === "all" ? subject : "[TEST] " + subject, text, from))),
    });
    if (res.ok) {
      sent += chunk.length;
      if (b.mode === "all") { chunk.forEach((e) => { already[e] = new Date().toISOString(); }); await log.setJSON("c_" + id, already); }
    } else errors.push(res.status + " " + (await res.text().catch(() => "")).slice(0, 200));
  }
  console.log(`[CAMPAIGN] ${id} mode=${b.mode || "test"} sent=${sent} errors=${errors.length}`);
  return json({ ok: errors.length === 0, sent, remaining: to.length - sent, errors });
};
