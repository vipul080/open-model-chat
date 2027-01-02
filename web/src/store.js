// All chats and running replies, outside React: a reply keeps going while you look at another chat.
import { useSyncExternalStore } from "react";
import * as db from "./db.js";
import { forModel, fork, pick, splitThink, strip, titleOf } from "./history.js";

const OLD_CHAT = "omc-chat-v1", MOVED = "omc-moved-v2", CHAT_ID = "omc-chat-id-v1", PREFS = "omc-prefs-v1";
export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const listeners = new Set();
let version = 0, timer = null;
export const S = {
  ready: false, chats: [], active: "", sessions: new Map(), toasts: [],
  info: { workspace: "", models: [], model_ready: null },
  prefs: { effort: "default", model: "", tools: true, autoRun: false, theme: "system", look: "aurora", motion: true, voiceLang: "", voice: "", voiceRate: 1, instructions: "", temperature: null,
    enterSends: true, notify: false, sidebar: true, prompts: [], ...read(PREFS, {}) },
};
function changed() { clearTimeout(timer); timer = null; version++; listeners.forEach((f) => f()); }
const changedSoon = () => { timer ??= setTimeout(changed, 50); }; // tokens arrive faster than is useful to draw
export function useStore() {
  useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => version);
  return S;
}
export function setPrefs(p) { S.prefs = { ...S.prefs, ...p }; write(PREFS, JSON.stringify(S.prefs)); changed(); }
export function toast(text, action, ms = 7000) {
  const t = { id: newId(), text, action };
  S.toasts = [...S.toasts.slice(-2), t]; changed();
  setTimeout(() => closeToast(t.id), ms);
}
export function closeToast(id) { S.toasts = S.toasts.filter((t) => t.id !== id); changed(); }

// ---- chats
const blank = (id) => ({ id, msgs: [], loaded: true, live: null, busy: false, since: 0, runId: "", pending: [], later: [], notes: "", draft: "", files: [], ctrl: null });
export const session = (id = S.active) => S.sessions.get(id);
export const chatOf = (id = S.active) => S.chats.find((c) => c.id === id);
const sortChats = () => { S.chats = [...S.chats].sort((a, b) => b.updated - a.updated); };

const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("omc-chats");
if (tabs) tabs.onmessage = async ({ data: { id } }) => { // another tab changed a chat
  const chat = await db.getChat(id);
  S.chats = S.chats.filter((c) => c.id !== id); if (chat) S.chats.push(chat);
  sortChats();
  const s = S.sessions.get(id);
  if (s && !s.busy && chat) { s.msgs = (await db.getMessages(id)) || []; if (chat.run) follow(s, chat.run, true); }
  if (s && !chat && !s.busy) { S.sessions.delete(id); if (S.active === id) newChat(); }
  changed();
};

let warned = false;
async function save(s, patch = {}, touch = false) {
  if (s.guest && !patch.force) return; // another tab is saving this reply
  delete patch.force;
  const now = Date.now(), old = chatOf(s.id);
  if (!old && !s.msgs.length) return;
  const chat = { id: s.id, created: now, updated: now, title: "", named: false, pinned: false, unread: false, run: null, ...old, moved: false, ...patch };
  if (touch) chat.updated = now;
  if (!chat.named) chat.title = titleOf(s.msgs);
  S.chats = [...S.chats.filter((c) => c.id !== s.id), chat]; sortChats(); changed();
  try { await db.put(chat, s.msgs); tabs?.postMessage({ id: s.id }); }
  catch { if (!warned) { warned = true; toast("This browser's storage is full, so new messages aren't being saved. Export the chat to keep it.", null, 20000); } }
}
export async function patchChat(id, patch) {
  const chat = chatOf(id); if (!chat) return;
  const next = { ...chat, ...patch };
  S.chats = S.chats.map((c) => (c.id === id ? next : c)); changed();
  try { await db.put(next); tabs?.postMessage({ id }); } catch {}
}
export const rename = (id, title) => { title = title.trim().slice(0, 120); if (title) patchChat(id, { title, named: true }); };

