// Finding and downloading models: what's in the download list, kept fresh while something is running.
import { useSyncExternalStore } from "react";
import { toast } from "./store.js";

export const H = { jobs: [], free: 0, folder: "", v: 0 };
const subs = new Set();
const changed = () => { H.v++; subs.forEach((f) => f()); };
export const useHub = () => { useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => H.v); return H; };
export const active = (j) => ["queued", "downloading", "checking"].includes(j.state);
export const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

let timer = 0;
function take(d) {
  for (const j of d.jobs) {
    const was = H.jobs.find((x) => x.id === j.id);
    if (was && active(was) && j.state === "done") toast(`${j.label} is downloaded.`);
    if (was && active(was) && j.state === "failed") toast(j.error);
  }
  Object.assign(H, { jobs: d.jobs, free: d.free, folder: d.folder });
  changed();
  clearTimeout(timer);
  if (H.jobs.some(active)) timer = setTimeout(refresh, document.hidden ? 5000 : 1000);
}
export async function refresh() {
  try { const d = await (await fetch("/api/hub/downloads")).json(); if (d.jobs) take(d); }
  catch { clearTimeout(timer); if (H.jobs.some(active)) timer = setTimeout(refresh, 5000); }
}
// what: { do: "download", repo, key } or { do: "pause" | "resume" | "remove" | "reveal", id }
export async function act(what) {
  try {
    const d = await (await fetch("/api/hub", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(what) })).json();
    if (d.error) { toast(d.error); return false; }
    take(d);
    return true;
  } catch { toast("Can't reach the app."); return false; }
}
export async function search(q, sort, format, signal) {
  const r = await fetch("/api/hub/search?" + new URLSearchParams({ q, sort, format }), { signal });
  const d = await r.json();
  if (d.error) throw new Error(d.error);
  return d;
}
