// Emails the owner when a visitor does something worth knowing about (signup, purchase).
// Turn off by setting the Netlify env var OWNER_ALERTS=off.
const OWNER = "karlcrawfordsemail@gmail.com";

export async function notifyOwner(what, email) {
  try {
    if (String(process.env.OWNER_ALERTS || "").toLowerCase() === "off") return;
    if (!process.env.RESEND_API_KEY) return;
    if (email && String(email).toLowerCase() === OWNER) return; // skip your own tests
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date());
    const from = process.env.RESEND_FROM || "PriceThisThing <onboarding@resend.dev>";
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [OWNER],
        subject: `PriceThisThing: ${what}`,
        text: `${what}\n\nEmail: ${email || "(none)"}\nTime: ${when} (Eastern)\n\nFull visitor report: open PriceThisThing while signed in and tap "Visitor steps" at the bottom.`,
      }),
    });
  } catch (e) { console.log("[NOTIFY] failed", String(e).slice(0, 120)); }
}
