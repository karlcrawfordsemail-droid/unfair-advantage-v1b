import { getStore } from "@netlify/blobs";
import { emailFromToken } from "../lib/allowance.js";
import { listAll } from "../lib/maillist.js";

const OWNER_EMAIL = "karlcrawfordsemail@gmail.com";

// Step counts for the front page: how many visits reach each step.
// Counts only. No names, emails, photos or device ids are stored.
//
// POST { event, src }            -> adds 1 to today's count for that step
// GET  ?report=1&key=<personal>  -> every day of counts plus grand totals (JSON), or
// GET  ?report=1&key=...&html=1  -> the same as a simple table
//
// The report needs one of the personal unlimited keys (UA_UNLIMITED_KEYS),
// or ?token=<sign-in session> belonging to the owner's email.

const EVENTS = [
  "visit",          // front page opened (once per browser session)
  "stayed_10s",     // still on the page after 10 seconds
  "stayed_30s",     // still on the page after 30 seconds
  "scrolled_down",  // scrolled down the page (more than about a third of a phone screen)
  "sample_viewed",  // tapped "See a sample result"
  "photo_added",    // first photo added
  "details_opened", // tapped "+ Add details (optional)"
  "price_tapped",   // tapped "Price this item"
  "result_shown",   // a price came back
  "feedback_done",  // answered the 2-question quick check
  "email_screen",   // saw "Get 2 more free valuations"
  "not_now",        // tapped "Not now" on the email screen
  "email_sent",     // asked for a 6-digit code
  "signed_in",      // entered the code
  "plans_opened",   // opened Plans & Pricing
  "tips_offered",   // saw the one-tap "tips on what sells" card under a result (signed in)
  "tips_joined",    // tapped "Yes, send me tips" on that card
  "remind_opened",  // tapped "Not ready yet? Get a reminder"
  "remind_set",     // saved a reminder email
  "fb_follow",      // tapped "Follow on Facebook"
  "pixel_loaded",   // Meta Pixel script loaded in this browser
  "pixel_blocked",  // Meta Pixel script was blocked or failed to load
];
const SOURCES = ["facebook_ad", "facebook", "instagram", "guide", "search", "direct", "other"]; // facebook_ad = paid ad links (utm_medium=paid); guide = clicks from pricethisthing.com/guides pages; search = Google/Bing/DuckDuckGo/Yahoo

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// The day in US Eastern time, as YYYY-MM-DD.
function easternDay(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function validKey(k) {
  const key = String(k || "").trim().toLowerCase();
  if (!key) return false;
  return String(process.env.UA_UNLIMITED_KEYS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(key);
}

// Adds up all days from SINCE on, minus the owner's own Dec 5 test runs.
const SINCE = "2026-12-05";
const OWNER_TESTS = { photo_added: 4, result_shown: 1 };
function grandTotal(days) {
  const total = {}, bySrc = {};
  const counted = days.filter((d) => d.day >= SINCE);
  for (const d of counted) {
    for (const [e, n] of Object.entries(d.total || {})) total[e] = (total[e] || 0) + n;
    for (const [s, ev] of Object.entries(d.bySrc || {})) {
      bySrc[s] = bySrc[s] || {};
      for (const [e, n] of Object.entries(ev)) bySrc[s][e] = (bySrc[s][e] || 0) + n;
    }
  }
  if (counted.some((d) => d.day === SINCE)) {
    for (const [e, n] of Object.entries(OWNER_TESTS)) total[e] = Math.max(0, (total[e] || 0) - n);
  }
  return { since: SINCE, total, bySrc, ownerTestsSubtracted: OWNER_TESTS };
}

export default async (req) => {
  const store = getStore({ name: "funnel", consistency: "strong" });

  if (req.method === "GET") {
    const url = new URL(req.url);
    const ownerOk = url.searchParams.get("token")
      ? (await emailFromToken(url.searchParams.get("token"))) === OWNER_EMAIL : false;
    if (!url.searchParams.get("report") || !(validKey(url.searchParams.get("key")) || ownerOk)) return json({ ok: false }, 403);
    if (url.searchParams.get("list")) {
      const rows = (await listAll()).filter((r) => !r.unsubscribed)
        .sort((a, b) => String(a.consentAt).localeCompare(String(b.consentAt)));
      const csv = "email,source,signed_up\n" + rows.map((r) => `${r.email},${r.source},${r.consentAt}`).join("\n") + "\n";
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=pricethisthing-list.csv", "cache-control": "no-store" } });
    }
    if (url.searchParams.get("feedback")) {
      const fs = getStore("feedback");
      const { blobs } = await fs.list({ prefix: "fb_" });
      const all = (await Promise.all(blobs.map((b) => fs.get(b.key, { type: "json" }).catch(() => null)))).filter(Boolean)
        .sort((a, b) => String(b.at).localeCompare(String(a.at)));
      if (!url.searchParams.get("html")) return json({ ok: true, feedback: all });
      const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const when = (t) => { try { return new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }); } catch { return ""; } };
      const body = all.map((f) => `<li><b>${esc(when(f.at))}</b>${f.item ? " &middot; " + esc(f.item) : ""}<br>${f.reliable ? "Price: " + esc(f.reliable) + "<br>" : ""}${f.rot_a ? esc(f.rot_q) + " " + esc(f.rot_a) + "<br>" : ""}${f.change ? "&ldquo;" + esc(f.change) + "&rdquo;<br>" : ""}<small>${esc(f.email || "")} ${esc(f.version)}</small></li>`).join("");
      return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>PriceThisThing feedback</title><style>body{font-family:system-ui,sans-serif;margin:16px;max-width:700px}li{margin:0 0 16px;line-height:1.5}small{color:#666}</style><h2>Feedback (${all.length})</h2><ul>${body}</ul>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    const listCount = (await listAll()).filter((r) => !r.unsubscribed).length;
    // Every day on record, newest first. Nothing is ever deleted.
    const { blobs } = await store.list({ prefix: "d_" });
    const days = (await Promise.all(blobs.map(async ({ key }) => {
      const rec = await store.get(key, { type: "json" });
      return rec ? { day: key.slice(2), ...rec } : null;
    }))).filter(Boolean).sort((a, b) => b.day.localeCompare(a.day));
    const grand = grandTotal(days);
    if (url.searchParams.get("html")) {
      const head = "<tr><th>Day</th><th>Source</th>" + EVENTS.map((e) => `<th>${e.replace(/_/g, " ")}</th>`).join("") + "</tr>";
      const rows = days.flatMap((d) => [
        `<tr class="all"><td>${d.day}</td><td>all</td>` + EVENTS.map((e) => `<td>${(d.total && d.total[e]) || 0}</td>`).join("") + "</tr>",
        ...SOURCES.filter((s) => d.bySrc && d.bySrc[s]).map((s) =>
          `<tr><td></td><td>${s}</td>` + EVENTS.map((e) => `<td>${d.bySrc[s][e] || 0}</td>`).join("") + "</tr>"),
      ]).join("");
      const grandRow = `<tr class="all"><td>All days</td><td>all</td>` + EVENTS.map((e) => `<td>${grand.total[e] || 0}</td>`).join("") + "</tr>";
      const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>PriceThisThing steps</title>
<style>body{font-family:system-ui,sans-serif;margin:16px}table{border-collapse:collapse;font-size:13px}th,td{border:1px solid #ccc;padding:4px 6px;text-align:right}th:nth-child(-n+2),td:nth-child(-n+2){text-align:left}tr.all td{font-weight:700;background:#f3f6f4}</style>
<h2>PriceThisThing: visits reaching each step</h2><p>Counts per browser session. Eastern time. Your own signed-in visits are not counted. &quot;All days&quot; is the total since Dec 5, 2026, minus your own Dec 5 tests (4 photos, 1 result).</p>
<p><b>Mailing list (opted in):</b> ${listCount} &nbsp; <a href="?report=1&list=1&token=${encodeURIComponent(url.searchParams.get("token") || "")}&key=${encodeURIComponent(url.searchParams.get("key") || "")}">Download as CSV</a></p>
<div style="overflow-x:auto"><table>${head}${grandRow}${rows || '<tr><td colspan="16">No data yet</td></tr>'}</table></div>`;
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    return json({ ok: true, events: EVENTS, grand, days });
  }

  if (req.method !== "POST") return json({ ok: false }, 405);
  let body = {};
  try { body = await req.json(); } catch { return json({ ok: false }, 400); }
  const event = String(body.event || "");
  if (!EVENTS.includes(event)) return json({ ok: false }, 400);
  const src = SOURCES.includes(body.src) ? body.src : "other";

  const key = "d_" + easternDay();
  let rec = null;
  try { rec = await store.get(key, { type: "json" }); } catch { rec = null; }
  rec = rec || { total: {}, bySrc: {} };
  rec.total[event] = (rec.total[event] || 0) + 1;
  rec.bySrc[src] = rec.bySrc[src] || {};
  rec.bySrc[src][event] = (rec.bySrc[src][event] || 0) + 1;
  await store.setJSON(key, rec);
  console.log(`[TRACK] ${event} src=${src}`);
  return json({ ok: true });
};