const loadNotes = (s) => fetch("/api/notes?chat=" + encodeURIComponent(s.id)).then((r) => r.json()).then((j) => { s.notes = j.notes || ""; changed(); }).catch(() => {});
export async function openChat(id) {
  let s = S.sessions.get(id);
  if (!s) {
    s = blank(id); s.msgs = (await db.getMessages(id)) || [];
    if (S.sessions.has(id)) s = S.sessions.get(id); else S.sessions.set(id, s);
    loadNotes(s);
  }
  S.active = id; write(CHAT_ID, id);
  const chat = chatOf(id);
  if (chat?.unread) patchChat(id, { unread: false });
  if (chat?.run && !s.busy) follow(s, chat.run, true); // another tab started a reply here
  changed();
}
export function newChat() {
  const s = session();
  if (s && !s.msgs.length && !s.busy) return s; // already on an empty one
  const n = blank(newId());
  S.sessions.set(n.id, n); S.active = n.id; write(CHAT_ID, n.id); changed();
  return n;
}
export async function removeChat(id) {
  const chat = chatOf(id); if (!chat) return;
  const s = S.sessions.get(id);
  if (s?.busy) stop(s);
  const msgs = s?.msgs || (await db.getMessages(id)) || [], at = S.chats.indexOf(chat);
  S.chats = S.chats.filter((c) => c.id !== id); S.sessions.delete(id);
  if (S.active === id) { const next = S.chats[Math.min(at, S.chats.length - 1)]; next ? openChat(next.id) : newChat(); }
  changed();
  await db.remove(id); tabs?.postMessage({ id });
  toast(`Deleted "${chat.title}"`, { label: "Undo", run: async () => {
    const back = { ...chat, run: null };
    await db.put(back, msgs); S.chats.push(back); sortChats(); openChat(id); tabs?.postMessage({ id });
  } });
}
export async function removeAll() {
  for (const s of S.sessions.values()) if (s.busy) stop(s);
  const ids = S.chats.map((c) => c.id);
  S.chats = []; S.sessions.clear(); S.active = ""; newChat();
  for (const id of ids) { await db.remove(id); tabs?.postMessage({ id }); }
}
// Adds a chat that came from a file. Returns false if its notes couldn't be stored.
export async function addChat({ msgs, notes, title, named, created, updated, pinned }) {
  const id = newId(), now = Date.now();
  const chat = { id, title: title || titleOf(msgs), named: !!named, created: created || now, updated: updated || now, pinned: !!pinned, unread: false, run: null };
  await db.put(chat, msgs); S.chats.push(chat); sortChats(); tabs?.postMessage({ id });
  let ok = true;
  if (notes) try { ok = (await post("/api/notes", { chat: id, notes })).ok; } catch { ok = false; }
  return { id, ok };
}

// ---- replies
const locks = navigator.locks;
const lockName = (run) => "omc-run-" + run;
// Resolves to a release function, or null if another tab is already looking after this reply.
const claim = (run) => new Promise((ok) => {
  if (!locks) return ok(() => {});
  locks.request(lockName(run), { ifAvailable: true }, (l) => l ? new Promise((free) => ok(free)) : ok(null)).catch(() => ok(() => {}));
});

export function send(s, userMsg, base = s.msgs) {
  s.msgs = [...base, userMsg];
  s.since = Date.now();
  const run = { id: newId(), base: s.msgs.length };
  const p = S.prefs;
  save(s, { run, model: p.model, force: true }, true);
  return follow(s, run, false, {
    messages: forModel(s.msgs), effort: p.effort, model: p.model, tools: p.tools, auto_run: p.autoRun && S.info.commands !== false,
    chat_id: s.id, run_id: run.id, detach: true, ...(S.info.logged ? { log_notice: true } : {}), // only once the notice is on screen
    instructions: p.instructions || "", ...(typeof p.temperature === "number" ? { temperature: p.temperature } : {}),
  });
}

