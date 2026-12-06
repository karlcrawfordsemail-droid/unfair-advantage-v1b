// Temporary owner-only helper: find past valuations matching a word, to pick a sample result.
import { getStore } from "@netlify/blobs";
import { emailFromToken } from "../lib/allowance.js";
export default async (req) => {
  const url = new URL(req.url);
  if ((await emailFromToken(url.searchParams.get("token"))) !== "karlcrawfordsemail@gmail.com") return new Response("no", { status: 403 });
  const q = (url.searchParams.get("q") || "copper").toLowerCase();
  const store = getStore("valuations");
  const { blobs } = await store.list();
  const out = [];
  for (const b of blobs) {
    try {
      const d = await store.get(b.key, { type: "json" });
      const r = d && d.result;
      if (r && JSON.stringify(r).toLowerCase().includes(q)) out.push({ key: b.key, itemType: r.itemType, value: r.value, result: r });
    } catch {}
  }
  return new Response(JSON.stringify({ total: blobs.length, matches: out }), { headers: { "content-type": "application/json" } });
};
