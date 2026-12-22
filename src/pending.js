// Remembers a valuation in progress on this device, so the price isn't lost if
// the page closes during the wait. Best-effort: ignored if storage is blocked.
const KEY = "ptt_pending", MAX_AGE = 24 * 60 * 60 * 1000;
export function savePending(v) {
  try { if (v) localStorage.setItem(KEY, JSON.stringify({ ...v, at: Date.now() })); else localStorage.removeItem(KEY); } catch { /* ignore */ }
}
export function getPending() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (v && Date.now() - v.at < MAX_AGE) return v;
    localStorage.removeItem(KEY);
  } catch { /* ignore */ }
  return null;
}
