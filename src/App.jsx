import SAMPLE_BOWL from "./sample-bowl.json";
import * as store from "./draft.js";
import React, { useEffect, useRef, useState } from "react";

// App version — bump on every deploy so the running site shows which build is live.
const APP_VERSION = "v1B.68";

/* ============================================================================
   UNFAIR ADVANTAGE — v1B
   Front door rebuilt on the ChatGPT visual skin, wired to the live v37 engine.
   The valuation engine (Opus triage -> consent gate -> Sonnet valuation) is
   UNCHANGED. This file only replaces the input UX and the result display.

   Displayed fields: retail range (value), wholesale, id, confidence, reasoning.
   NOT displayed: buy/sell verdict, listPrice, walkAway, advice.
   ========================================================================== */

const MAX_PHOTOS = 5;
// Free use and plans are decided on the server (netlify/lib/allowance.js):
// 1 free valuation with no sign-in, 2 more after entering an email, then the
// Basic plan. Shown on screen only — changing these does not change the rules.
const PLANS = [
  { id: "basic", name: "Basic", price: "$9.99", per: "a month", detail: "25 valuations a month. Unused valuations don't carry over to the next month. Cancel anytime." },
  { id: "pro", name: "Pro", price: "$14.99", per: "a month", detail: "50 valuations a month. Unused valuations don't carry over to the next month. Cancel anytime." },
  { id: "pack10", name: "10 Valuations", price: "$4.99", per: "one time", detail: "10 valuations, good for 12 months. No subscription — a one-time top-up." },
];
// Family price: 50% off, applied at checkout by the server (STRIPE_FAMILY_COUPON).
// These must match what Stripe charges after the discount.
const FAMILY_PRICE = { basic: "$4.99", pro: "$7.49", pack10: "$2.49" };
// Testing: require quick feedback before the next valuation unlocks.
// Set to false at launch — the follow-up stays, feedback becomes optional/gone.
const REQUIRE_FEEDBACK = false;

// Rotating second question — keeps feedback from becoming muscle memory.
// The fixed accuracy check ("Does the price look right?") runs every time for a
// comparable hit-rate; this second question cycles so each valuation asks
// something different. Chip answers keep it one-tap.
const ROTATING_QUESTIONS = [
  { key: "id_correct",   q: "Was the identification correct?",              chips: ["Yes", "Close", "No"] },
  { key: "reasoning",    q: "Was the reasoning convincing?",                chips: ["Yes", "Somewhat", "No"] },
  { key: "trust_sell",   q: "Would you trust this to price it for sale?",   chips: ["Yes", "Maybe", "No"] },
  { key: "surprise",     q: "Did anything about this one surprise you?",    chips: ["No", "A little", "Yes"] },
  { key: "missed",       q: "Did it miss anything you'd want it to catch?", chips: ["No", "Maybe", "Yes"] },
  { key: "speed",        q: "How was the wait time on this one?",           chips: ["Fast", "Okay", "Slow"] },
  { key: "confidence",   q: "Was the confidence level believable?",         chips: ["Yes", "Not sure", "No"] },
];
// The open-ended written question appears at these checkpoints (by valuation
// number), not every time — spacing keeps the written answers thoughtful.
const OPEN_ENDED_EVERY = 5;

// Stable per-device id for the server-side usage cap. Generated once and kept
// in localStorage; if cleared, a new id is minted (fresh device from the
// server's view) — acceptable for the free tier, replaced by real accounts later.
function getDeviceId() {
  try {
    let id = localStorage.getItem("ua_device");
    if (!id) {
      id = "d_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      localStorage.setItem("ua_device", id);
    }
    return id;
  } catch {
    return "d_ephemeral";
  }
}

// Personal access key for unlimited use. Opening the site with ?key=xxxx saves
// the key on this device, then removes it from the address bar. The server
// (usage.js) decides whether the key is valid, so a removed key stops working.
function getAccessKey() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("key");
    if (fromUrl) {
      localStorage.setItem("ua_key", fromUrl.trim());
      params.delete("key");
      const qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : "") + window.location.hash);
    }
    return localStorage.getItem("ua_key") || "";
  } catch {
    return "";
  }
}