// Follows one reply to its end: starts it (with `body`) or picks up one that is already running.
async function follow(s, run, resume, body) {
  if (s.busy) return;
  s.busy = true; s.runId = run.id; s.live = { reasoning: "", content: "", status: resume ? "Reconnecting" : "" }; s.since ||= Date.now();
  const ctrl = (s.ctrl = new AbortController());
  const mine = () => s.runId === run.id;
  changed();
  const free = await claim(run.id);
  s.guest = !free;
  let ended = false, tries = 0, problem = "";
  while (mine() && !ended && tries < 8) {
    try {
      const r = body ? await post2("/api/chat", body, ctrl.signal) : await fetch("/api/run?id=" + encodeURIComponent(run.id), { signal: ctrl.signal });
      const started = !!body; body = null;
      if (!r.ok || !(r.headers.get("content-type") || "").includes("event-stream")) {
        problem = started ? `The app refused the message (${r.status}).` : "gone"; break;
      }
      if (!mine()) break;
      s.msgs = s.msgs.slice(0, run.base); s.live = { reasoning: "", content: "" }; // the app repeats everything so far
      ended = await readEvents(r, s, mine);
      if (!ended && (S.info.api || 1) < 2) { problem = "gone"; break; } // older app: can't pick it up again
      tries = 0;
    } catch (e) {
      if (!mine()) break;
      if (body) { problem = "Can't reach the app. Check that it's running, then try again."; break; }
    }
    if (!ended && mine()) { tries++; s.live = { ...(s.live || {}), status: "Reconnecting" }; changed(); await wait(Math.min(5000, 400 * 2 ** tries)); }
  }
  if (mine()) {
    if (!ended) {
      const l = s.live;
      if (l?.content?.trim()) s.msgs = [...s.msgs, { role: "assistant", content: l.content, _reasoning: l.reasoning, _stopped: true }];
      s.msgs = [...s.msgs, { role: "error", content: problem && problem !== "gone" ? problem : "The app was closed or restarted while this reply was being written, so it stops here." }];
    }
    if (s.guest) { // the tab that started this saves it; if that tab is gone, this one does
      const now = await claim(run.id);
      if (now) { s.guest = false; await finish(s); now(); }
      else { settle(s); await wait(600); s.guest = false; s.msgs = (await db.getMessages(s.id)) || s.msgs; changed(); }
    } else await finish(s);
  }
  free?.();
}
const post2 = (path, body, signal) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

