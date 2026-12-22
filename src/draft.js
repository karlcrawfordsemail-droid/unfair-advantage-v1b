// Keeps an unfinished item on this device so a closed tab, a reload, or a trip
// to the email app doesn't make anyone start over. Everything here is
// best-effort: if the browser blocks storage, the app works as before.
const DAY = 24 * 60 * 60 * 1000;

// Photos and details (IndexedDB: photos are too big for localStorage).
function db() {
  return new Promise((ok, no) => {
    const r = indexedDB.open("ptt", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function run(mode, fn) {
  const d = await db();
  try {
    return await new Promise((ok, no) => {
      const t = d.transaction("kv", mode);
      const q = fn(t.objectStore("kv"));
      t.oncomplete = () => ok(q && q.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally { d.close(); }
}
export const saveDraft = (v) => run("readwrite", (s) => s.put({ ...v, at: Date.now() }, "draft")).catch(() => {});
export const clearDraft = () => run("readwrite", (s) => s.delete("draft")).catch(() => {});
export async function loadDraft() {
  try {
    const v = await run("readonly", (s) => s.get("draft"));
    if (!v) return null;
    if (Date.now() - v.at > DAY) { clearDraft(); return null; }
    return v;
  } catch { return null; }
}

// Small markers: the job being priced, the last finished price, sign-in progress.
export function put(name, v) {
  try { if (v) localStorage.setItem("ptt_" + name, JSON.stringify({ ...v, at: Date.now() })); else localStorage.removeItem("ptt_" + name); } catch { /* ignore */ }
}
export function get(name, maxAge = DAY) {
  try {
    const v = JSON.parse(localStorage.getItem("ptt_" + name) || "null");
    if (!v) return null;
    if (Date.now() - v.at > maxAge) { localStorage.removeItem("ptt_" + name); return null; }
    return v;
  } catch { return null; }
}

// Finished prices on this device: the last 10, for 30 days.
const KEEP = 30 * DAY;
export function getItems() {
  try { return (JSON.parse(localStorage.getItem("ptt_items") || "null") || [get("last")]).filter((x) => x && x.jobId && Date.now() - x.at < KEEP); } catch { return []; }
}
export function addItem(it) {
  const list = [{ ...it, at: Date.now() }, ...getItems().filter((x) => x.jobId !== it.jobId)].slice(0, 10);
  try { localStorage.setItem("ptt_items", JSON.stringify(list)); } catch { /* ignore */ }
  return list;
}
export function smallPhoto(src) {
  return new Promise((ok) => {
    if (!src) { ok(""); return; }
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 108;
        const n = Math.min(im.width, im.height);
        c.getContext("2d").drawImage(im, (im.width - n) / 2, (im.height - n) / 2, n, n, 0, 0, 108, 108);
        ok(c.toDataURL("image/jpeg", 0.7));
      } catch { ok(""); }
    };
    im.onerror = () => ok("");
    im.src = src;
  });
}
