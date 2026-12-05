// Unsubscribe link from marketing emails.
// GET shows a confirm button (so email scanners that open links don't unsubscribe people).
// POST does it. Also supports one-click unsubscribe from Gmail/Yahoo (List-Unsubscribe-Post).
import { unsubToken, unsubscribe } from "../lib/maillist.js";

const page = (title, body) => new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#f7f7f5;color:#1b3d35;display:flex;justify-content:center;padding:40px 16px}main{max-width:420px;background:#fff;border-radius:14px;padding:28px;box-shadow:0 2px 10px rgba(0,0,0,.08);text-align:center}button{background:#1b3d35;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:1rem;cursor:pointer}a{color:#1b3d35}</style></head>
<body><main><h2>${title}</h2>${body}</main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

export default async (req) => {
  const url = new URL(req.url);
  const email = String(url.searchParams.get("e") || "").trim().toLowerCase();
  const t = url.searchParams.get("t") || "";
  if (!email || t !== unsubToken(email)) return page("Link not valid", "<p>This unsubscribe link is incomplete. Reply to any of our emails and we'll take you off the list.</p>");
  const esc = email.replace(/[<>&"]/g, "");
  if (req.method === "POST") {
    await unsubscribe(email);
    return page("You're unsubscribed", `<p>${esc} won't get any more tips or offers from PriceThisThing.</p><p><a href="https://pricethisthing.com/">Back to PriceThisThing</a></p>`);
  }
  return page("Unsubscribe?", `<p>Stop sending pricing tips and offers to <b>${esc}</b>?</p><form method="post"><button type="submit">Yes, unsubscribe me</button></form>`);
};