async function readEvents(r, s, mine) {
  const rd = r.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await rd.read();
    if (done) return false;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const line = buf.slice(0, i).replace(/^data: /, ""); buf = buf.slice(i + 2);
      if (!line) continue;
      if (!mine()) return false;
      const ev = JSON.parse(line);
      if (ev.type === "done") return true;
      handle(s, ev);
    }
  }
}
function handle(s, ev) {
  const add = (m) => { s.msgs = [...s.msgs, m]; save(s); };
  const live = (p) => { s.live = { reasoning: "", content: "", ...s.live, ...p }; changedSoon(); };
  if (ev.type === "step") { s.live = { reasoning: "", content: "" }; changedSoon(); }
  else if (ev.type === "interrupted") { s.live = { reasoning: "", content: "", status: "Reading your new message" }; changedSoon(); }
  else if (ev.type === "status") live({ status: ev.text, approval: null });
  else if (ev.type === "reasoning") live({ status: "Thinking", reasoning: (s.live?.reasoning || "") + ev.text });
  else if (ev.type === "content") live({ status: "", content: (s.live?.content || "") + ev.text });
  else if (ev.type === "notes") { s.notes = ev.text || ""; changedSoon(); }
  else if (ev.type === "message") { s.live = { reasoning: "", content: "" }; add({ ...ev.message, _reasoning: ev.reasoning, _usage: ev.usage }); }
  else if (ev.type === "tool") { s.live = { reasoning: "", content: "" }; add({ ...ev.message, _name: ev.name, _args: ev.args, _ok: ev.ok, ...(ev.change ? { _change: ev.change } : {}) }); }
  else if (ev.type === "error") add({ role: "error", content: ev.text });
  else if (ev.type === "approve") { s.live = { reasoning: "", content: "", approval: ev }; changed(); ping(s, ev.args?.plan ? "wants to send something to GitHub" : "wants to run a command"); }
  else if (ev.type === "injected") {
    const p = s.pending.find((x) => x.id === ev.id);
    s.pending = s.pending.filter((x) => x.id !== ev.id);
    add({ ...ev.message, _text: p ? p.text : ev.message.content.replace(/^\[[^\]]*\]\n/, ""), ...(p?.files?.length ? { _files: p.files } : {}) });
  }
}
function settle(s) { s.live = null; s.busy = false; s.runId = ""; s.ctrl = null; s.since = 0; changed(); }
async function finish(s) {
  s.later.push(...s.pending); s.pending = [];
  settle(s);
  const away = S.active !== s.id || document.hidden;
  await save(s, { run: null, unread: S.active !== s.id }, true);
  if (s.later.length) { // written as the reply was ending: goes out as the next message
    const items = s.later; s.later = [];
    const files = items.flatMap((x) => x.files || []);
    send(s, { role: "user", content: items.map((x) => x.content).join("\n\n"), ...(items.some((x) => x.pictures) ? { pictures: items.flatMap((x) => x.pictures || []) } : {}), _text: items.map((x) => x.text).join("\n\n"), ...(files.length ? { _files: files } : {}) });
  } else if (away) ping(s, "finished its reply");
}
export function stop(s) {
  if (!s.busy) return;
  const id = s.runId, l = s.live, ctrl = s.ctrl;
  const [think, body] = splitThink(l?.content || "");
  if (body.trim() || l?.reasoning || think) s.msgs = [...s.msgs, { role: "assistant", content: body, _reasoning: l.reasoning || think, _stopped: true }];
  const back = [...s.pending, ...s.later]; s.pending = []; s.later = []; // unsent messages go back in the box
  if (back.length) s.draft = [s.draft, ...back.map((x) => x.text)].filter(Boolean).join("\n\n");
  s.guest = false;
  settle(s);
  save(s, { run: null }, true);
  post("/api/stop", { run_id: id }).catch(() => {}).finally(() => ctrl?.abort());
}
export async function steer(s, item) {
  s.pending = [...s.pending, item]; changed();
  const run = s.runId;
  let queued = false;
  try { queued = (await (await post("/api/steer", { run_id: run, id: item.id, content: item.content, pictures: item.pictures })).json()).queued; } catch {}
  if (queued || !s.pending.some((p) => p.id === item.id)) return;
  s.pending = s.pending.filter((p) => p.id !== item.id);
  if (s.busy) { s.later.push(item); changed(); }
  else send(s, { role: "user", content: item.content, ...(item.pictures ? { pictures: item.pictures } : {}), _text: item.text, ...(item.files.length ? { _files: item.files } : {}) });
}
export function decide(s, allow, always) {
  const id = s.live?.approval?.id; if (!id) return;
  if (always) setPrefs({ autoRun: true });
  s.live = { ...s.live, approval: null, status: allow ? (s.live.approval.args?.plan ? "Sending to GitHub" : "Running command") : "" }; changed();
  post("/api/approve", { id, allow }).catch(() => {});
}

// ---- answering again, editing, versions
const lastUser = (msgs, i) => { while (i >= 0 && msgs[i].role !== "user") i--; return i; };
export function again(s, i = s.msgs.length - 1) {
  if (s.busy) return;
  const u = lastUser(s.msgs, i); if (u < 0) return;
  const next = fork(s.msgs, u, s.msgs[u]);
  send(s, next[u], next.slice(0, u));
}
export function edit(s, i, text) {
  if (s.busy || !text.trim()) return;
  const old = s.msgs[i], at = old._files?.length ? old.content.indexOf("\n\n[Attached files") : -1;
  const tail = at < 0 ? "" : old.content.slice(at);
  const { _text, ...rest } = old;
  const next = fork(s.msgs, i, { ...rest, content: text + tail, ...(tail ? { _text: text } : {}) });
  send(s, next[i], next.slice(0, i));
}
export function showVersion(s, i, k) { if (!s.busy) { s.msgs = pick(s.msgs, i, k); save(s); } }

