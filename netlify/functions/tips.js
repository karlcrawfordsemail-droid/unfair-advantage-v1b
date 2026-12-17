// The one-tap "tips on what sells" card under a result, for signed-in people.
// Shown once per account: after "Yes" or "No thanks" it is never shown again.
// POST { token, action }
//   action "status"  -> { offer: true|false }  show the card?
//   action "join"    -> { ok }  add to the mailing list (consent wording stored)
//   action "decline" -> { ok }  remember the answer
import { getStore } from "@netlify/blobs";
import { emailFromToken, getJSON, accountKey } from "../lib/allowance.js";
import { addToList, isOnList, RESULT_CONSENT_TEXT } from "../lib/maillist.js";
import { notifyOwner } from "../lib/notify.js";

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    const { token, action } = await req.json();
    const email = await emailFromToken(token);
    if (!email) return json({ offer: false, signedOut: true }, 401);
    // Kept in its own store so this never rewrites the account record (free counts, plans).
    const answers = getStore({ name: "tips-answers", consistency: "strong" });
    const key = accountKey(email);
    const answered = await getJSON(answers, key);

    if (action === "status") {
      if (answered) return json({ offer: false });
      return json({ offer: !(await isOnList(email)) });
    }
    if (action === "join" || action === "decline") {
      if (action === "join") {
        await addToList(email, "result", RESULT_CONSENT_TEXT);
        await notifyOwner("Joined tips list (after a result)", email);
      }
      await answers.setJSON(key, { answer: action === "join" ? "yes" : "no", at: new Date().toISOString() });
      return json({ ok: true });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: "Couldn't save that. Try again." }, 500);
  }
};
