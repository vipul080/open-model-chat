// The GitHub connection: who is signed in, your repositories, and sending a folder's changes.
import { useSyncExternalStore } from "react";
import { S, toast } from "./store.js";

export const G = { state: null, v: 0 };
const subs = new Set();
const changed = () => { G.v++; subs.forEach((f) => f()); };
export const useGitHub = () => { useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => G.v); return G.state; };

async function ask(url, body) {
  let d;
  try { d = await (await fetch(url, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(); }
  catch { throw new Error("Can't reach the app."); }
  if (d.error && !("connected" in d)) throw new Error(d.error);
  return d;
}
let timer = 0;
function take(d) {
  if (G.state?.signing && d.connected) toast(`Connected to GitHub as ${d.user}.`);
  G.state = d; changed();
  clearTimeout(timer);
  if (d.signing) timer = setTimeout(look, 2000); // until the sign-in on github.com is finished
}
export async function look() {
  try { take(await ask("/api/github")); } catch { if (G.state?.signing) timer = setTimeout(look, 4000); }
}
export async function act(what) { // connect | cancel | disconnect
  try { take(await ask("/api/github", { do: what })); } catch (e) { toast(e.message); }
}
export const repos = async (q) => (await ask("/api/github/repos?" + new URLSearchParams({ q }))).repos;
export const folders = async () => (await ask("/api/github/folders")).folders;
export const post = (what) => ask("/api/github", what);
export const since = (iso) => {
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  return !iso ? "" : d < 1 ? "today" : d < 2 ? "yesterday" : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};
export const canUse = () => !!S.info.github;