// ---- file changes
// Takes changes back (newest first), or puts them back (oldest first). Stops at the first one that can't be done.
export async function undo(s, ids, redo = false) {
  if (s.busy || s.undoing || !ids.length) return;
  s.undoing = true; changed();
  let r = { done: [] };
  try { r = await (await post("/api/undo", { ids: redo ? ids : [...ids].reverse(), redo })).json(); } catch { r.error = "Can't reach the app. Check that it's running, then try again."; }
  s.undoing = false;
  const done = new Set(r.done || []);
  s.msgs = s.msgs.map((m) => (done.has(m._change?.id) ? { ...m, _change: { ...m._change, undone: !redo } } : m));
  changed();
  if (done.size) save(s);
  if (r.error) toast(r.error);
}
// A new chat that starts with everything up to message i.
export async function branch(s, i) {
  const chat = chatOf(s.id), name = (chat?.title || titleOf(s.msgs)).replace(/ \(branch\)$/, "").slice(0, 110);
  const { id, ok } = await addChat({ msgs: s.msgs.slice(0, i + 1).map(strip), notes: s.notes, title: name + " (branch)", named: true });
  await openChat(id);
  toast("New chat from here. The first one is unchanged." + (ok ? "" : " The model's notes couldn't be copied."));
}

// ---- telling you about it
function ping(s, what) {
  if (!S.prefs.notify || !document.hidden || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const n = new Notification(`${modelName() || "The model"} ${what}`, { body: chatOf(s.id)?.title || "", tag: s.id });
  n.onclick = () => { window.focus(); openChat(s.id); n.close(); };
}

// ---- start
let lastError = "", pollTimer = 0;
export const modelName = () => S.info.choices?.find((c) => c.id === S.info.choice)?.name || S.prefs.model;
// Close the running model and start another one (only when the app was started with --models-command).
export async function switchModel(c) {
  try {
    const r = await (await post("/api/switch", { id: c.id })).json();
    if (r.error) return toast(r.error);
    S.info = { ...S.info, starting: c.name }; lastError = ""; changed();
    clearTimeout(pollTimer); pollTimer = setTimeout(poll, 800);
  } catch { toast("Can't reach the app."); }
}
export const checkNow = () => poll();
async function poll() {
  try {
    S.info = await (await fetch("/api/info")).json();
    const { models = [], default_model, switch_error } = S.info;
    if (switch_error && switch_error !== lastError) toast(switch_error, null, 15000);
    lastError = switch_error || "";
    if (models.length && !models.includes(S.prefs.model)) setPrefs({ model: models.includes(default_model) ? default_model : models[0] });
  } catch { S.info = { ...S.info, model_ready: null }; }
  changed();
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, S.info.starting ? 1000 : S.info.model_ready && (S.info.models?.length || !S.info.servers) ? 20000 : 3000);
}
// Earlier versions kept one chat in localStorage. Copy it over; again if a page left open in the old version added to it.
async function moveOldChat(id) {
  const raw = localStorage.getItem(OLD_CHAT) || "", old = read(OLD_CHAT, []), mark = `${raw.length}:${raw.slice(-40)}`, moved = localStorage.getItem(MOVED);
  if (!Array.isArray(old) || !old.length || moved === mark) return;
  const had = chatOf(id), now = Date.now();
  if (had && !had.moved && !moved) return;
  const chat = { id: had && !had.moved ? newId() : id || newId(), title: titleOf(old), named: false, created: now, updated: now, pinned: false, unread: false, run: null, ...(had?.moved ? had : {}), moved: true };
  await db.put(chat, old); S.chats = [...S.chats.filter((c) => c.id !== chat.id), chat]; sortChats();
  write(MOVED, mark);
}
export async function boot() {
  await db.start();
  S.chats = await db.allChats().catch(() => []); sortChats();
  const active = localStorage.getItem(CHAT_ID);
  await moveOldChat(active).catch(() => {});
  await poll();
  for (const c of S.chats.filter((c) => c.run)) { // replies that were running when the page closed
    const s = blank(c.id); s.msgs = (await db.getMessages(c.id)) || [];
    S.sessions.set(c.id, s); loadNotes(s); follow(s, c.run, true);
  }
  if (active && chatOf(active)) await openChat(active); else newChat();
  S.ready = true; changed();
  if (db.inMemory) toast("This browser isn't letting the app save chats, so they'll be gone when you close the page.", null, 15000);
}