// Sign-in session (set after the 6-digit email code is accepted).
function getToken() { try { return localStorage.getItem("ua_session") || ""; } catch { return ""; } }
function setToken(t) {
  try { if (t) localStorage.setItem("ua_session", t); else localStorage.removeItem("ua_session"); } catch { /* ignore */ }
}
async function postJSON(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  let data = {};
  try { data = await r.json(); } catch { /* empty */ }
  return { ok: r.ok, data };
}
// "your Fenton hobnail vase" for the tips card; falls back when the name is long or missing.
function tipsItemLabel(id) {
  const s = String(id || "").trim();
  if (!s) return "this";
  if (s.length <= 40) return "your " + s;
  const head = s.split(/[,(\u2014\u2013-]/)[0].trim();
  return head && head.length <= 40 ? "your " + head : "this";
}
function fmtDate(iso) {
  try { return new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric" }); } catch { return ""; }
}

// Step counts (netlify/functions/track.js): counts only, each step once per
// browser session. Off for Karl's own devices (key, family, subscriber) and on
// any device opened once with ?notrack=1.
let trackingOff = true; // turned on once the account check says this is a normal visitor
function trafficSource() {
  try {
    const saved = sessionStorage.getItem("ua_src");
    if (saved) return saved;
    const q = new URLSearchParams(window.location.search);
    const utm = (q.get("utm_source") || "").toLowerCase();
    const ref = (document.referrer || "").toLowerCase();
    let src = "other";
    if (utm === "guide") src = "guide";
    else if (utm.includes("insta") || ref.includes("instagram.")) src = "instagram";
    else if (utm.includes("face") || utm === "fb" || q.get("fbclid") || ref.includes("facebook.") || ref.includes("fb.com"))
      src = (q.get("utm_medium") || "").toLowerCase() === "paid" ? "facebook_ad" : "facebook";
    else if (/(^|\.)(google|bing|duckduckgo|yahoo)\./.test(ref.replace(/^https?:\/\//, "").split("/")[0])) src = "search";
    else if (!ref || ref.includes("pricethisthing.com")) src = "direct";
    sessionStorage.setItem("ua_src", src);
    return src;
  } catch { return "other"; }
}
// Meta Pixel (dataset "PriceThisThing website"). Loaded only for normal visitors, never for the
// owner, subscribers or ?notrack devices. Sends page views and a few on-site steps so ads can be
// optimized for people who actually use the app. No emails, names or photos are sent.
const META_PIXEL_ID = "1844285663281055";
const PIXEL_EVENTS = { photo_added: "PhotoAdded", result_shown: "ValuationShown", stayed_30s: "Stayed30s", sample_viewed: "SampleViewed" };
let pixelLoaded = false;
function loadPixel() {
  if (pixelLoaded || typeof window === "undefined") return;
  pixelLoaded = true;
  try {
    /* eslint-disable */
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
    n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;t.onload=function(){trackStep("pixel_loaded")};t.onerror=function(){trackStep("pixel_blocked")};
    s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
    document,'script','https://connect.facebook.net/en_US/fbevents.js');
    /* eslint-enable */
    window.fbq("set", "autoConfig", false, META_PIXEL_ID); // no automatic form/button scraping
    window.fbq("init", META_PIXEL_ID);
    window.fbq("track", "PageView");
  } catch { /* non-fatal */ }
}
function trackStep(event) {
  if (trackingOff) return;
  if (event === "visit") loadPixel();
  try {
    const seen = JSON.parse(sessionStorage.getItem("ua_steps") || "[]");
    if (seen.includes(event)) return;
    seen.push(event);
    sessionStorage.setItem("ua_steps", JSON.stringify(seen));
  } catch { /* still send */ }
  try { if (PIXEL_EVENTS[event] && window.fbq) window.fbq("trackCustom", PIXEL_EVENTS[event]); } catch { /* non-fatal */ }
  // Standard event Meta can optimize ads for right away: a first photo = starting the free trial.
  try { if (event === "photo_added" && window.fbq) window.fbq("track", "StartTrial"); } catch { /* non-fatal */ }
  try {
    fetch("/.netlify/functions/track", {
      method: "POST", keepalive: true, headers: { "content-type": "application/json" },
      body: JSON.stringify({ event, src: trafficSource() }),
    }).catch(() => {});
  } catch { /* non-fatal */ }
}

// Enter/Done on a one-line field closes the keyboard so the Price button shows.
function closeKeyboardOnEnter(e) {
  if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
}

// The three core capture slots, in order. Labels/copy are the settled v1B wording.
const SLOTS = [
  { label: "Overall", instruction: "The whole item" },
  { label: "Underside", instruction: "Maker's mark, signature, or label" },
  { label: "More views", instruction: "Especially any damage or chips" },
];
// 2 extra slots (4 and 5), always visible in the horizontal scroll row.
const EXTRA_SLOTS = [
  { label: "Add another photo", instruction: "Any extra angle" },
  { label: "Add another photo", instruction: "Any extra angle" },
];

/* ---- design tokens (from the approved ChatGPT skin) --------------------- */
const CSS = `
:root{
  --page:#f7f8f7; --surface:#ffffff; --ink:#18201d; --muted:#4d5a55;
  --line:#ccd3ce; --deep:#173d34; --accent:#e59b2f; --accent-soft:#fff0cf;
  --blue:#245f83; --blue-soft:#eaf4f8; --ok:#166b4d;
  --shadow:0 24px 60px rgba(27,42,37,.16);
  --radius-xl:30px; --radius-lg:20px; --radius-md:14px;
  --font-display:"Avenir Next","Trebuchet MS","Gill Sans",sans-serif;
  --font-body:"Palatino Linotype","Book Antiqua",Palatino,Georgia,serif;
}
*{box-sizing:border-box;}
html,body,#root{height:100%;}
body{
  margin:0; color:var(--ink); font-family:var(--font-body);
  background:#f7f8f7;
}
.ua-app{ max-width:520px; margin:0 auto; min-height:100%; display:flex; flex-direction:column; }
.appbar{
  background:var(--deep); color:#fff; padding:15px 18px 14px;
  font-family:var(--font-display); border-bottom:4px solid var(--accent);
  position:sticky; top:0; z-index:10;
}
.install-btn{
  position:absolute; right:14px; top:50%; transform:translateY(-50%);
  background:var(--accent); color:var(--deep); border:none;
  border-radius:999px; font-family:var(--font-display); font-weight:800;
  font-size:.82rem; letter-spacing:.01em; padding:8px 16px; cursor:pointer;
  box-shadow:0 2px 7px rgba(0,0,0,.28); -webkit-tap-highlight-color:transparent;
}
.install-btn:active{ transform:translateY(-50%) scale(.96); }
.install-hint{
  background:var(--deep); color:#f7f3e8; font-family:var(--font-display);
  font-size:.84rem; line-height:1.45; text-align:center; padding:2px 18px 13px;
  position:sticky; top:0; z-index:9;
}
.brand{ display:flex; align-items:center; justify-content:center; gap:12px; }
.appbar.has-install .brand{ justify-content:flex-start; padding-right:92px; }
.brand-mark{
  width:44px; height:44px; display:inline-grid; place-items:center;
  filter:drop-shadow(0 3px 8px rgba(0,0,0,.28));
}
.brand-mark svg{ display:block; }
.brand-name{ font-size:1.95rem; font-weight:900; letter-spacing:-.03em; color:#f7f3e8; line-height:1; }
.brand-version{ font-size:.62rem; font-weight:600; opacity:.55; letter-spacing:0; margin-left:5px; vertical-align:super; color:#f7f3e8; }
.screen{ padding:20px 16px 28px; flex:1; }
.followup{ margin-top:22px; border-top:1px solid #e4dcc9; padding-top:18px; }
.followup-title{ font-family:var(--font-display); font-weight:800; font-size:1rem; color:var(--deep); margin-bottom:10px; }
.followup-thread{ display:flex; flex-direction:column; gap:8px; margin-bottom:12px; }
.fu-msg{ padding:10px 13px; border-radius:14px; font-size:.92rem; line-height:1.4; max-width:90%; }
.fu-user{ align-self:flex-end; background:var(--deep); color:#fff; border-bottom-right-radius:4px; }
.fu-tool{ align-self:flex-start; background:#eef1ee; color:var(--ink); border-bottom-left-radius:4px; }
.fu-typing{ opacity:.6; font-style:italic; }
.fu-photo-chip{ position:relative; display:inline-block; margin-bottom:10px; }
.fu-photo-chip img{ height:56px; border-radius:8px; border:1px solid #d9d2ea; }
.fu-photo-chip button{ position:absolute; top:-7px; right:-7px; width:20px; height:20px; border-radius:50%; border:none; background:#333; color:#fff; font-size:13px; line-height:1; cursor:pointer; }
.followup-input{ display:flex; gap:7px; align-items:center; }
.fu-text{ flex:1; border:1.5px solid #d9d2ea; border-radius:12px; padding:11px 12px; font-family:var(--font-body); font-size:.92rem; }
.fu-text:focus{ outline:2px solid #b7a6e6; outline-offset:1px; }
.fu-photo-btn{ border:1.5px solid #d9d2ea; background:#fff; border-radius:12px; padding:9px 11px; font-size:1.05rem; cursor:pointer; }
.fu-send{ border:none; background:var(--accent); color:#142b25; font-weight:800; border-radius:12px; padding:11px 16px; font-family:var(--font-display); cursor:pointer; }
.fu-send:disabled{ background:#e7e3d8; color:#a49f92; cursor:default; }
.sticky-dual{ display:flex; gap:10px; }
.dual-btn{ flex:1; border-radius:12px; padding:14px 10px; font-family:var(--font-display); font-weight:800; font-size:.98rem; cursor:pointer; border:none; }
.dual-ask{ background:#fff; color:var(--deep); border:1.5px solid var(--deep); }
.dual-ask.active{ background:var(--deep); color:#fff; }
.dual-next{ background:var(--accent); color:#142b25; }
.dual-btn:disabled{ opacity:.45; cursor:not-allowed; }
@keyframes flashPulse {
  0%,100% { box-shadow:0 0 0 0 rgba(214,158,46,0); }
  30% { box-shadow:0 0 0 4px rgba(214,158,46,.55); }
}
@keyframes nudge {
  0%,100% { transform:translateX(0); }
  20% { transform:translateX(-6px); }
  40% { transform:translateX(6px); }
  60% { transform:translateX(-4px); }
  80% { transform:translateX(4px); }
}
.flash-attention { animation:flashPulse .9s ease, nudge .5s ease; border-radius:14px; }
.sticky-price-bar{  position:fixed; left:50%; transform:translateX(-50%); bottom:var(--kb-offset, 0px);
  width:100%; max-width:520px; box-sizing:border-box;
  padding:12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  background:rgba(247,244,239,0.94); backdrop-filter:blur(8px);
  border-top:1px solid #e4dcc9; z-index:50;
}
.hero{ text-align:center; margin:4px 0 18px; }
.hero-title{ font-family:var(--font-display); font-weight:900; font-size:1.75rem; line-height:1.1; letter-spacing:-.02em; color:var(--deep); margin:0 0 8px; }
.hero-sub{ font-size:1rem; line-height:1.4; color:var(--ink); margin:0 auto 12px; max-width:30em; }
.hero-badge{ display:inline-block; background:var(--deep); color:#fff; font-family:var(--font-display); font-weight:700; font-size:.92rem; padding:7px 18px; border-radius:20px; line-height:1.35; }
.details-toggle{ display:flex; flex-direction:column; gap:3px; width:100%; text-align:left; margin:16px 0 4px; padding:14px 16px; background:var(--surface); border:1.5px dashed var(--line); border-radius:var(--radius-md); cursor:pointer; font:inherit; color:var(--ink); }
.details-toggle-main{ font-family:var(--font-display); font-weight:800; font-size:1rem; color:var(--deep); }
.details-toggle-sub{ font-size:.86rem; color:var(--muted); line-height:1.35; }
.sample-btn{ display:block; width:100%; margin-top:12px; padding:11px 12px; border-radius:10px; border:1.5px solid var(--accent); background:#fff; color:#2b1a04; font:inherit; font-family:var(--font-display); font-weight:800; font-size:.95rem; cursor:pointer; }
.sample-banner{ display:flex; gap:12px; align-items:center; background:var(--accent-soft); border:1.5px solid var(--accent); border-radius:12px; padding:10px 12px; margin:4px 0 14px; font-size:.92rem; line-height:1.35; color:#2b1a04; }
.sample-banner img{ width:64px; height:64px; object-fit:cover; border-radius:8px; flex:none; }
.sample-try{ width:100%; }
.example-card{ margin:18px 0 6px; padding:14px 16px; background:var(--accent-soft); border-radius:var(--radius-md); }
.example-label{ font-family:var(--font-display); font-weight:800; font-size:.78rem; letter-spacing:.08em; text-transform:uppercase; color:#8a5a12; margin-bottom:8px; }
.example-body{ display:flex; gap:14px; align-items:center; }
.example-img{ width:88px; height:75px; object-fit:cover; border-radius:10px; flex:none; }
.example-item{ font-family:var(--font-display); font-weight:700; font-size:.98rem; color:var(--deep); margin-bottom:4px; }
.example-line{ font-size:.92rem; line-height:1.4; }
.legal-version{ color:var(--muted); opacity:.6; }
.remind-box{ margin:14px 0 2px; text-align:center; }
.remind-title{ font-family:var(--font-display); font-weight:800; font-size:.95rem; color:var(--deep); margin:0 0 8px; }
.remind-choices{ display:flex; gap:8px; }
.remind-choice{ flex:1; display:flex; align-items:center; justify-content:center; text-align:center; min-height:44px; padding:8px 10px; font:inherit; font-family:var(--font-display); font-weight:700; font-size:.92rem; color:var(--deep); background:var(--surface); border:1.5px solid var(--line); border-radius:var(--radius-md); cursor:pointer; text-decoration:none; }
.remind-choice{ gap:7px; border:none; box-shadow:0 2px 6px rgba(0,0,0,.12); }
.remind-choice svg{ flex:none; }
.rc-email{ background:var(--accent-soft); color:#2b1a04; border:1.5px solid var(--accent); }
.remind-choice{ font-size:1rem; font-weight:700; }
.rc-email{ font-weight:800; letter-spacing:.01em; -webkit-font-smoothing:antialiased; }
.rc-email.on{ box-shadow:0 0 0 2px var(--deep); }
.rc-fb{ background:#1877f2; color:#fff; }
.remind-choice:active{ transform:translateY(1px); }
.remind-form{ margin-top:8px; }
.optin{ display:flex; gap:8px; align-items:flex-start; text-align:left; font-size:.86rem; line-height:1.35; color:var(--ink); margin:10px 0 0; cursor:pointer; }
.optin input{ margin-top:2px; width:18px; height:18px; flex:none; }
.tips-card{ background:var(--blue-soft); border:1.5px solid #b9d6e4; border-radius:var(--radius-md); padding:14px 16px; margin:14px 0; text-align:left; }
.tips-title{ font-weight:800; font-size:1rem; color:var(--ink); }
.tips-body{ font-size:.9rem; line-height:1.4; color:var(--ink); margin:4px 0 10px; }
.tips-btns{ display:flex; gap:10px; flex-wrap:wrap; }
.tips-yes{ background:var(--blue); color:#fff; border:none; border-radius:999px; padding:10px 16px; font-weight:800; font-size:.92rem; cursor:pointer; }
.tips-no{ background:none; border:none; color:var(--muted); font-size:.9rem; padding:10px 6px; cursor:pointer; text-decoration:underline; }
.tips-done{ margin:0; font-size:.92rem; font-weight:700; color:var(--ink); }
.tips-err{ margin:0 0 8px; font-size:.86rem; color:#b42318; }
.remind-form{ background:var(--surface); border:1px solid var(--line); border-radius:var(--radius-md); padding:12px; text-align:left; }
.remind-row{ display:flex; gap:8px; }
.remind-row input{ flex:1; min-width:0; font:inherit; font-size:1rem; padding:10px 12px; border:1px solid var(--line); border-radius:10px; }
.remind-btn{ font-family:var(--font-display); font-weight:800; background:var(--deep); color:#fff; border:none; border-radius:10px; padding:0 16px; cursor:pointer; }
.remind-btn:disabled{ opacity:.5; }
.remind-note{ font-size:.82rem; color:var(--muted); margin:8px 0 0; }
.remind-err{ font-size:.86rem; color:#b3261e; margin:6px 0 0; }
.remind-done{ font-size:.95rem; color:var(--deep); font-weight:700; margin:0; }
.tagline{ text-align:center; margin:0 0 16px; display:flex; flex-direction:column; gap:2px; }
.tagline-lead{ font-family:var(--font-display); font-weight:900; font-size:1rem; color:var(--deep); letter-spacing:.01em; white-space:nowrap; }
.tagline-sub{ font-size:.8rem; color:var(--muted); line-height:1.35; }
.screen h2{
  font-family:var(--font-display); font-size:1.6rem; line-height:1.08;
  letter-spacing:-.035em; color:var(--deep); margin:0 0 7px;
}
.lead{ margin:0 0 17px; font-size:.98rem; line-height:1.4; color:var(--muted); font-weight:700; }

/* capture slots */
.photo-row{ display:flex; gap:8px; margin-bottom:12px; overflow-x:auto; scroll-snap-type:x mandatory; -webkit-overflow-scrolling:touch; padding-bottom:4px; }
.photo-row::-webkit-scrollbar{ height:5px; }
.photo-row::-webkit-scrollbar-thumb{ background:#d9d2ea; border-radius:3px; }
.photo-row > .photo-card{ flex:0 0 29%; scroll-snap-align:start; }
.photo-delete{
  position:absolute; top:5px; right:5px; z-index:3;
  width:26px; height:26px; border-radius:50%;
  background:rgba(20,20,18,.82); color:#fff; font-size:18px; line-height:26px;
  text-align:center; cursor:pointer; font-family:sans-serif; font-weight:400;
}
.add-photo-btn{
  display:block; width:100%; margin:0 0 16px; padding:11px 12px;
  background:transparent; border:1.5px dashed var(--line); border-radius:12px;
  color:var(--deep); font-family:var(--font-display); font-weight:700; font-size:.9rem;
  cursor:pointer;
}
.add-photo-btn:hover{ border-color:var(--accent); }
.photo-add{
  position:absolute; top:0; left:0; right:0; bottom:44px;
  display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:1px; z-index:1; pointer-events:none; color:var(--muted);
}
.photo-add-plus{ font-size:2rem; line-height:1; font-weight:300; color:var(--deep); }
.photo-add-text{ font-family:var(--font-display); font-weight:700; font-size:.9rem; color:var(--deep); }
.photo-add-sub{ font-size:.72rem; color:var(--muted); }
.chooser-backdrop{
  position:fixed; inset:0; z-index:50; background:rgba(10,18,15,.45);
  display:flex; align-items:flex-end; justify-content:center;
}
.chooser-sheet{
  width:100%; max-width:520px; background:#fff; border-radius:18px 18px 0 0;
  padding:12px; display:flex; flex-direction:column; gap:8px;
  box-shadow:0 -8px 30px rgba(0,0,0,.2);
}
.chooser-opt{
  width:100%; padding:16px; border:none; border-radius:12px;
  background:var(--deep); color:#fff; font-family:var(--font-display);
  font-weight:800; font-size:1rem; cursor:pointer;
}
.chooser-opt:last-of-type{ background:var(--accent); color:#142b25; }
.chooser-cancel{
  width:100%; padding:14px; border:none; border-radius:12px; background:#eee;
  color:var(--ink); font-family:var(--font-display); font-weight:700; font-size:.95rem; cursor:pointer;
}
.photo-card{
  position:relative; min-width:0; height:184px; border:2px solid #9ca9a3;
  border-radius:14px; background:#f0f3ef; overflow:hidden; display:flex;
  flex-direction:column; justify-content:flex-end;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.75); cursor:pointer;
  -webkit-tap-highlight-color:transparent; text-align:left; padding:0;
  font-family:var(--font-body); color:inherit;
}
.photo-card.filled{ border-color:var(--deep); }
.photo-card.dragging{ border-color:var(--accent); border-style:solid; background:var(--accent-soft); }
.photo-card .thumb{
  position:absolute; inset:0; background-size:cover; background-position:center;
}
.photo-card .thumb::after{
  content:""; position:absolute; inset:0;
  background:linear-gradient(180deg, rgba(8,20,16,.02), rgba(8,20,16,.42));
}
.photo-number{
  position:absolute; top:8px; left:8px; z-index:2; width:24px; height:24px;
  border-radius:8px; background:rgba(23,61,52,.92); color:#fff;
  font-family:var(--font-display); font-weight:900; font-size:.85rem;
  display:grid; place-items:center;
}
.photo-check{
  position:absolute; top:8px; right:8px; z-index:2; width:22px; height:22px;
  border-radius:50%; background:var(--ok); color:#fff; font-size:.8rem;
  display:none; place-items:center;
}
.photo-card.filled .photo-check{ display:grid; }
.empty-icon{
  position:absolute; top:50%; left:50%; transform:translate(-50%,-58%); z-index:1;
  width:34px; height:28px; border:2px solid #9ca9a3; border-radius:6px;
}
.empty-icon::before{
  content:""; position:absolute; top:-7px; left:50%; transform:translateX(-50%);
  width:12px; height:7px; border:2px solid #9ca9a3; border-bottom:none;
  border-radius:4px 4px 0 0;
}
.empty-icon::after{
  content:""; position:absolute; top:50%; left:50%; transform:translate(-50%,-50%);
  width:9px; height:9px; border-radius:50%; border:2px solid #9ca9a3;
}
.photo-copy{ position:relative; z-index:2; padding:8px 8px 9px; display:flex; flex-direction:column; gap:2px; }
.photo-card.filled .photo-copy{ color:#fff; }
.photo-label{ font-family:var(--font-display); font-weight:900; font-size:.82rem; line-height:1.05; }
.photo-instruction{ font-size:.68rem; line-height:1.15; font-weight:700; color:var(--muted); }
.photo-card.filled .photo-instruction{ color:rgba(255,255,255,.86); }
.scale-hint{ font-size:.8rem; color:var(--muted); margin:-6px 0 16px; font-style:italic; }

/* primary + secondary buttons */
.primary-button{
  width:100%; border:none; border-radius:var(--radius-md); cursor:pointer;
  background:var(--accent); color:#3a2708; font-family:var(--font-display);
  font-weight:900; font-size:1.05rem; letter-spacing:-.01em; padding:16px 18px;
  box-shadow:0 12px 26px rgba(229,155,47,.32); -webkit-tap-highlight-color:transparent;
}
.primary-button:disabled{ background:#e7e3d8; color:#a49f92; box-shadow:none; cursor:default; }
.ghost-button{
  width:100%; border:2px solid var(--line); border-radius:var(--radius-md);
  background:transparent; color:var(--deep); font-family:var(--font-display);
  font-weight:800; font-size:.98rem; padding:13px 18px; cursor:pointer; margin-top:10px;
}

/* optional context card (violet-zoned, one bound unit) */
.section-bar{
  display:flex; align-items:baseline; justify-content:space-between; gap:10px;
  background:var(--deep); color:#fff; border-radius:12px;
  padding:11px 15px; margin:0 0 15px;
}
.section-bar-title{ font-family:var(--font-display); font-weight:800; font-size:1rem; letter-spacing:.06em; color:#fff; }
.section-bar-note{ font-family:var(--font-body); font-weight:600; font-size:.92rem; color:#fff; white-space:nowrap; }
.section-bar-stack{ flex-direction:column; align-items:flex-start; gap:3px; }
.section-bar-stack .section-bar-note{ white-space:normal; font-weight:600; font-size:.86rem; color:#e8f0eb; }
.optional-panel{
  margin-top:20px; padding:0;
}
.optional-head{ display:flex; align-items:center; justify-content:space-between; margin-bottom:6px; }
.optional-head h3{ margin:0; font-family:var(--font-display); font-size:1.05rem; color:#3d2f66; }
.tag{
  font-family:var(--font-display); font-size:.68rem; font-weight:800; text-transform:uppercase;
  letter-spacing:.08em; color:#6b5aa0; background:#efeaff; border-radius:20px; padding:3px 9px;
}
.optional-copy{ margin:0 0 11px; font-size:.86rem; line-height:1.35; color:#4d5a55; font-weight:700; }
.field-label{ display:block; font-family:var(--font-display); font-weight:800; font-size:.92rem; color:var(--deep); margin:0 0 6px; }
.label-hint{ font-family:var(--font-body); font-weight:500; font-size:.78rem; color:var(--muted); letter-spacing:0; }
textarea#notes{
  width:100%; min-height:78px; resize:vertical; border:1.5px solid #d9d2ea; border-radius:12px;
  padding:10px 11px; font-family:var(--font-body); font-size:.92rem; color:var(--ink);
  background:#fff; line-height:1.4;
}
.zip-row{ margin-top:12px; }
input#zip{
  width:130px; border:1.5px solid #d9d2ea; border-radius:12px; padding:9px 11px;
  font-family:var(--font-body); font-size:.95rem; background:#fff;
}
.helper{ font-size:.75rem; color:var(--muted); margin-top:5px; }
textarea#notes:focus, input#zip:focus{ outline:2px solid #b7a6e6; outline-offset:1px; }

/* structured intake */
.intake-field{ margin-bottom:14px; }
.intake-hint{ font-size:.75rem; color:var(--muted); margin:0 0 7px; font-weight:600; }
.intake-text{
  width:100%; border:1.5px solid #d9d2ea; border-radius:12px; padding:10px 11px;
  font-family:var(--font-body); font-size:.92rem; color:var(--ink); background:#fff;
}
.intake-text:focus{ outline:2px solid #b7a6e6; outline-offset:1px; }
.opt-row{ display:flex; flex-wrap:wrap; gap:7px; }
.opt{
  border:1.5px solid #d9d2ea; background:#fff; color:var(--ink);
  border-radius:20px; padding:7px 13px; font-family:var(--font-body); font-size:.86rem;
  font-weight:600; cursor:pointer; user-select:none; transition:all .12s;
}
.opt:hover{ border-color:#b7a6e6; }
.opt.sel{ background:var(--deep); border-color:var(--deep); color:#fff; }
.intake-lead{ margin:2px 0 12px; font-size:.86rem; line-height:1.4; color:#4d5a55; font-weight:700; }

/* loading */
.loading-wrap{ padding:40px 20px; text-align:center; }
.clarify-card{
  background:#fff; border:1.5px solid #e4dcc9; border-radius:var(--radius-lg);
  padding:22px 20px 24px; margin-top:8px;
}
.clarify-badge{
  display:inline-block; font-family:var(--font-display); font-size:.68rem; font-weight:800;
  text-transform:uppercase; letter-spacing:.09em; color:#8a6d1f; background:#fbf1d6;
  border-radius:20px; padding:4px 11px; margin-bottom:13px;
}
.clarify-q{
  margin:0 0 8px; font-family:var(--font-display); font-size:1.28rem; line-height:1.3;
  color:var(--deep); font-weight:800;
}
.clarify-why{ margin:0 0 18px; font-size:.9rem; line-height:1.4; color:#4d5a55; font-weight:600; }
.clarify-opts{ display:flex; flex-direction:column; gap:9px; }
.clarify-opt{
  width:100%; text-align:left; border:1.5px solid #d9d2ea; background:#fff; color:var(--ink);
  border-radius:14px; padding:14px 16px; font-family:var(--font-body); font-size:1rem;
  font-weight:600; cursor:pointer; transition:all .12s;
}
.clarify-opt:hover{ border-color:var(--deep); background:#f6f4ef; }
.clarify-opt.ghost{ border-style:dashed; color:var(--muted); font-weight:600; }
.spinner{
  width:44px; height:44px; margin:0 auto 20px; border-radius:50%;
  border:4px solid var(--accent-soft); border-top-color:var(--accent);
  animation:spin 0.9s linear infinite;
}
@keyframes spin{ to{ transform:rotate(360deg); } }
.ready{ text-align:center; margin:2px 0 16px; }
.ready h1{ margin:0 0 4px; font-family:var(--font-display); font-weight:800; font-size:1.5rem; color:var(--deep); }
.ready p{ margin:0; color:var(--muted); }
.photo-row-ready{ justify-content:safe center; }
.price-now{ margin:18px 0 16px !important; font-size:1.15rem; padding:18px !important; }
.hero-badge small{ font-weight:600; font-size:.78rem; opacity:.9; }
.loading-note{ margin:12px auto 0; max-width:300px; font-size:.9rem; line-height:1.45; color:var(--muted); text-align:center; }
.my-items{ margin:0 0 20px; padding:14px; background:#fff; border:2px solid var(--deep); border-radius:var(--radius-md); }
.my-items h2{ margin:0 0 10px; font-family:var(--font-display); font-weight:800; font-size:1.05rem; color:var(--deep); }
.my-item{ display:flex; align-items:center; gap:12px; width:100%; margin:0 0 8px; padding:8px; background:#f1f5f2; border:0; border-radius:10px; font:inherit; color:var(--ink); text-align:left; cursor:pointer; }
.my-item img,.my-item-blank{ flex:none; width:54px; height:54px; border-radius:8px; object-fit:cover; background:var(--deep); color:#fff; display:grid; place-items:center; font-weight:800; }
.my-item-text{ flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; font-size:.95rem; line-height:1.25; }
.my-item-text span{ font-family:var(--font-display); font-weight:800; color:var(--deep); }
.my-item-open{ flex:none; padding:8px 12px; background:var(--deep); color:#fff; border-radius:8px; font-family:var(--font-display); font-weight:700; font-size:.85rem; }
.loading-msg{ font-family:var(--font-display); font-weight:800; font-size:1.05rem; color:var(--deep); }

/* consent gate */
.consent-card{
  border:2px solid var(--accent); background:var(--accent-soft);
  border-radius:var(--radius-lg); padding:18px; margin-top:6px;
}
.consent-card h2{ color:#7a4d0c; margin-top:0; }
.consent-copy{ font-size:.95rem; line-height:1.45; color:#5c4415; font-weight:700; margin:0 0 16px; }

/* result — price first */
.price-hero{
  background:var(--deep); color:#fff; border-radius:var(--radius-xl);
  padding:22px 20px 20px; box-shadow:var(--shadow); margin-bottom:16px;
}
.price-kicker{
  font-family:var(--font-display); text-transform:uppercase; letter-spacing:.13em;
  font-size:.72rem; font-weight:800; color:var(--accent); margin-bottom:10px;
}
.retail-label{ font-family:var(--font-display); font-size:.8rem; font-weight:700; color:rgba(255,255,255,.72); }
.retail-note{ font-size:.82rem; font-style:italic; color:rgba(255,255,255,.72); margin-top:4px; margin-bottom:6px; line-height:1.35; }
.retail-price{ font-family:var(--font-display); font-weight:900; font-size:3.1rem; line-height:1; letter-spacing:-.03em; margin:2px 0 12px; }
.wholesale-line{
  display:flex; align-items:baseline; gap:8px; padding-top:12px;
  border-top:1px solid rgba(255,255,255,.18);
}
.wholesale-label{ font-family:var(--font-display); font-size:.8rem; font-weight:700; color:rgba(255,255,255,.72); }
.wholesale-value{ font-family:var(--font-display); font-weight:900; font-size:1.35rem; }

.scenarios{ margin:0 0 18px; border-top:1px solid var(--line); padding-top:14px; }
.scenarios h3{ font-family:var(--font-display); font-size:.95rem; color:var(--deep); margin:0 0 8px; }
.scenario-row{ display:flex; justify-content:space-between; align-items:baseline; gap:12px; padding:6px 0; border-bottom:1px dotted var(--line); }
.scenario-cond{ font-size:.9rem; color:var(--muted); line-height:1.35; }
.scenario-val{ font-family:var(--font-display); font-weight:800; font-size:1rem; color:var(--deep); white-space:nowrap; text-align:right; }
.scenario-ws{ font-weight:600; font-size:.78rem; color:var(--muted); margin-top:2px; }
.scenarios-note{ font-size:.78rem; color:var(--muted); font-style:italic; margin:8px 0 0; }

.market-strip{
  display:flex; align-items:center; gap:12px; background:var(--blue-soft);
  border-radius:var(--radius-md); padding:13px 15px; margin-bottom:16px;
}
.market-dot{ font-size:1.2rem; color:var(--blue); }
.market-text b{ font-family:var(--font-display); }

.result-section{ margin-bottom:18px; }
.result-section h3{ font-family:var(--font-display); font-size:1.05rem; color:var(--deep); margin:0 0 6px; }
.result-section p{ margin:0; font-size:.96rem; line-height:1.45; }
.confidence{ display:flex; align-items:center; gap:9px; margin-top:12px; }
.confidence-label{ font-family:var(--font-display); font-weight:800; font-size:.78rem; color:var(--muted); }
.confidence-pill{
  font-family:var(--font-display); font-weight:800; font-size:.8rem; border-radius:20px; padding:4px 12px;
}
.pill-high{ background:#dff2e8; color:var(--ok); }
.pill-mod{ background:var(--accent-soft); color:#8a5a12; }
.pill-low{ background:#f4e2e2; color:#9a3b3b; }

details.why{ margin-bottom:18px; border-top:1px solid var(--line); padding-top:12px; }
details.why summary{
  font-family:var(--font-display); font-weight:800; color:var(--deep); cursor:pointer;
  list-style:none; font-size:.95rem;
}
details.why summary::-webkit-details-marker{ display:none; }
details.why summary::after{ content:" \\203A"; }
details.why[open] summary::after{ content:" \\2304"; }
.why-item{ margin-top:12px; }
.why-item b{ font-family:var(--font-display); display:block; font-size:.9rem; color:var(--deep); margin-bottom:2px; }
.why-item span{ font-size:.9rem; line-height:1.4; color:var(--muted); }
.cant-verify{ margin-top:14px; font-size:.85rem; color:#9a3b3b; line-height:1.4; }
.cant-verify-item{ margin-top:6px; }
.cant-verify-item b{ display:block; font-size:.85rem; margin-bottom:1px; }
.cant-verify-item span{ display:block; font-size:.85rem; line-height:1.4; }

.value-only{
  margin-top:6px; padding:12px 14px; background:#f0f3ef; border-radius:var(--radius-md);
  font-size:.82rem; line-height:1.4; color:var(--muted); font-style:italic;
}

/* feedback gate */
.feedback-card{
  margin-top:18px; border:1.5px solid var(--line); background:var(--surface);
  border-radius:var(--radius-lg); padding:16px 16px 18px;
}
.feedback-card h3{ font-family:var(--font-display); font-size:1.05rem; color:var(--deep); margin:0 0 4px; }
.feedback-sub{ font-size:.82rem; color:var(--muted); margin:0 0 14px; }
.fq{ margin-bottom:14px; }
.fq .q{ font-family:var(--font-display); font-weight:800; font-size:.9rem; color:var(--ink); margin-bottom:7px; }
.chip-row{ display:flex; gap:8px; flex-wrap:wrap; }
.chip{
  border:1.5px solid var(--line); background:#fff; border-radius:20px; padding:7px 14px;
  font-family:var(--font-display); font-weight:700; font-size:.85rem; cursor:pointer; color:var(--ink);
}
.chip.sel{ background:var(--deep); color:#fff; border-color:var(--deep); }
textarea.fb-note{
  width:100%; min-height:50px; resize:vertical; border:1.5px solid var(--line);
  border-radius:12px; padding:9px 11px; font-family:var(--font-body); font-size:.9rem; margin-top:2px;
}

.error-box{
  background:#f7e6e6; border:1.5px solid #e0b4b4; border-radius:var(--radius-md);
  padding:14px 15px; color:#8a2f2f; font-size:.92rem; line-height:1.4; margin-bottom:14px; font-weight:700;
}
.limit-box{
  margin-top:20px; text-align:center; padding:22px 18px; background:var(--accent-soft);
  border-radius:var(--radius-lg); border:1.5px solid var(--accent);
}
.limit-box h3{ font-family:var(--font-display); color:#7a4d0c; margin:0 0 6px; }
.limit-box p{ font-size:.9rem; color:#5c4415; margin:0; font-weight:700; }
.count-note{ text-align:center; font-size:1rem; font-weight:700; color:var(--deep); margin-top:14px; }
.plans-btn{
  display:block; width:100%; margin:16px 0 2px; background:var(--surface);
  color:var(--deep); border:2px solid var(--accent); border-radius:999px;
  font-family:var(--font-display); font-weight:800; font-size:1.02rem;
  letter-spacing:.01em; padding:13px 18px; text-align:center; cursor:pointer;
  box-shadow:0 1px 5px rgba(0,0,0,.08); -webkit-tap-highlight-color:transparent;
}
.plans-btn:active{ transform:scale(.98); }
.acct-line{ text-align:center; font-size:.78rem; color:var(--muted); margin-top:6px; line-height:1.6; }
.link-btn{
  background:none; border:none; padding:2px 4px; color:var(--deep); text-decoration:underline;
  font-family:var(--font-body); font-size:inherit; font-weight:700; cursor:pointer;
}
.acct-box{
  margin-top:20px; padding:22px 18px; background:var(--surface); border-radius:var(--radius-lg);
  border:1.5px solid var(--line);
}
.acct-box h3{ font-family:var(--font-display); color:var(--deep); margin:0 0 6px; font-size:1.25rem; }
.acct-box p{ font-size:.95rem; color:var(--ink); margin:0 0 14px; line-height:1.45; }
.acct-input{
  width:100%; border:1.5px solid var(--line); border-radius:12px; padding:13px 12px;
  font-family:var(--font-body); font-size:1.05rem; background:#fff; margin-bottom:12px;
}
.acct-input.code{ font-family:var(--font-display); font-size:1.5rem; letter-spacing:.3em; text-align:center; }
.acct-box .primary-button{ width:100%; margin:0; }
.acct-box .primary-button:disabled{ opacity:.55; cursor:default; }
.acct-links{ display:flex; justify-content:space-between; gap:8px; margin-top:12px; font-size:.86rem; }
.hero-id{ font-family:var(--font-display); font-weight:800; font-size:1.25rem; line-height:1.25; margin:2px 0 14px; }
.details-toggle{
  width:100%; margin:12px 0; padding:13px; border-radius:var(--radius-md); border:1.5px solid var(--line);
  background:var(--surface); color:var(--deep); font-family:var(--font-body); font-size:1rem; font-weight:700; cursor:pointer;
}
.legal-links{ display:flex; justify-content:center; flex-wrap:wrap; gap:4px 16px; margin-top:14px; font-size:.82rem; }
.legal-links a{ color:var(--muted); }
.plan-list{ display:flex; flex-direction:column; gap:12px; }
.plan-card{ border:1.5px solid var(--line); border-radius:var(--radius-md); padding:14px; background:#fff; }
.plan-head{ display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; }
.plan-name{ font-family:var(--font-display); font-weight:800; font-size:1.2rem; color:var(--deep); }
.plan-price{ font-family:var(--font-display); font-weight:900; font-size:1.5rem; color:var(--deep); line-height:1; }
.plan-price small{ font-size:1rem; font-weight:700; color:var(--muted); }
.plan-detail{ margin:8px 0 16px !important; }
.plan-card.plan-current{ border-color:var(--accent); border-width:2px; background:#fffdf6; }
.plan-badge{
  display:inline-block; margin-left:8px; vertical-align:middle;
  background:var(--accent); color:var(--deep); font-family:var(--font-display);
  font-weight:800; font-size:.68rem; letter-spacing:.03em; text-transform:uppercase;
  padding:3px 8px; border-radius:999px;
}
.plan-current-btn{
  width:100%; margin:0; padding:12px; border-radius:var(--radius-md);
  border:1.5px dashed var(--accent); background:transparent; color:var(--deep);
  font-family:var(--font-body); font-size:.95rem; font-weight:700; cursor:default;
}
.cancel-row{ text-align:center; margin-top:14px; font-size:.86rem; color:var(--muted); }
.notice{ background:var(--blue-soft); border:1.5px solid #b9d6e4; color:var(--blue); border-radius:var(--radius-md);
  padding:12px 14px; font-size:.9rem; font-weight:700; margin-bottom:14px; }
`;

/* ---- wait-message tracks (kept lightweight; engine unchanged) ---------- */
const COMMON_MSGS = [
  "Reading the photos\u2026",
  "Identifying exactly what it is\u2026",
  "Checking what these actually sell for\u2026",
  "Sorting asking prices from real ones\u2026",
  "Pricing it out honestly\u2026",
];
const COLLECTIBLE_MSGS = [
  "Reading the photos\u2026",
  "This looks collectible \u2014 taking a closer look\u2026",
  "Hunting for the maker's mark\u2026",
  "Identifying the pattern and era\u2026",
  "Digging up sold comps\u2026",
  "Cross-checking auction records\u2026",
  "Separating real sales from wishful asks\u2026",
  "Throwing out the fantasy asking prices\u2026",
  "Checking how rare this actually is\u2026",
  "Weighing condition, size, and rarity\u2026",
  "Reading the market for this maker\u2026",
  "Reasoning it through like an appraiser\u2026",
  "Sanity-checking against realized prices\u2026",
  "Pinning down the honest range\u2026",
  "Almost there \u2014 finalizing the estimate\u2026",
];

export default function App() {
  // photos[i] = { src, data, mediaType } or null, indexed by slot (0..4)
  const [photos, setPhotos] = useState([null, null, null, null, null]);
  const [extraVisible, setExtraVisible] = useState(0); // 0..2 extra slots revealed
  const [chooserSlot, setChooserSlot] = useState(null); // slot awaiting camera/gallery choice (mobile)
  const [notes, setNotes] = useState("");
  const [zip, setZip] = useState("");
  // Structured intake (shown after photos). All optional; assembled into notes on submit.
  const [whatIsIt, setWhatIsIt] = useState("");
  const [material, setMaterial] = useState("");   // single-select
  const [sizeText, setSizeText] = useState("");
  const [markings, setMarkings] = useState("");    // single-select
  const [condition, setCondition] = useState("");   // single-select grade
  const [damage, setDamage] = useState([]);         // multi-select defects
  const [origin, setOrigin] = useState("");

  const [phase, setPhase] = useState("capture"); // capture | loading | clarify | result | limit
  const [autoRun, setAutoRun] = useState(false); // price as soon as the account allows it (after the email code or a purchase)
  const [items, setItems] = useState(store.getItems); // results priced on this device, newest first
  const [allItems, setAllItems] = useState(false);
  const photoCountRef = useRef(0);
  const [clarify, setClarify] = useState(null); // { jobId, klass, question, options, whyItMatters }
  // Feature B: post-result follow-up conversation
  const [followMsg, setFollowMsg] = useState("");
  const [followPhoto, setFollowPhoto] = useState(null); // {data, mediaType}
  const [followThread, setFollowThread] = useState([]); // [{role:'user'|'tool', text}]
  const [followBusy, setFollowBusy] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const [flashFeedback, setFlashFeedback] = useState(false);
  const feedbackRef = useRef(null);
  const currentJobRef = useRef({ jobId: null, klass: null });
  const [loadingMsg, setLoadingMsg] = useState(COMMON_MSGS[0]);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [isSample, setIsSample] = useState(false);
  const [costInfo, setCostInfo] = useState(null);
  const [timing, setTiming] = useState(null);
  const [consent, setConsent] = useState(null); // { jobId, photoCount }

  const [count, setCount] = useState(0); // valuations completed this visit (rotates the feedback questions)
  // What this person can do, from the server: { mode, remaining, limit, needs, email, ... }
  const [acct, setAcct] = useState(null);
  const usageLoaded = !!acct;
  const unlimited = !!(acct && acct.unlimited);
  const family = !!(acct && acct.family);
  const capped = !!(acct && !acct.unlimited && acct.remaining === 0);
  const ticketRef = useRef(null);
  const [signin, setSignin] = useState({ step: "email", email: "", code: "", busy: false, err: "", reason: "free", plan: "" });
  const [planBusy, setPlanBusy] = useState(false);
  const [confirmRefund, setConfirmRefund] = useState("");
  const [planErr, setPlanErr] = useState("");
  const [notice, setNotice] = useState("");
  // Paying subscribers can answer the survey but are never required to.
  const feedbackRequired = REQUIRE_FEEDBACK && !(acct && (acct.mode === "subscriber" || acct.unlimited));
  const [fbFree, setFbFree] = useState({ text: "", sent: false, busy: false });
  const prevPhaseRef = useRef("capture");
  const [needsFeedback, setNeedsFeedback] = useState(false);
  const [fb, setFb] = useState({ reliable: null, rot: null, note: "" });
  // True when the plans screen was opened voluntarily (browsing), not because
  // the person ran out. Controls the headings on the subscribe screen.
  const [plansBrowse, setPlansBrowse] = useState(false);
  // Two-step confirm before cancelling a subscription.
  const [confirmCancel, setConfirmCancel] = useState(false);

  const captureIndexRef = useRef(0);
  const cameraInputRef = useRef(null);
  const followPhotoInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const msgTimer = useRef(null);
  const trackKlassRef = useRef(null);
  const [dragSlot, setDragSlot] = useState(null); // slot index being dragged over (desktop)
  // Desktop = has a fine pointer + hover (mouse). Phones/tablets fail this, so DnD stays off there.
  const isDesktop = typeof window !== "undefined" &&
    window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  const showCost = (() => {
    try { return new URLSearchParams(window.location.search).get("debug") === "cost"; }
    catch { return false; }
  })();

  // "Add to Home Screen". On a phone that hasn't installed the app yet we
  // always show the button. If Chrome has offered its native install prompt
  // (captured in index.html as window.__pwaPrompt), the button fires it in one
  // tap. Chrome often doesn't offer it, and iPhone never does, so otherwise the
  // button shows the manual steps for that phone. Hidden once already installed.
  const ua = typeof navigator !== "undefined" ? (navigator.userAgent || "") : "";
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isAndroid = /android/i.test(ua);
  const isMobile = isIos || isAndroid;
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isStandalone, setIsStandalone] = useState(() => {
    try { return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true; }
    catch { return false; }
  });
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [remind, setRemind] = useState({ open: false, email: "", busy: false, done: false, err: "", optIn: false });
  const [signinOptIn, setSigninOptIn] = useState(false);
  const saveReminder = async () => {
    const email = remind.email.trim();
    if (!email) return;
    setRemind((r) => ({ ...r, busy: true, err: "" }));
    try {
      const r = await fetch("/.netlify/functions/remind", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, optIn: remind.optIn }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || "Couldn't save that. Try again.");
      trackStep("remind_set");
      setRemind((x) => ({ ...x, busy: false, done: true }));
    } catch (e) {
      setRemind((x) => ({ ...x, busy: false, err: e.message || "Couldn't save that. Try again." }));
    }
  };
  useEffect(() => {
    if (!acct) return;
    let off = false;
    try {
      if (new URLSearchParams(window.location.search).get("notrack")) localStorage.setItem("ua_notrack", "1");
      off = localStorage.getItem("ua_notrack") === "1" || !!localStorage.getItem("ua_key");
    } catch { /* ignore */ }
    if (["unlimited", "family", "subscriber"].includes(acct.mode)) off = true;
    trafficSource(); // remember where this visit came from before the URL changes
    trackingOff = off;
    trackStep("visit");
  }, [acct]);
  // Engagement: how long people stay, and whether they scroll down the page at all.
  useEffect(() => {
    const t1 = setTimeout(() => { if (document.visibilityState === "visible") trackStep("stayed_10s"); }, 10000);
    const t2 = setTimeout(() => { if (document.visibilityState === "visible") trackStep("stayed_30s"); }, 30000);
    const onScroll = () => { if (window.scrollY > 250) { trackStep("scrolled_down"); window.removeEventListener("scroll", onScroll); } };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { clearTimeout(t1); clearTimeout(t2); window.removeEventListener("scroll", onScroll); };
  }, []);
  // One-tap "tips on what sells" card under a result, for signed-in people.
  // The server says whether to offer it (once per account, never if already on the list).
  const [tipsCard, setTipsCard] = useState(null); // null | "offer" | "busy" | "joined" | "error"
  const tipsChecked = useRef(false);
  useEffect(() => {
    if (phase !== "result" || isSample || tipsChecked.current) return;
    if (!acct || !acct.email || acct.unlimited || !getToken()) return;
    tipsChecked.current = true;
    postJSON("/.netlify/functions/tips", { token: getToken(), action: "status" })
      .then(({ ok, data }) => { if (ok && data.offer) { setTipsCard("offer"); trackStep("tips_offered"); } })
      .catch(() => {});
  }, [phase, isSample, acct]);
  const answerTips = async (yes) => {
    if (!yes) { setTipsCard(null); postJSON("/.netlify/functions/tips", { token: getToken(), action: "decline" }).catch(() => {}); return; }
    setTipsCard("busy");
    try {
      const { ok } = await postJSON("/.netlify/functions/tips", { token: getToken(), action: "join" });
      if (!ok) throw new Error("x");
      trackStep("tips_joined");
      setTipsCard("joined");
    } catch { setTipsCard("error"); }
  };
  useEffect(() => {
    if (phase === "result" && !isSample) trackStep("result_shown");
    if (phase === "signin" && signin.reason === "free") trackStep("email_screen");
  }, [phase, signin.reason, isSample]);
  useEffect(() => {
    if (window.__pwaPrompt) setInstallPrompt(window.__pwaPrompt);
    const onReady = () => setInstallPrompt(window.__pwaPrompt || null);
    const onPrompt = (e) => { e.preventDefault(); window.__pwaPrompt = e; setInstallPrompt(e); };
    const onInstalled = () => { window.__pwaPrompt = null; setInstallPrompt(null); setShowInstallHelp(false); setIsStandalone(true); };
    window.addEventListener("pwapromptready", onReady);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("pwapromptready", onReady);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  const addToHomeScreen = async () => {
    const p = installPrompt || window.__pwaPrompt;
    if (p && p.prompt) {
      try { p.prompt(); await p.userChoice; } catch { /* ignore */ }
      window.__pwaPrompt = null;
      setInstallPrompt(null);
    } else {
      setShowInstallHelp((v) => !v);
    }
  };

  useEffect(() => () => clearInterval(msgTimer.current), []);

  // Keep the bottom "Price this item" bar above the on-screen keyboard.
  // Android Chrome handles this via interactive-widget in index.html; on
  // iPhone the keyboard overlays the page, so measure it and lift the bar.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const layoutH = document.documentElement.clientHeight;
      const covered = Math.max(0, layoutH - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty("--kb-offset", covered > 80 ? covered + "px" : "0px");
    };
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    update();
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  // On load: read the real used-count (and key status) from the server so the
  // remaining-count note is correct across visits, not reset each time.
  const refreshAccount = async () => {
    try {
      const { data: u } = await postJSON("/.netlify/functions/usage", {
        deviceId: getDeviceId(), key: getAccessKey(), token: getToken(), action: "check",
      });
      if (u && u.mode) {
        // A token the server no longer recognizes means signed out.
        if (getToken() && !u.email && u.mode === "anon") setToken("");
        setAcct(u);
        return u;
      }
    } catch (e) { /* non-fatal */ }
    setAcct((a) => a || { mode: "anon", remaining: null });
    return null;
  };

  useEffect(() => {
    (async () => {
      // Back from Stripe's payment page?
      let checkout = null;
      try {
        const params = new URLSearchParams(window.location.search);
        checkout = params.get("checkout");
        var kind = params.get("kind") || "";
        if (checkout) {
          params.delete("checkout");
          params.delete("kind");
          const qs = params.toString();
          window.history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : ""));
        }
      } catch { /* ignore */ }
      const [u, draft] = await Promise.all([refreshAccount(), store.loadDraft()]);
      // Put back an unfinished item.
      if (draft && Array.isArray(draft.photos)) {
        setPhotos((cur) => (cur.some(Boolean) ? cur : draft.photos.map((p) => (p ? { ...p, src: `data:${p.mediaType};base64,${p.data}` } : null))));
        setExtraVisible((n) => Math.max(n, draft.extraVisible || 0));
        const f = draft.fields || {};
        setWhatIsIt(f.whatIsIt || ""); setMaterial(f.material || ""); setSizeText(f.sizeText || ""); setMarkings(f.markings || "");
        setCondition(f.condition || ""); setDamage(f.damage || []); setOrigin(f.origin || ""); setNotes(f.notes || ""); setZip(f.zip || "");
        if (draft.details) setShowDetails(true);
      }
      setRestored(true);
      // Opened the shared family link and not signed in yet: ask for the email first.
      if (u && u.familyInvite && !checkout) routeNeeds("signin", u);
      else if (!checkout) {
        const job = store.get("pending");
        const si = store.get("signin", 10 * 60 * 1000);
        const viewing = store.get("viewing");
        if (job) { if (await resumeJob(job)) return; }
        else if (viewing) { if (await openItem(viewing)) return; } // closed while looking at a price: back to it
        else if (si && u && u.mode === "anon") {
          // Left to read the email: back to the code box.
          setSignin((x) => ({ ...x, step: "code", email: si.email, reason: si.reason, plan: si.plan || "", code: "", err: "" }));
          setPhase("signin");
        }
      }
      if (checkout === "cancel") setNotice("Payment canceled. You weren't charged.");
      if (checkout === "success") {
        // Stripe confirms the payment to the server a few seconds after it goes through.
        const isPack = kind === "pack10";
        const before = (u && u.packLeft) || 0;
        const done = (v) => v && (isPack ? (v.packLeft || 0) > before : v.mode === "subscriber");
        if (!done(u) || !isPack) {
          if (!done(u)) setNotice(isPack ? "Payment received. Adding your valuations\u2026" : "Payment received. Turning on your subscription\u2026");
          for (let i = 0; i < 20 && !done(u); i++) {
            await sleep(2000);
            if (done(await refreshAccount())) break;
          }
        }
        const v = await refreshAccount();
        if (!done(v)) setNotice("Payment received. If your valuations don't show yet, reload the page in a minute.");
        else if (isPack) setNotice(`Your valuations are ready — you have ${v.remaining} now.`);
        else setNotice(`Your ${v.plan === "pro" ? "Pro" : "Basic"} subscription is on. You have ${v.remaining} valuations this month.`);
        // They were pricing something when they went to pay: finish it.
        if (done(v) && draft && store.get("want", 60 * 60 * 1000)) setAutoRun(true);
      }
    })();
  }, []);

  // Save the unfinished item as it changes; drop it once it's priced or cleared.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!restored) return;
    if (phase === "result" || !photos.some(Boolean)) { store.clearDraft(); return; }
    const t = setTimeout(() => store.saveDraft({
      photos: photos.map((p) => (p ? { data: p.data, mediaType: p.mediaType } : null)), extraVisible, details: showDetails,
      fields: { whatIsIt, material, sizeText, markings, condition, damage, origin, notes, zip },
    }), 250);
    return () => clearTimeout(t);
  }, [restored, phase, photos, extraVisible, showDetails, whatIsIt, material, sizeText, markings, condition, damage, origin, notes, zip]);

  // Remember which price is on screen, so reopening the app returns to it.
  useEffect(() => {
    if (!restored) return;
    if (phase === "result" && !isSample && currentJobRef.current.jobId) store.put("viewing", { jobId: currentJobRef.current.jobId });
    else if (phase === "capture") store.put("viewing", null);
  }, [restored, phase, isSample]);

  // Continue straight to the price after the email code or a purchase.
  useEffect(() => {
    if (!autoRun || !acct || !photos.some(Boolean)) return;
    setAutoRun(false);
    setPhase("loading");
    startTrack("common");
    startValuation();
  }, [autoRun, acct, photos]);

  // Submit the sign-in code as soon as all 6 digits are in.
  useEffect(() => {
    if (phase === "signin" && signin.step === "code" && signin.code.length === 6 && !signin.busy && !signin.err) checkCode();
  }, [phase, signin.step, signin.code]);

  // A price was being worked out when the page was closed or reloaded.
  // True if the person was taken back to it.
  const resumeJob = async (job) => {
    const look = async () => { try { const r = await fetch(`/.netlify/functions/result?jobId=${encodeURIComponent(job.jobId)}`); return r.ok ? await r.json() : null; } catch { return null; } };
    let d = await look();
    if (d && d.unknown) { await sleep(3000); d = await look(); }
    if (!d) return false; // offline: keep the marker and try again next time
    const stale = Date.now() - job.at > 6 * 60 * 1000 && (d.status === "pending" || d.status === "processing");
    if (d.unknown || stale || d.status === "error" || d.status === "no_item" || d.status === "limit") {
      store.put("pending", null);
      ticketRef.current = job.ticket || null;
      await releaseTicket(); // gives it back if it never started
      setNotice("Your last item didn't finish. If your photos are still here, tap Price this item to try again.");
      return false;
    }
    photoCountRef.current = job.photoCount || 0;
    runPipeline({ jobId: job.jobId, attach: true, retry: true });
    return true;
  };

  // Reopen a finished price.
  const openItem = async (it) => {
    try {
      const r = await fetch(`/.netlify/functions/result?jobId=${encodeURIComponent(it.jobId)}`);
      const d = await r.json();
      if (d.status !== "done" || !d.result) throw new Error("gone");
      setIsSample(false);
      currentJobRef.current = { jobId: it.jobId, klass: d.timing?.lane || "collectible" };
      setFollowThread([]); setResult(d.result); setCostInfo(d.cost || null); setTiming(d.timing || null); setNeedsFeedback(false);
      setPhase("result"); window.scrollTo(0, 0);
      return true;
    } catch { store.put("viewing", null); setNotice("Couldn't open that result. Check your connection and try again."); return false; }
  };

  // A valuation that never started gives its count back (the server only
  // allows this for a ticket no job has used). Failed jobs are given back by
  // the server itself; this refreshes the count shown either way.
  const releaseTicket = async () => {
    const t = ticketRef.current;
    ticketRef.current = null;
    try {
      if (t) await postJSON("/.netlify/functions/usage", { deviceId: getDeviceId(), key: getAccessKey(), token: getToken(), action: "release", ticket: t });
    } catch { /* ignore */ }
    refreshAccount();
  };

  const sendGeneralFeedback = async () => {
    const text = fbFree.text.trim();
    if (!text || fbFree.busy) return;
    setFbFree((f) => ({ ...f, busy: true }));
    try {
      await postJSON("/.netlify/functions/feedback", {
        kind: "general", change: text, version: APP_VERSION,
        email: acct && acct.email ? acct.email : "", plan: acct ? acct.mode : "",
      });
      setFbFree({ text: "", sent: true, busy: false });
    } catch {
      setFbFree((f) => ({ ...f, busy: false }));
    }
  };
  const openFeedback = () => { prevPhaseRef.current = phase; setFbFree({ text: "", sent: false, busy: false }); setPhase("feedback"); };

  // Sends the person to the right screen when they're out of valuations.
  const routeNeeds = (needs, u) => {
    if (needs === "signin") { setSignin((s) => ({ ...s, step: "email", code: "", err: "", reason: u && u.familyInvite ? "family" : "free" })); setPhase("signin"); }
    else if (needs === "free_full" || needs === "subscribe" || needs === "month_done" || needs === "family_done") { setPlanErr(""); setPlansBrowse(false); setPhase("subscribe"); }
    else setPhase("limit");
  };

  // Opens the plans screen on purpose (from the "Plans & Pricing" button),
  // whatever the person's current balance. Anyone can view prices; buying
  // routes a not-signed-in person to sign in (handled by the checkout action).
  const openPlans = () => {
    trackStep("plans_opened");
    setPlanErr(""); setConfirmCancel(false); setPlansBrowse(true); setPhase("subscribe");
  };

  const sendCode = async () => {
    const email = signin.email.trim();
    if (!email || signin.busy) return;
    setSignin((s) => ({ ...s, busy: true, err: "" }));
    try {
      const { ok, data } = await postJSON("/.netlify/functions/auth-start", { email, optIn: signinOptIn });
      if (!ok) { setSignin((s) => ({ ...s, busy: false, err: data.error || "Couldn't send the code. Try again." })); return; }
      trackStep("email_sent");
      store.put("signin", { email, reason: signin.reason, plan: signin.plan });
      setSignin((s) => ({ ...s, busy: false, step: "code", code: "", err: "" }));
    } catch {
      setSignin((s) => ({ ...s, busy: false, err: "Couldn't reach the server. Check your connection." }));
    }
  };

  const checkCode = async () => {
    if (signin.code.replace(/\D/g, "").length !== 6 || signin.busy) return;
    // If they came here to buy, resume that purchase once signed in.
    const resumePlan = signin.reason === "buy" ? signin.plan : "";
    setSignin((s) => ({ ...s, busy: true, err: "" }));
    try {
      const { ok, data } = await postJSON("/.netlify/functions/auth-verify", { email: signin.email.trim(), code: signin.code });
      if (!ok || !data.token) { setSignin((s) => ({ ...s, busy: false, err: data.error || "That code didn't work." })); return; }
      setToken(data.token);
      store.put("signin", null);
      trackStep("signed_in");
      const u = await refreshAccount();
      setSignin((s) => ({ ...s, busy: false, step: "email", code: "", reason: "free", plan: "" }));
      // Show the plans screen while the payment page opens, so any error appears there.
      if (resumePlan) { setPlansBrowse(true); setPhase("subscribe"); await accountAction("checkout", resumePlan); return; }
      if (u && u.allowed === false && u.needs && u.needs !== "signin") routeNeeds(u.needs);
      else {
        if (u && u.mode === "subscriber") setNotice(`Signed in. You have ${u.remaining} valuations left this month.`);
        else if (u && u.remaining) setNotice(`Signed in. You have ${u.remaining} free valuation${u.remaining === 1 ? "" : "s"}.`);
        // They had tapped "Price this item": go straight to the price.
        if (store.get("want", 60 * 60 * 1000) && u && u.allowed && canPrice) { setNotice(""); setAutoRun(true); }
        else setPhase("capture");
      }
    } catch {
      setSignin((s) => ({ ...s, busy: false, err: "Couldn't reach the server. Check your connection." }));
    }
  };

  const openSignin = () => {
    setSignin({ step: "email", email: "", code: "", busy: false, err: "", reason: "voluntary" });
    setPhase("signin");
  };

  const accountAction = async (action, plan, packId) => {
    setPlanBusy(plan || action); setPlanErr("");
    try {
      const { ok, data } = await postJSON("/.netlify/functions/account", { token: getToken(), action, plan, packId, key: getAccessKey() });
      if (data && data.signedOut) {
        setToken(""); await refreshAccount(); setPlanBusy(false);
        // A not-signed-in person who tapped a plan: send them to email entry
        // framed as checkout, and remember the plan so we resume it after.
        if (action === "checkout") { setSignin((s) => ({ ...s, step: "email", code: "", err: "", reason: "buy", plan })); setPhase("signin"); }
        else routeNeeds("signin");
        return;
      }
      if (!ok) { setPlanErr(data.error || "Something went wrong. Try again."); setPlanBusy(false); return; }
      if (action === "signout") {
        setToken(""); await refreshAccount(); setPlanBusy(false); setNotice("Signed out."); setPhase("capture"); return;
      }
      if (data.url) { window.location.href = data.url; return; }
      // In-app subscription changes: refresh the account and confirm.
      if (action === "refund") {
        setConfirmRefund("");
        await refreshAccount();
        setNotice(`Refunded ${acct && acct.familyPrice ? FAMILY_PRICE.pack10 : "$4.99"}. It goes back to your card in 5 to 10 business days.`);
        setPlanBusy(false);
        return;
      }
      if (action === "switch" || action === "cancel" || action === "resume") {
        setConfirmCancel(false);
        await refreshAccount();
        if (action === "switch") setNotice(data.plan === "pro" ? "You're on Pro now — 50 valuations a month." : "You're on Basic now — 25 valuations a month.");
        else if (action === "cancel") setNotice("Your subscription will end at the close of this billing period. You keep your valuations until then.");
        else setNotice("Your subscription is back on.");
      }
      setPlanBusy(false);
    } catch {
      setPlanErr("Couldn't reach the server. Check your connection.");
      setPlanBusy(false);
    }
  };

  /* ---- wait-message cycling ---- */
  const startTrack = (klass) => {
    clearInterval(msgTimer.current);
    trackKlassRef.current = klass;
    const msgs = klass === "collectible" ? COLLECTIBLE_MSGS : COMMON_MSGS;
    let i = 0;
    setLoadingMsg(msgs[0]);
    msgTimer.current = setInterval(() => {
      // Advance through the list, then gently loop back so a long wait
      // keeps cycling instead of freezing on the last line.
      i = (i + 1) % msgs.length;
      setLoadingMsg(msgs[i]);
    }, 3000);
  };
  const stopTrack = () => { clearInterval(msgTimer.current); trackKlassRef.current = null; };

  /* ---- photo capture (reuses v37 client-side compression) ---- */
  const openPicker = (slotIndex, useCamera) => {
    captureIndexRef.current = slotIndex;
    const ref = useCamera ? cameraInputRef : fileInputRef;
    if (ref.current) ref.current.click();
  };

  // On mobile, tapping a slot offers camera OR gallery via a small sheet.
  // Desktop taps browse files directly (drag-drop also works).
  const onSlotTap = (slotIndex) => {
    if (isDesktop) { openPicker(slotIndex, false); return; }
    setChooserSlot(slotIndex);
  };
  const chooseSource = (useCamera) => {
    const slot = chooserSlot;
    setChooserSlot(null);
    if (slot === null) return;
    openPicker(slot, useCamera);
  };

  /* ---- desktop drag-and-drop onto a specific photo slot ---- */
  const onSlotDragOver = (slotIndex) => (e) => {
    if (!isDesktop) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (dragSlot !== slotIndex) setDragSlot(slotIndex);
  };
  const onSlotDragLeave = (slotIndex) => (e) => {
    if (!isDesktop) return;
    e.preventDefault();
    setDragSlot((cur) => (cur === slotIndex ? null : cur));
  };
  const onSlotDrop = (slotIndex) => (e) => {
    if (!isDesktop) return;
    e.preventDefault();
    setDragSlot(null);
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    const imageFile = Array.from(files).find((f) => f.type && f.type.indexOf("image/") === 0);
    if (!imageFile) { setError("That's not an image file. Drop a JPG or PNG."); return; }
    captureIndexRef.current = slotIndex;
    handleFile([imageFile]);
  };

  const handleFile = (fileList) => {
    if (!fileList || !fileList.length) return;
    trackStep("photo_added");
    const startSlot = captureIndexRef.current;
    const MAX_EDGE = 1024, QUALITY = 0.8;

    // Figure out which slots we can fill: the tapped slot, then any empty
    // slots after it, up to MAX_PHOTOS. This lets a user pick several photos
    // at once from the gallery and have them land in order.
    const images = Array.from(fileList).filter(
      (f) => !f.type || f.type.indexOf("image/") === 0 || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name || "")
    );
    if (!images.length) { setError("No image files found. Pick JPG, PNG, or HEIC photos."); return; }

    const processOne = (file, slot) => new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const dataUrl = ev.target.result;
        if (typeof dataUrl !== "string" || dataUrl.indexOf(",") === -1) { resolve(); return; }
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          if (width > MAX_EDGE || height > MAX_EDGE) {
            if (width >= height) { height = Math.round((height * MAX_EDGE) / width); width = MAX_EDGE; }
            else { width = Math.round((width * MAX_EDGE) / height); height = MAX_EDGE; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width; canvas.height = height;
          canvas.getContext("2d").drawImage(img, 0, 0, width, height);
          const outUrl = canvas.toDataURL("image/jpeg", QUALITY);
          setPhotos((prev) => {
            const next = prev.slice();
            next[slot] = { src: outUrl, data: outUrl.split(",")[1], mediaType: "image/jpeg" };
            return next;
          });
          resolve();
        };
        img.onerror = () => resolve();
        img.src = dataUrl;
      };
      reader.onerror = () => resolve();
      reader.readAsDataURL(file);
    });

    setPhotos((prev) => {
      // Build the list of target slots: start at the tapped slot, then fill
      // forward into any empty slot, never exceeding MAX_PHOTOS total.
      const targets = [];
      let s = startSlot;
      for (let k = 0; k < images.length && s < MAX_PHOTOS; k++) {
        // find next usable slot >= s: the tapped one, or the next empty one
        while (s < MAX_PHOTOS && s !== startSlot && prev[s]) s++;
        if (s >= MAX_PHOTOS) break;
        targets.push(s);
        s++;
      }
      // reveal extra slots so any filled beyond the first 3 are visible
      const highest = targets.length ? targets[targets.length - 1] : startSlot;
      if (highest >= 3) setExtraVisible(Math.max(0, highest - 2));
      // kick off processing (async); each writes its own slot
      images.slice(0, targets.length).forEach((file, i) => processOne(file, targets[i]));
      return prev; // actual photo writes happen in processOne
    });
    setError(null);
  };

  // Read + downsize a photo for the follow-up (stores {data, mediaType}).
  const handleFollowPhoto = (fileList) => {
    if (!fileList || !fileList.length) return;
    const file = fileList[0];
    const MAX_EDGE = 1024, QUALITY = 0.8;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target.result;
      if (typeof dataUrl !== "string" || dataUrl.indexOf(",") === -1) return;
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > MAX_EDGE || height > MAX_EDGE) {
          if (width >= height) { height = Math.round((height * MAX_EDGE) / width); width = MAX_EDGE; }
          else { width = Math.round((width * MAX_EDGE) / height); height = MAX_EDGE; }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        const outUrl = canvas.toDataURL("image/jpeg", QUALITY);
        setFollowPhoto({ data: outUrl.split(",")[1], mediaType: "image/jpeg", src: outUrl });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Clear a photo so the user can retake before evaluating.
  const deletePhoto = (slotIndex, e) => {
    if (e) e.stopPropagation();
    setPhotos((prev) => {
      const next = prev.slice();
      next[slotIndex] = null;
      return next;
    });
    setError(null);
  };

  const filledPhotos = () => photos.filter(Boolean);
  const canPrice = filledPhotos().length > 0;
  // First photo in: bring the photo and the Price button into view.
  useEffect(() => { if (canPrice && phase === "capture") window.scrollTo({ top: 0 }); }, [canPrice]);

  /* ---- the pipeline: upload -> start -> poll (mirrors v37 contract) ---- */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const runPipeline = async ({ jobId, forceLane, clarification, priorKlass, retry, attach } = {}) => {
    const active = filledPhotos();
    const id = jobId || "job_" + Date.now() + "_" + Math.random().toString(36).slice(2, 10);

    setPhase("loading");
    setError(null);
    if (!jobId) startTrack("common"); // neutral opener until triage lands
    else startTrack(priorKlass === "collectible" ? "collectible" : "common");

    try {
      // Remember this job so the price can be picked up again if the page closes.
      if (!jobId) photoCountRef.current = active.length;
      if (!attach) store.put("pending", { jobId: id, ticket: ticketRef.current, photoCount: photoCountRef.current || active.length });
      // Upload photos one at a time (only on first pass; resume reuses blobs).
      if (!jobId) {
        for (let i = 0; i < active.length; i++) {
          const up = await fetch("/.netlify/functions/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jobId: id, index: i, data: active[i].data, mediaType: active[i].mediaType,
            }),
          });
          if (!up.ok) { fail("Couldn't upload the photos. Try again."); return; }
        }
      }

      // Assemble the structured intake + freeform notes into one clean string.
      // The user's stated identity/material/markings are the highest-value
      // signals — the backend treats a stated identity as authoritative.
      const parts = [];
      if (whatIsIt.trim()) parts.push(`What it is (user-stated): ${whatIsIt.trim()}`);
      if (material) parts.push(`Material: ${material}`);
      if (sizeText.trim()) parts.push(`Approximate size: ${sizeText.trim()}`);
      if (markings) parts.push(`Markings: ${markings}`);
      if (condition) parts.push(`Condition: ${condition}`);
      if (damage.length) parts.push(`Damage: ${damage.join(", ")}`);
      if (origin.trim()) parts.push(`Age / where acquired: ${origin.trim()}`);
      if (notes.trim()) parts.push(`Other notes: ${notes.trim()}`);
      const assembledNotes = parts.join("\n");

      const startBody = {
        jobId: id,
        photoCount: (jobId && photoCountRef.current) || active.length,
        notes: assembledNotes,
        zip: zip.trim(),
      };
      if (ticketRef.current) startBody.ticket = ticketRef.current;
      if (forceLane) startBody.forceLane = forceLane;
      // Owner model test: ?model=s46 runs this valuation on Sonnet 4.6
      // (the default is Sonnet 5.5).
      try {
        if (new URLSearchParams(window.location.search).get("model") === "s46") startBody.modelTest = "s46";
        // Owner test: ?jewelry=1 turns on the jewelry rules for this valuation only.
        if (new URLSearchParams(window.location.search).get("jewelry") === "1") startBody.jewelryTest = true;
        // Owner test: ?marks=1 turns on the mark-transcription rule for this valuation only.
        if (new URLSearchParams(window.location.search).get("marks") === "1") startBody.marksTest = true;
      } catch { /* ignore */ }
      if (clarification) { startBody.clarification = clarification; startBody.priorKlass = priorKlass || null; }

      // attach = the job is already running (page was reopened): just wait for it.
      const start = attach ? { ok: true, status: 202 } : await fetch("/.netlify/functions/start-valuation-background", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(startBody),
      });
      if (start.status !== 202 && !start.ok) { fail("Couldn't start the valuation. Try again."); return; }

      // Poll
      const maxTries = 200; // 200 x 1.5s = 300s ceiling; real runs finish in ~25-50s
      for (let i = 0; i < maxTries; i++) {
        if (!(attach && i === 0)) await sleep(1500);
        let poll;
        try { poll = await fetch(`/.netlify/functions/result?jobId=${encodeURIComponent(id)}`); }
        catch { continue; }
        if (!poll.ok) continue;
        const pd = await poll.json();

        if (pd.klass && pd.klass !== trackKlassRef.current) startTrack(pd.klass);
        if (pd.status === "needs_input" && pd.question) {
          stopTrack();
          setClarify({
            jobId: id,
            klass: pd.klass || "collectible",
            question: pd.question,
            options: Array.isArray(pd.options) ? pd.options : ["Just price your best guess"],
            whyItMatters: pd.whyItMatters || "",
          });
          setPhase("clarify");
          return;
        }
        if (pd.status === "done" && pd.result) {
          currentJobRef.current = { jobId: id, klass: pd.timing?.lane || "collectible" };
          setFollowThread([]);
          setFollowMsg("");
          setFollowPhoto(null);
          store.put("pending", null); store.put("want", null);
          finish(pd);
          store.smallPhoto((active[0] && active[0].src) || "").then((thumb) => setItems(store.addItem({
            jobId: id, name: String(pd.result.id || "Your item").split(/[,(]/)[0].trim().slice(0, 60), price: String(pd.result.value || "").slice(0, 30), thumb,
          })));
          return;
        }
        if (pd.status === "limit") {
          stopTrack(); store.put("pending", null);
          const v = await refreshAccount();
          setPhase("capture");
          if (v && v.allowed === false) routeNeeds(v.needs);
          else setError("Couldn't start the valuation. Try again.");
          return;
        }
        if (pd.status === "no_item") {
          // Not an error — the model correctly found nothing to value.
          // Return to capture with photos intact and a calm message.
          stopTrack(); store.put("pending", null); store.put("want", null);
          ticketRef.current = null;
          refreshAccount();
          setError(pd.message || "I couldn't find a sellable item in this photo — try a clear, well-lit shot of the object itself.");
          setPhase("capture");
          return;
        }
        if (pd.status === "error") {
          // Auto-retry once on a transient failure (parse error, timeout,
          // momentary overload) before showing the user anything.
          if (!retry) {
            runPipeline({ jobId, forceLane, clarification, priorKlass, retry: true });
            return;
          }
          fail(friendly(pd.error || "The valuation couldn't be completed."));
          return;
        }
      }
      fail(friendly("taking longer"), true);
    } catch (err) {
      fail(friendly(err && err.message));
    }
  };

  const finish = (pd) => {
    stopTrack();
    setResult(pd.result);
    setCostInfo(pd.cost || null);
    setTiming(pd.timing || null);
    setConsent(null);
    setCount((c) => c + 1);
    // Feedback gate: required before the next valuation unlocks.
    setFb({ reliable: null, rot: null, note: "" });
    setNeedsFeedback(true);
    setPhase("result");
  };

  // Plain-language messages; the technical reason is logged on the server.
  const friendly = (raw) => {
    const t = String(raw || "").toLowerCase();
    if (/credit|billing|overload|rate.?limit|429|529|api key|authentication|quota/.test(t))
      return "The pricing service is busy right now. You weren't charged. Try again in a few minutes.";
    if (/couldn't read a valuation|parse|json|unexpected token/.test(t))
      return "We couldn't price this one. Try clearer photos of the item itself, or add a few words about what it is. You weren't charged.";
    if (/taking longer|timeout|timed out/.test(t))
      return "This is taking longer than expected. You weren't charged. Try again.";
    if (/failed to fetch|network|load failed/.test(t))
      return "Couldn't reach the server. Check your connection and try again. You weren't charged.";
    return "Something went wrong, and you weren't charged. Try again.";
  };

  const fail = (msg, keepJob) => {
    stopTrack();
    if (!keepJob) store.put("pending", null); // a slow job may still finish: keep its marker
    store.put("want", null);
    releaseTicket();
    setError(msg);
    setPhase("capture");
  };

  // Feature B: send a post-result follow-up (question, correction, and/or new photo).
  const sendFollowup = async () => {
    const msg = followMsg.trim();
    if (!msg && !followPhoto) return;
    if (followBusy) return;
    const job = currentJobRef.current;
    if (!job.jobId) return;

    setFollowThread((t) => [...t, { role: "user", text: msg || "(added a photo)" }]);
    setFollowBusy(true);
    setFollowMsg("");
    const photoToSend = followPhoto;
    setFollowPhoto(null);

    try {
      await fetch("/.netlify/functions/followup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.jobId,
          message: msg,
          newPhoto: photoToSend,
          priorResult: result,
          priorKlass: job.klass,
        }),
      });
      // Poll the same job record for the follow-up outcome.
      for (let i = 0; i < 200; i++) { // 300s ceiling, same as the main valuation
        await sleep(1500);
        let poll;
        try { poll = await fetch(`/.netlify/functions/result?jobId=${encodeURIComponent(job.jobId)}`); }
        catch { continue; }
        if (!poll.ok) continue;
        const pd = await poll.json();
        if (pd.status === "followup_done" && pd.followup) {
          const f = pd.followup;
          setFollowThread((t) => [...t, { role: "tool", text: f.reply || (f.mode === "revalue" ? "Updated the valuation." : "") }]);
          if (f.mode === "revalue" && f.result) {
            setResult(f.result); // swap in the revalued result
          }
          setFollowBusy(false);
          return;
        }
        if (pd.status === "error") {
          setFollowThread((t) => [...t, { role: "tool", text: "Sorry — something went wrong. Try again." }]);
          setFollowBusy(false);
          return;
        }
      }
      setFollowThread((t) => [...t, { role: "tool", text: "That took too long — try again." }]);
      setFollowBusy(false);
    } catch (e) {
      setFollowThread((t) => [...t, { role: "tool", text: "Couldn't send that — check your connection." }]);
      setFollowBusy(false);
    }
  };

  const startValuation = async () => {
    if (!canPrice) return;
    trackStep("price_tapped");
    const stopWith = (msg) => { stopTrack(); setError(msg); setPhase("capture"); };
    // Server-side cap: consume one credit before running. Count lives in
    // Blobs keyed to a device id, so clearing browser storage can't reset it.
    // The server also checks the ticket, so this can't be skipped.
    setNotice("");
    let u;
    try {
      ({ data: u } = await postJSON("/.netlify/functions/usage", {
        deviceId: getDeviceId(), key: getAccessKey(), token: getToken(), action: "consume",
      }));
    } catch (e) {
      stopWith("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    if (!u || u.error) { stopWith("Couldn't start the valuation. Try again."); return; }
    if (u.allowed === false) { stopTrack(); setAcct(u); store.put("want", { on: 1 }); routeNeeds(u.needs, u); return; }
    ticketRef.current = u.ticket || null;
    setAcct(u);
    runPipeline({});
  };

  // User answered the clarifying question → resume the SAME job with the answer.
  const answerClarify = (answer) => {
    if (!clarify) return;
    const c = clarify;
    setClarify(null);
    // "reshoot" bails back to capture without spending another call.
    if (/reshoot/i.test(answer)) { store.put("pending", null); setPhase("capture"); return; }
    runPipeline({
      jobId: c.jobId,
      clarification: answer,
      priorKlass: c.klass,
    });
  };

  /* ---- reset for the next item ---- */
  const nextItem = () => {
    setPhotos([null, null, null, null, null]);
    setExtraVisible(0);
    setNotes("");
    setWhatIsIt("");
    setMaterial("");
    setSizeText("");
    setMarkings("");
    setCondition("");
    setDamage([]);
    setOrigin("");
    setResult(null);
    setError(null);
    setConsent(null);
    setClarify(null);
    setCostInfo(null);
    setTiming(null);
    setNeedsFeedback(false);
    try { window.scrollTo({ top: 0, behavior: "auto" }); } catch (e) { /* non-fatal */ }
    // Out of no-email valuations: let them add the next item, and ask when they price it.
    if (capped && acct.mode !== "anon") routeNeeds(acct.needs || acct.needsNext);
    else setPhase("capture");
  };

  const submitFeedback = () => {
    // Feedback is the price of admission. POST to the server; keep a local
    // copy as a fallback so nothing is lost if the network hiccups.
    const rotType = ROTATING_QUESTIONS[(count - 1 + ROTATING_QUESTIONS.length) % ROTATING_QUESTIONS.length];
    const payload = {
      reliable: fb.reliable,
      rot_q: rotType ? rotType.q : "",
      rot_a: fb.rot || "",
      change: fb.note || "",
      item: result && result.id ? result.id : "unknown",
      valuation_num: count,
      version: APP_VERSION,
    };
    fetch("/.netlify/functions/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {
      try {
        const prev = JSON.parse(localStorage.getItem("ua_feedback") || "[]");
        prev.push({ ...payload, ts: Date.now() });
        localStorage.setItem("ua_feedback", JSON.stringify(prev));
      } catch (e) { /* non-fatal */ }
    });
    trackStep("feedback_done");
    setNeedsFeedback(false);
  };

  /* ====================================================================== */

  const firstTimer = !acct || (acct.mode === "anon" && acct.remaining > 0);
  const showInstall = !isStandalone && isMobile && !firstTimer;
  const Header = (
    <>
      <header className={"appbar" + (showInstall ? " has-install" : "")}>
        <div className="brand">
          <div className="brand-mark">
            <img src="/icon-192.png" width="44" height="44" alt="" style={{ display: "block", borderRadius: 11 }} />
          </div>
          <div className="brand-text">
            <div className="brand-name">PriceThisThing</div>
          </div>
        </div>
        {showInstall && (
          <button className="install-btn" onClick={addToHomeScreen}>Install</button>
        )}
      </header>
      {showInstall && showInstallHelp && (
        <div className="install-hint">
          {isIos
            ? "Tap the Share button, then \"Add to Home Screen.\""
            : "Tap the three-dots menu (top right), then \"Add to Home screen\" or \"Install app.\""}
        </div>
      )}
    </>
  );

  const HiddenInputs = (
    <>
      <input
        ref={cameraInputRef} type="file" accept="image/*" capture="environment"
        style={{ display: "none" }}
        onChange={(e) => { handleFile(e.target.files); e.target.value = ""; }}
      />
      <input
        ref={fileInputRef} type="file" accept="image/*" multiple
        style={{ display: "none" }}
        onChange={(e) => { handleFile(e.target.files); e.target.value = ""; }}
      />
    </>
  );

  return (
    <div className="ua-app">
      <style>{CSS}</style>
      {Header}
      {HiddenInputs}

      {/* -------------------- CAPTURE -------------------- */}
      {phase === "capture" && (
        <div className="screen" style={{ paddingBottom: canPrice && showDetails ? 88 : undefined }}>
          {notice && <div className="notice">{notice}</div>}
          {chooserSlot !== null && (
            <div className="chooser-backdrop" onClick={() => setChooserSlot(null)}>
              <div className="chooser-sheet" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="chooser-opt" onClick={() => chooseSource(true)}>
                  Take a photo
                </button>
                <button type="button" className="chooser-opt" onClick={() => chooseSource(false)}>
                  Choose from gallery
                </button>
                <button type="button" className="chooser-cancel" onClick={() => setChooserSlot(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {items.length > 0 && !canPrice && (
            <section className="my-items">
              <h2>{items.length === 1 ? "Your last result" : "Your results"}</h2>
              {(allItems ? items : items.slice(0, 2)).map((it) => (
                <button type="button" className="my-item" key={it.jobId} onClick={() => openItem(it)}>
                  {it.thumb ? <img src={it.thumb} alt="" /> : <span className="my-item-blank" aria-hidden="true">$</span>}
                  <span className="my-item-text"><b>{it.name}</b>{it.price && <span>{it.price}</span>}</span>
                  <span className="my-item-open">Open</span>
                </button>
              ))}
              {items.length > 2 && <button type="button" className="link-btn" onClick={() => setAllItems((v) => !v)}>{allItems ? "Show fewer" : `Show all ${items.length}`}</button>}
            </section>
          )}
          {!canPrice && <div className="hero">
            <h1 className="hero-title">What's it really worth?</h1>
            <p className="hero-sub">Snap a photo of a yard sale find, an estate piece, or something from the attic. Get a price range based on real sales in about a minute.</p>
            {(!acct || acct.mode === "anon") && (
              <div className="hero-badge">First 3 free &middot; No card needed{(!acct || acct.remaining === 2) && <><br /><small>We'll ask for your email on the 3rd</small></>}</div>
            )}
          </div>}
          {canPrice ? (
            <div className="ready">
              <h1>Ready to price</h1>
              {filledPhotos().length < MAX_PHOTOS && <p>You can add more photos first if you want.</p>}
            </div>
          ) : (
          <div className="section-bar">
            <span className="section-bar-title">START WITH ONE PHOTO</span>
            <span className="section-bar-note">More photos help</span>
          </div>
          )}


          {error && (
            <div className="error-box">
              {error}
              <div style={{ marginTop: 10 }}>
                <button className="link-btn" style={{ color: "inherit" }} onClick={nextItem}>Start over with a new item</button>
              </div>
            </div>
          )}

          <section className={"photo-row" + (canPrice ? " photo-row-ready" : "")}>
            {SLOTS.concat(EXTRA_SLOTS).map((slot, i) => {
              const filled = !!photos[i];
              // Once there's a photo, show only the photos taken and the next one worth adding.
              if (canPrice && !filled && i !== photos.findIndex((p) => !p)) return null;
              return (
                <div
                  key={i}
                  className={"photo-card" + (filled ? " filled" : "") + (dragSlot === i ? " dragging" : "")}
                  role="button"
                  tabIndex={0}
                  onClick={() => { if (!filled) onSlotTap(i); }}
                  onDragOver={onSlotDragOver(i)}
                  onDragLeave={onSlotDragLeave(i)}
                  onDrop={onSlotDrop(i)}
                >
                  {filled && (
                    <div className="thumb" style={{ backgroundImage: `url(${photos[i].src})` }} />
                  )}
                  {filled && (
                    <span
                      className="photo-delete"
                      role="button"
                      aria-label="Remove photo"
                      onClick={(e) => deletePhoto(i, e)}
                    >{"\u00d7"}</span>
                  )}
                  <div className="photo-number">{i + 1}</div>
                  <div className="photo-check">{"\u2713"}</div>

                  {!filled && (
                    <div className="photo-add">
                      <span className="photo-add-plus">+</span>
                      <span className="photo-add-text">Add photo</span>
                      <span className="photo-add-sub">camera or gallery</span>
                    </div>
                  )}

                  {!filled && (
                  <div className="photo-copy">
                    <span className="photo-label">{slot.label}</span>
                    <span className="photo-instruction">{slot.instruction}</span>
                  </div>
                  )}
                </div>
              );
            })}
          </section>
          {canPrice && !showDetails && (
            <button className="primary-button price-now" onClick={startValuation}>Price this item</button>
          )}
          {!canPrice && (!acct || acct.mode === "anon") && (
            <div className="remind-box">
              <p className="remind-title">Nothing to photograph right now?</p>
              {remind.done ? (
                <p className="remind-done">Done. We'll email you one reminder tomorrow morning.</p>
              ) : (
                <div className="remind-choices">
                  <button type="button" className={"remind-choice rc-email" + (remind.open ? " on" : "")}
                    onClick={() => { if (!remind.open) trackStep("remind_opened"); setRemind((r) => ({ ...r, open: true })); }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2.2V17h16V7.2l-8 5.3-8-5.3zM5.4 7l6.6 4.4L18.6 7H5.4z"/></svg>
                    Email me a reminder
                  </button>
                  <a className="remind-choice rc-fb" href="https://www.facebook.com/profile.php?id=61596738975477" target="_blank" rel="noopener"
                    onClick={() => trackStep("fb_follow")}><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/></svg>Follow on Facebook</a>
                </div>
              )}
              {remind.open && !remind.done && (
                <div className="remind-form">
                  <div className="remind-row">
                    <input type="email" inputMode="email" autoComplete="email" placeholder="Your email" autoFocus
                      value={remind.email} onChange={(e) => setRemind((r) => ({ ...r, email: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === "Enter") saveReminder(); }} />
                    <button type="button" className="remind-btn" disabled={remind.busy || !remind.email.trim()} onClick={saveReminder}>
                      {remind.busy ? "Saving..." : "Remind me"}
                    </button>
                  </div>
                  <label className="optin">
                    <input type="checkbox" checked={remind.optIn} onChange={(e) => setRemind((r) => ({ ...r, optIn: e.target.checked }))} />
                    <span>Send me tips on what sells and for how much. Unsubscribe anytime.</span>
                  </label>
                  {remind.err && <p className="remind-err">{remind.err}</p>}
                  <p className="remind-note">We'll send one reminder tomorrow morning with a link back. Nothing more unless you tick the box above.</p>
                </div>
              )}
            </div>
          )}

          {canPrice && !showDetails && (
            <button type="button" className="details-toggle" onClick={() => { trackStep("details_opened"); setShowDetails(true); }}>
              <span className="details-toggle-main">+ Add details (optional)</span>
              <span className="details-toggle-sub">What it is, condition, size, where you got it. Not required, but it sharpens the price.</span>
            </button>
          )}
          {canPrice && showDetails && (
          <section className="optional-panel">
            <div className="section-bar section-bar-stack">
              <span className="section-bar-title">ADD WHAT YOU KNOW</span>
              <span className="section-bar-note">Optional &mdash; More detail means sharper results.</span>
            </div>

            <div className="intake-field">
              <label className="field-label">What is it?</label>
              <input
                className="intake-text" type="text" value={whatIsIt}
                onChange={(e) => setWhatIsIt(e.target.value)}
                placeholder="e.g. vase, lamp, chair, figurine"
                enterKeyHint="done" onKeyDown={closeKeyboardOnEnter}
              />
            </div>

            <div className="intake-field">
              <label className="field-label">Material</label>
              <div className="opt-row">
                {["Glass", "Crystal", "Ceramic/Pottery", "Metal", "Wood", "Plastic", "Not sure"].map((m) => (
                  <span key={m} className={"opt" + (material === m ? " sel" : "")}
                    onClick={() => setMaterial(material === m ? "" : m)}>{m}</span>
                ))}
              </div>
            </div>

            <div className="intake-field">
              <label className="field-label">Approximate size <span className="label-hint">Even a rough answer helps.</span></label>
              <input
                className="intake-text" type="text" value={sizeText}
                onChange={(e) => setSizeText(e.target.value)}
                enterKeyHint="done" onKeyDown={closeKeyboardOnEnter}
                placeholder="Rough measurements, or compare to a known item like a soda can, softball, or quarter"
              />
            </div>

            <div className="intake-field">
              <label className="field-label">Any maker's mark, signature, or label?</label>
              <div className="opt-row">
                {["Yes", "No", "I don't know"].map((m) => (
                  <span key={m} className={"opt" + (markings === m ? " sel" : "")}
                    onClick={() => setMarkings(markings === m ? "" : m)}>{m}</span>
                ))}
              </div>
            </div>

            <div className="intake-field">
              <label className="field-label">Condition</label>
              <div className="opt-row">
                {["New", "Like New", "Good", "Fair", "Poor"].map((c) => (
                  <span key={c} className={"opt" + (condition === c ? " sel" : "")}
                    onClick={() => setCondition(condition === c ? "" : c)}>{c}</span>
                ))}
              </div>
            </div>

            <div className="intake-field">
              <label className="field-label">Damage, if any <span style={{ fontWeight: 600, opacity: .6 }}>(skip if none)</span></label>
              <div className="opt-row">
                {["Chip", "Crack", "Scratches/wear", "Crazing", "Repair", "Other"].map((d) => {
                  const on = damage.includes(d);
                  return (
                    <span key={d} className={"opt" + (on ? " sel" : "")}
                      onClick={() => setDamage((prev) => on ? prev.filter((x) => x !== d) : [...prev, d])}>{d}</span>
                  );
                })}
              </div>
            </div>

            <div className="intake-field">
              <label className="field-label">Age and/or where you got it</label>
              <input
                className="intake-text" type="text" value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                enterKeyHint="done" onKeyDown={closeKeyboardOnEnter}
                placeholder="e.g. inherited, thrift store, had it since the 70s"
              />
            </div>

            <label className="field-label" htmlFor="notes">Anything else</label>
            <textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={"e.g. set of 6, has a chip inside, came with original box"}
            />
            <div className="zip-row">
              <label className="field-label" htmlFor="zip">ZIP code <span className="label-hint">Optional &mdash; helps price local items.</span></label>
              <input
                id="zip" type="text" inputMode="numeric" value={zip}
                onChange={(e) => setZip(e.target.value)} placeholder="e.g. 12345"
                enterKeyHint="done" onKeyDown={closeKeyboardOnEnter}
              />
            </div>
          </section>
          )}

          {firstTimer && !canPrice && (
            <div className="example-card">
              <div className="example-label">Real example</div>
              <div className="example-body">
                <img src="/promo/example-bowl.jpg" alt="Copper bowl" className="example-img" />
                <div>
                  <div className="example-item">Copper bowl from an estate sale</div>
                  <div className="example-line">PriceThisThing said: <b>$35&ndash;55</b></div>
                  <div className="example-line">It actually sold for: <b>$47</b></div>
                </div>
              </div>
              <button type="button" className="sample-btn" onClick={() => {
                trackStep("sample_viewed");
                setIsSample(true); setResult(SAMPLE_BOWL); setPhase("result"); window.scrollTo(0, 0);
              }}>See the full result for this bowl &rarr;</button>
            </div>
          )}

          {usageLoaded && (
            <>
              <div className="count-note">
                {unlimited
                  ? "Unlimited access"
                  : acct.remaining == null
                    ? ""
                    : acct.mode === "subscriber"
                      ? `${acct.monthLeft} of ${acct.limit} left this month` + (acct.packLeft ? ` + ${acct.packLeft} more` : "")
                      : family
                        ? `${acct.remaining} of ${acct.limit} remaining`
                        : acct.packLeft
                          ? `${acct.remaining} valuation${acct.remaining === 1 ? "" : "s"} left`
                          : acct.mode === "anon" && acct.remaining > 0
                            ? `Your next ${acct.remaining === 1 ? "valuation is" : acct.remaining + " valuations are"} free with no sign-up. ` + (acct.withEmail > acct.remaining ? `Then ${acct.withEmail - acct.remaining} more with your email.` : "")
                            : acct.mode === "anon"
                            ? (acct.withEmail || 1) >= 3
                              ? "Your first 3 valuations are free. We'll ask for your email when you price the first one."
                              : `You have ${acct.withEmail || 1} more free. We'll ask for your email when you price ${(acct.withEmail || 1) === 1 ? "it" : "the next one"}.`
                            : `${acct.remaining} free valuation${acct.remaining === 1 ? "" : "s"} left`}
              </div>
              {!unlimited && !family && !firstTimer && (
                <button className="plans-btn" onClick={openPlans}>Plans &amp; Pricing</button>
              )}
              <div className="acct-line">
                <button className="link-btn" onClick={openFeedback}>Send feedback about the app</button>
              </div>
              <div className="legal-links">
                <a href="/terms.html">Terms</a>
                <a href="/privacy.html">Privacy</a>
                <a href="/refunds.html">Refunds</a>
                <a href="mailto:support@pricethisthing.com">Contact</a>
                {acct && acct.email === "karlcrawfordsemail@gmail.com" && (
                  <a href={"/.netlify/functions/track?report=1&html=1&token=" + encodeURIComponent(getToken())} target="_blank" rel="noopener">Visitor steps</a>
                )}
                {acct && acct.email === "karlcrawfordsemail@gmail.com" && (
                  <a href={"/.netlify/functions/track?report=1&feedback=1&html=1&token=" + encodeURIComponent(getToken())} target="_blank" rel="noopener">Feedback</a>
                )}
                <span className="legal-version">{APP_VERSION}</span>
              </div>
              {!unlimited && !family && (
                <div className="acct-line">
                  {acct.email ? (
                    <>
                      Signed in as {acct.email}
                      <br />
                      {(acct.mode === "subscriber" || acct.hasCustomer) && (
                        <button className="link-btn" disabled={!!planBusy} onClick={openPlans}>Manage subscription</button>
                      )}
                      <button className="link-btn" disabled={!!planBusy} onClick={() => accountAction("signout")}>Sign out</button>
                    </>
                  ) : (
                    <>Have a subscription? <button className="link-btn" onClick={openSignin}>Sign in</button></>
                  )}
                </div>
              )}
            </>
          )}

          {canPrice && showDetails && (
            <div className="sticky-price-bar">
              <button className="primary-button" onClick={startValuation} style={{ margin: 0 }}>
                Price this item
              </button>
            </div>
          )}
        </div>
      )}

      {/* -------------------- LOADING -------------------- */}
      {phase === "loading" && (
        <div className="screen">
          <div className="loading-wrap">
            <div className="spinner" />
            <div className="loading-msg">{loadingMsg}</div>
            <p className="loading-note">This takes about a minute. If you leave, your price will be here when you come back.</p>
          </div>
        </div>
      )}

      {/* -------------------- CLARIFY (tool has one question) -------------------- */}
      {phase === "clarify" && clarify && (
        <div className="screen">
          <section className="clarify-card">
            <div className="clarify-badge">One quick question</div>
            <h2 className="clarify-q">{clarify.question}</h2>
            {clarify.whyItMatters && (
              <p className="clarify-why">{clarify.whyItMatters}</p>
            )}
            <div className="clarify-opts">
              {clarify.options.map((opt, i) => (
                <button
                  key={i}
                  className={"clarify-opt" + (/best guess/i.test(opt) ? " ghost" : "")}
                  onClick={() => answerClarify(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}


      {/* -------------------- RESULT -------------------- */}
      {phase === "result" && result && (
        <div className="screen" style={{ paddingBottom: 84 }}>
          {isSample && (
            <div className="sample-banner">
              <img src="/promo/example-bowl.jpg" alt="" />
              <div><b>Sample result.</b> This is exactly what PriceThisThing showed for this bowl. It later sold for $47.</div>
            </div>
          )}
          <ResultView result={result} />

          {showCost && (costInfo || timing) && (
            <div className="value-only" style={{ background: "#eef4f0" }}>
              {costInfo && <div>cost: ${Number(costInfo.total).toFixed(4)} &middot; in {costInfo.inputTokens} / out {costInfo.outputTokens} &middot; {costInfo.searches} search{costInfo.searches === 1 ? "" : "es"}</div>}
              {costInfo && (costInfo.cacheWriteTokens != null) && <div>cache: write {costInfo.cacheWriteTokens} / read {costInfo.cacheReadTokens}</div>}
              {costInfo && costInfo.triageModel && <div>triage: {costInfo.triageModel} &middot; ${Number(costInfo.triageCost || 0).toFixed(4)} &middot; valuation ({costInfo.valuationModel || "claude-sonnet-4-6"}): ${Number(costInfo.valuationCost || 0).toFixed(4)}</div>}
              {timing && <div>time: {(timing.totalMs / 1000).toFixed(1)}s total &middot; triage {(timing.triageMs / 1000).toFixed(1)}s &middot; valuation {(timing.valuationMs / 1000).toFixed(1)}s &middot; lane {timing.lane}</div>}
            </div>
          )}

          {followOpen && (
            <div className="followup">
              <div className="followup-title">Ask a question or add info</div>
              {followThread.length > 0 && (
                <div className="followup-thread">
                  {followThread.map((m, i) => (
                    <div key={i} className={"fu-msg " + (m.role === "user" ? "fu-user" : "fu-tool")}>
                      {m.text}
                    </div>
                  ))}
                  {followBusy && <div className="fu-msg fu-tool fu-typing">Thinking…</div>}
                </div>
              )}
              {followPhoto && (
                <div className="fu-photo-chip">
                  <img src={followPhoto.src} alt="added" />
                  <button onClick={() => setFollowPhoto(null)}>×</button>
                </div>
              )}
              <div className="followup-input">
                <input
                  type="text"
                  className="fu-text"
                  value={followMsg}
                  onChange={(e) => setFollowMsg(e.target.value)}
                  placeholder={"e.g. it's signed Engstrom '67 — or, why so low?"}
                  onKeyDown={(e) => { if (e.key === "Enter") sendFollowup(); }}
                  enterKeyHint="send"
                  disabled={followBusy}
                  autoFocus
                />
                <button className="fu-photo-btn" onClick={() => followPhotoInputRef.current?.click()} disabled={followBusy} title="Add a photo">📷</button>
                <button className="fu-send" onClick={sendFollowup} disabled={followBusy || (!followMsg.trim() && !followPhoto)}>Send</button>
              </div>
              <input
                ref={followPhotoInputRef} type="file" accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => handleFollowPhoto(e.target.files)}
              />
            </div>
          )}

          {!isSample && needsFeedback && (
            <div ref={feedbackRef} className={flashFeedback ? "flash-attention" : ""}>
              <FeedbackGate fb={fb} setFb={setFb} onSubmit={submitFeedback} count={count} optional={!feedbackRequired} onSkip={() => setNeedsFeedback(false)} />
            </div>
          )}

          {!isSample && tipsCard && (
            <div className="tips-card">
              {tipsCard === "joined" ? (
                <p className="tips-done">Done. Tips will come to {acct && acct.email}.</p>
              ) : (
                <>
                  <div className="tips-title">Want tips on what sells?</div>
                  <p className="tips-body">What pieces like {tipsItemLabel(result.id)} go for, and where they sell best. Unsubscribe anytime.</p>
                  {tipsCard === "error" && <p className="tips-err">Couldn't save that. Try again.</p>}
                  <div className="tips-btns">
                    <button className="tips-yes" disabled={tipsCard === "busy"} onClick={() => answerTips(true)}>{tipsCard === "busy" ? "Saving\u2026" : "Yes, send me tips"}</button>
                    <button className="tips-no" disabled={tipsCard === "busy"} onClick={() => answerTips(false)}>No thanks</button>
                  </div>
                </>
              )}
            </div>
          )}

          {isSample ? (
          <div className="sticky-price-bar">
            <button className="dual-btn dual-next sample-try" onClick={() => {
              setIsSample(false); setResult(null); setPhase("capture"); window.scrollTo(0, 0);
            }}>Try it on your own item</button>
          </div>
          ) : (
          <div className="sticky-price-bar sticky-dual">
            <button
              className={"dual-btn dual-ask" + (followOpen ? " active" : "")}
              onClick={() => setFollowOpen((v) => !v)}
            >
              {followOpen ? "Close" : "Ask or add info"}
            </button>
            <button
              className="dual-btn dual-next"
              onClick={() => {
                if (feedbackRequired && needsFeedback) {
                  // Locked on feedback — scroll it into view, THEN flash it,
                  // since the survey is often below the fold on the result screen.
                  feedbackRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                  setTimeout(() => {
                    setFlashFeedback(true);
                    setTimeout(() => setFlashFeedback(false), 900);
                  }, 350);
                  return;
                }
                nextItem();
              }}
            >
              {capped && acct.mode !== "anon"
                ? "Continue"
                : (feedbackRequired && needsFeedback ? "Answer Survey to Continue" : "New item")}
            </button>
          </div>
          )}
        </div>
      )}

      {/* -------------------- SIGN IN (email + 6-digit code) -------------------- */}
      {phase === "signin" && (
        <div className="screen">
          <div className="acct-box">
            {signin.step === "email" ? (
              <>
                {signin.reason === "family" ? (
                  <>
                    <h3>Your family valuations</h3>
                    <p>Enter your email and we'll send you a 6-digit code. You'll get {(acct && acct.limit) || 20} free valuations of your own. No password needed.</p>
                  </>
                ) : signin.reason === "free" ? (
                  <>
                    <h3>{canPrice ? "Enter your email to see this price" : `Get ${(acct && acct.withEmail) || 1} more free`}</h3>
                    <p>{((acct && acct.withEmail) || 1) === 1 ? "This one is free too. " : `You get ${acct.withEmail} free valuations. `}We'll send you a 6-digit code{canPrice ? ", then price your item right away" : ""}. No password needed. Already subscribed? Use that email.</p>
                  </>
                ) : signin.reason === "buy" ? (
                  <>
                    <h3>Enter your email to continue</h3>
                    <p>We'll send a 6-digit code to confirm it's you, then you'll go straight to payment. No password needed. Already have an account? Use that email.</p>
                  </>
                ) : (
                  <>
                    <h3>Sign in</h3>
                    <p>Enter the email you use with PriceThisThing. We'll send you a 6-digit code.</p>
                  </>
                )}
                <input
                  autoFocus className="acct-input" type="email" inputMode="email" autoComplete="email"
                  placeholder="you@example.com" value={signin.email}
                  onChange={(e) => setSignin((s) => ({ ...s, email: e.target.value, err: "" }))}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); sendCode(); } }}
                />
                <label className="optin">
                  <input type="checkbox" checked={signinOptIn} onChange={(e) => setSigninOptIn(e.target.checked)} />
                  <span>Send me tips on what sells and for how much. Unsubscribe anytime.</span>
                </label>
                {signin.err && <div className="error-box">{signin.err}</div>}
                <button className="primary-button" disabled={signin.busy || !signin.email.trim()} onClick={sendCode}>
                  {signin.busy ? "Sending\u2026" : "Send code"}
                </button>
                {(signin.reason === "free" || signin.reason === "family") && (
                  <div className="acct-links">
                    <button className="link-btn" onClick={() => { trackStep("not_now"); store.put("want", null); setPhase("capture"); }}>Not now</button>
                  </div>
                )}
                {signin.reason !== "free" && signin.reason !== "family" && (
                  <div className="acct-links">
                    <button className="link-btn" onClick={() => setPhase(signin.reason === "buy" ? "subscribe" : "capture")}>
                      {signin.reason === "buy" ? "Back to plans" : "Cancel"}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <h3>Check your email</h3>
                <p>Enter the 6-digit code we sent to {signin.email.trim()}. If it isn't in your inbox, check your spam folder.</p>
                <input
                  autoFocus className="acct-input code" type="text" inputMode="numeric" autoComplete="one-time-code"
                  maxLength={6} placeholder="000000" value={signin.code}
                  onChange={(e) => setSignin((s) => ({ ...s, code: e.target.value.replace(/\D/g, "").slice(0, 6), err: "" }))}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); checkCode(); } }}
                />
                {signin.err && <div className="error-box">{signin.err}</div>}
                <button className="primary-button" disabled={signin.busy || signin.code.length !== 6} onClick={checkCode}>
                  {signin.busy ? "Checking\u2026" : "Sign in"}
                </button>
                <div className="acct-links">
                  <button className="link-btn" disabled={signin.busy} onClick={sendCode}>Send a new code</button>
                  <button className="link-btn" disabled={signin.busy}
                    onClick={() => { store.put("signin", null); setSignin((s) => ({ ...s, step: "email", code: "", err: "" })); }}>Use a different email</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* -------------------- GENERAL FEEDBACK (any time) -------------------- */}
      {phase === "feedback" && (
        <div className="screen">
          <div className="acct-box">
            {fbFree.sent ? (
              <>
                <h3>Feedback sent</h3>
                <p>Thank you. Every message is read.</p>
                <button className="primary-button" onClick={() => setPhase(prevPhaseRef.current || "capture")}>Back</button>
              </>
            ) : (
              <>
                <h3>Send feedback</h3>
                <p>Tell us what works, what doesn't, or what you'd change.</p>
                <textarea
                  className="acct-input" style={{ minHeight: 130, resize: "vertical" }}
                  value={fbFree.text} onChange={(e) => setFbFree((f) => ({ ...f, text: e.target.value }))}
                />
                <button className="primary-button" disabled={fbFree.busy || !fbFree.text.trim()} onClick={sendGeneralFeedback}>
                  {fbFree.busy ? "Sending\u2026" : "Send feedback"}
                </button>
                <div className="acct-links">
                  <button className="link-btn" onClick={() => setPhase(prevPhaseRef.current || "capture")}>Cancel</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* -------------------- SUBSCRIBE / MONTH USED UP -------------------- */}
      {phase === "subscribe" && (
        <div className="screen">
          <div className="acct-box">
            <h3>Plans &amp; Pricing</h3>
            {acct && acct.mode === "subscriber" ? (
              <p>
                Your plan: <strong>{acct.plan === "pro" ? "Pro" : "Basic"}</strong> &mdash;{" "}
                {acct.familyPrice
                  ? `${FAMILY_PRICE[acct.plan === "pro" ? "pro" : "basic"]}/month (family price, 50% off the regular ${acct.plan === "pro" ? "$14.99" : "$9.99"})`
                  : `${acct.plan === "pro" ? "$14.99" : "$9.99"}/month`}, {acct.limit} valuations a month.{" "}
                You have {acct.monthLeft} of {acct.limit} left this month{acct.packLeft ? ` plus ${acct.packLeft} more` : ""}.
                {acct.cancelAtPeriodEnd ? ` Your plan ends on ${fmtDate(acct.periodEnd)} — you keep your valuations until then.` : ""}
              </p>
            ) : acct && acct.familyPrice ? (
              <p>
                {plansBrowse ? "" : "You've used your free family valuations. "}
                As family, you pay half the regular price. The only reason there's any charge is to cover what it costs to run each valuation.
              </p>
            ) : (
              <p>{!plansBrowse && acct && acct.needs === "free_full"
                ? "Today's free valuations have all been used. Yours will still be here tomorrow. To price this now, pick a plan or buy 10 valuations."
                : plansBrowse
                ? "You're on the free plan. Pick a plan, or buy 10 valuations — anytime."
                : "You've used your free valuations. Pick a plan to keep going."}</p>
            )}
            {planErr && <div className="error-box">{planErr}</div>}
            <div className="plan-list">
              {PLANS.map((pl) => {
                const isSub = !!(acct && acct.mode === "subscriber");
                const isCurrent = isSub && pl.id === (acct.plan === "pro" ? "pro" : "basic");
                const busy = planBusy === pl.id;
                let label, onClick;
                if (isCurrent) { label = "Your current plan"; onClick = null; }
                else if (pl.id === "pack10") { label = busy ? "Opening payment page…" : "Buy 10 Valuations"; onClick = () => accountAction("checkout", "pack10"); }
                else if (isSub) { label = busy ? "Switching…" : `Switch to ${pl.name}`; onClick = () => accountAction("switch", pl.id); }
                else { label = busy ? "Opening payment page…" : `Subscribe to ${pl.name}`; onClick = () => accountAction("checkout", pl.id); }
                return (
                  <div className={"plan-card" + (isCurrent ? " plan-current" : "")} key={pl.id}>
                    <div className="plan-head">
                      <span className="plan-name">{pl.name}{isCurrent && <span className="plan-badge">Current plan</span>}</span>
                      {acct && acct.familyPrice ? (
                        <span className="plan-price">
                          <s style={{ color: "var(--muted)", fontWeight: 400 }}>{pl.price}</s> {FAMILY_PRICE[pl.id]} <small>{pl.per}</small>
                        </span>
                      ) : (
                        <span className="plan-price">{pl.price} <small>{pl.per}</small></span>
                      )}
                    </div>
                    {acct && acct.familyPrice && (
                      <p className="plan-detail" style={{ marginBottom: 4 }}><strong>Family price: 50% off</strong> the regular {pl.price}.</p>
                    )}
                    <p className="plan-detail">{pl.detail}</p>
                    <button
                      className={isCurrent ? "plan-current-btn" : "primary-button"}
                      disabled={isCurrent || !!planBusy}
                      onClick={onClick || undefined}
                    >
                      {label}
                    </button>
                  </div>
                );
              })}
            </div>

            {acct && Array.isArray(acct.refundable) && acct.refundable.map((rp) => (
              <div className="cancel-row" key={rp.id}>
                {confirmRefund === rp.id ? (
                  <span>
                    Refund {acct.familyPrice ? FAMILY_PRICE.pack10 : "$4.99"} and remove these 10 valuations?{" "}
                    <button className="link-btn" disabled={!!planBusy} onClick={() => accountAction("refund", "", rp.id)}>
                      {planBusy === "refund" ? "Refunding…" : "Yes, refund"}
                    </button>
                    {" "}&middot;{" "}
                    <button className="link-btn" disabled={!!planBusy} onClick={() => setConfirmRefund("")}>Keep them</button>
                  </span>
                ) : (
                  <span>
                    Your 10 Valuations from {fmtDate(rp.bought)} are unused. You can get a full refund until {fmtDate(new Date(Date.parse(rp.bought) + 14 * 86400000).toISOString())}.{" "}
                    <button className="link-btn" disabled={!!planBusy} onClick={() => setConfirmRefund(rp.id)}>Request refund</button>
                  </span>
                )}
              </div>
            ))}

            {acct && acct.mode === "subscriber" && (
              <div className="cancel-row">
                <button className="link-btn" disabled={!!planBusy} onClick={() => accountAction("manage")}>
                  {planBusy === "manage" ? "Opening…" : "Update payment card"}
                </button>
                {" "}&middot;{" "}
                {acct.cancelAtPeriodEnd ? (
                  <button className="link-btn" disabled={!!planBusy} onClick={() => accountAction("resume")}>
                    {planBusy === "resume" ? "Resuming…" : "Resume subscription"}
                  </button>
                ) : confirmCancel ? (
                  <span>
                    Cancel your subscription?{" "}
                    <button className="link-btn" disabled={!!planBusy} onClick={() => accountAction("cancel")}>
                      {planBusy === "cancel" ? "Canceling…" : "Yes, cancel"}
                    </button>
                    {" "}&middot;{" "}
                    <button className="link-btn" disabled={!!planBusy} onClick={() => setConfirmCancel(false)}>Keep it</button>
                  </span>
                ) : (
                  <button className="link-btn" disabled={!!planBusy} onClick={() => setConfirmCancel(true)}>Cancel subscription</button>
                )}
              </div>
            )}

            <p style={{ marginTop: 14, marginBottom: 0, fontSize: ".82rem", color: "var(--muted)" }}>
              Prices in US dollars. Payment is handled by Stripe. By purchasing, you agree to the{" "}
              <a href="/terms.html">Terms</a> and <a href="/refunds.html">Refund policy</a>.{acct && acct.email ? ` Signed in as ${acct.email}.` : ""}
            </p>
            <div className="acct-links">
              <button className="link-btn" onClick={() => setPhase("capture")}>Back</button>
              <button className="link-btn" disabled={!!planBusy} onClick={() => accountAction("signout")}>Sign out</button>
            </div>
          </div>
        </div>
      )}

      {/* -------------------- LIMIT / END OF TEST -------------------- */}
      {phase === "limit" && (
        <div className="screen">
          <div className="limit-box">
            {family ? (
              <>
                <h3>Thank you for trying PriceThisThing.</h3>
                <p>You've used your {acct && acct.limit} free valuations.</p>
                <p style={{ marginTop: 12 }}>
                  A discounted family rate is coming soon. Karl will let you know when it's ready.
                </p>
              </>
            ) : (
              <>
                <h3>Thank you for trying PriceThisThing.</h3>
                <p>You've used your free valuations.</p>
              </>
            )}
            <p style={{ marginTop: 12, fontWeight: 600 }}>
              Anything to add? Text Karl: <a href="sms:+14234139435" style={{ color: "var(--deep)" }}>423-413-9435</a>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------- Result subcomponent ------------------------- */
function ResultView({ result }) {
  const conf = (result.confidence || "").toLowerCase();
  const pillClass = conf.indexOf("high") === 0 ? "pill-high" : conf.indexOf("low") === 0 ? "pill-low" : "pill-mod";
  const confText =
    conf.indexOf("high") === 0 ? "High confidence" :
    conf.indexOf("low") === 0 ? "Low confidence" : "Moderate confidence";

  const retail = result.value || "\u2014";
  const wholesale = result.walkAway || result.wholesale || "\u2014";
  const reasoning = Array.isArray(result.reasoning) ? result.reasoning : [];
  const cantVerify = Array.isArray(result.cantVerify) ? result.cantVerify : [];
  const scenarios = Array.isArray(result.scenarios) ? result.scenarios : [];

  // "Best market" is derived from itemType when present (Local / Collectible / SpecificBuyer).
  const marketMap = {
    Local: "Local buyers \u2014 antique mall booth, local dealer, Facebook Marketplace",
    Collectible: "Collector market \u2014 eBay, specialist buyers, auction",
    SpecificBuyer: "A specific buyer \u2014 this sells best to the right person",
  };
  const market = marketMap[result.itemType];
  const [showDetails, setShowDetails] = useState(false);

  return (
    <>
      <section className="price-hero">
        <div className="price-kicker">What it is</div>
        <div className="hero-id">{result.id || "Item"}</div>
        <div className="retail-label">Most likely retail range</div>
        <div className="retail-price">{retail}</div>
        <div className="wholesale-line">
          <span className="wholesale-label">Wholesale (what to pay)</span>
          <span className="wholesale-value">{wholesale}</span>
        </div>
        <div className="confidence" style={{ marginTop: 12 }}>
          <span className="confidence-label" style={{ color: "rgba(255,255,255,.72)" }}>Confidence</span>
          <span className={"confidence-pill " + pillClass}>{confText}</span>
        </div>
      </section>

      <button className="details-toggle" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails}>
        {showDetails ? "Hide details \u25B4" : "Show details \u25BE"}
      </button>

      {showDetails && (<>
      <div className="retail-note" style={{ margin: "4px 2px 12px", color: "var(--muted)" }}>Condition, markings, and other details can move this price.</div>

      {market && (
        <section className="market-strip">
          <div className="market-dot">{"\u25CE"}</div>
          <div className="market-text"><b>Best market:</b> {market}</div>
        </section>
      )}


      {scenarios.length > 0 && (
        <section className="scenarios">
          <h3>What changes the price</h3>
          {scenarios.map((sc, i) => {
            const raw = (sc.condition || "").trim();
            // Present each as a conditional ("If ...") so it never reads as a
            // finding the tool actually made. Don't double-prefix if the model
            // already phrased it with "if".
            const cond = /^if\b/i.test(raw) ? raw : "If " + raw.charAt(0).toLowerCase() + raw.slice(1);
            return (
              <div className="scenario-row" key={i}>
                <div className="scenario-cond">{cond}</div>
                <div className="scenario-val">
                  {sc.value || "\u2014"}
                  {sc.walkAway && <div className="scenario-ws">wholesale {sc.walkAway}</div>}
                </div>
              </div>
            );
          })}
          <p className="scenarios-note">Check these to see which price applies to your item.</p>
        </section>
      )}

      {reasoning.length > 0 && (
        <details className="why" open>
          <summary>Why this price</summary>
          {reasoning.map((r, i) => (
            <div className="why-item" key={i}>
              {r.point && <b>{r.point}</b>}
              {r.detail && <span>{r.detail}</span>}
            </div>
          ))}
          {cantVerify.length > 0 && (
            <div className="cant-verify">
              <b>Couldn't verify:</b>
              {cantVerify.map((c, i) => (
                <div className="cant-verify-item" key={i}>
                  {typeof c === "string" ? (
                    <span>{c}</span>
                  ) : (
                    <>
                      {c.point && <b>{c.point}</b>}
                      {c.detail && <span>{c.detail}</span>}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </details>
      )}

      </>)}

      <div className="value-only">
        This screen reports market value only. The purchase, sale, or keep decision
        stays entirely with you.
      </div>
    </>
  );
}

/* ------------------------- Feedback gate ------------------------- */
function FeedbackGate({ fb, setFb, onSubmit, count, optional, onSkip }) {
  // Rotate the second question by valuation number so it changes each time.
  const rot = ROTATING_QUESTIONS[(count - 1 + ROTATING_QUESTIONS.length) % ROTATING_QUESTIONS.length];
  // Written question only at checkpoints (every OPEN_ENDED_EVERY valuations).
  const showOpen = count % OPEN_ENDED_EVERY === 0;
  // Ready to continue once both the fixed check and the rotating one are answered.
  const ready = optional ? (fb.reliable !== null || fb.rot !== null || !!fb.note.trim()) : (fb.reliable !== null && fb.rot !== null);
  const pick = (k, v) => setFb((p) => ({ ...p, [k]: v }));

  return (
    <div className="feedback-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h3 style={{ margin: 0 }}>{optional ? "Quick check (optional)" : "Quick check"}</h3>
        {optional && <button className="link-btn" onClick={onSkip}>Skip</button>}
      </div>
      <p className="feedback-sub">{optional ? "Optional. Your answers help us improve the tool." : "Answer 2 quick questions before your next valuation."}</p>

      <div className="fq">
        <div className="q">How does the price look?</div>
        <div className="chip-row">
          {["Too high", "About right", "Too low", "Not sure"].map((v) => (
            <button key={v} className={"chip" + (fb.reliable === v ? " sel" : "")} onClick={() => pick("reliable", v)}>{v}</button>
          ))}
        </div>
      </div>

      <div className="fq">
        <div className="q">{rot.q}</div>
        <div className="chip-row">
          {rot.chips.map((v) => (
            <button key={v} className={"chip" + (fb.rot === v ? " sel" : "")} onClick={() => pick("rot", v)}>{v}</button>
          ))}
        </div>
      </div>

      {(showOpen || optional) && (
        <div className="fq">
          <div className="q">What would make the tool better? <span style={{ fontWeight: 400, color: "#8a938f" }}>(optional)</span></div>
          <textarea className="fb-note" value={fb.note} onChange={(e) => setFb((p) => ({ ...p, note: e.target.value }))} placeholder={"Leave blank if nothing"} />
        </div>
      )}

      <button className="primary-button" disabled={!ready} onClick={onSubmit}>
        {optional ? "Send feedback" : <>Submit &amp; continue</>}
      </button>
    </div>
  );
}
