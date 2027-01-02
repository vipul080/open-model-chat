// Chats live in this browser's IndexedDB: a small record per chat for the list, and its messages apart from it.
// If the browser refuses storage (some private windows), chats are kept in memory until the page closes.
const open = () => new Promise((ok, fail) => {
  const r = indexedDB.open("open-model-chat", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("chats", { keyPath: "id" }); r.result.createObjectStore("msgs", { keyPath: "id" }); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
let db = null, asked = false;
const mem = { chats: new Map(), msgs: new Map() };
export let inMemory = false;

export async function start() {
  try { db = await open(); } catch { inMemory = true; }
}
const run = (mode, stores, work) => new Promise((ok, fail) => {
  const t = db.transaction(stores, mode);
  const out = work(...stores.map((s) => t.objectStore(s)));
  t.oncomplete = () => ok(out?.result);
  t.onerror = t.onabort = () => fail(t.error || new Error("storage failed"));
});
const all = (name) => (db ? run("readonly", [name], (s) => s.getAll()) : Promise.resolve([...mem[name].values()]));

export const allChats = () => all("chats");
export const allMessages = () => all("msgs");
export const getMessages = async (id) => ((db ? await run("readonly", ["msgs"], (s) => s.get(id)) : mem.msgs.get(id))?.msgs) || null;
export const getChat = (id) => (db ? run("readonly", ["chats"], (s) => s.get(id)) : Promise.resolve(mem.chats.get(id)));
export async function put(chat, msgs) {
  if (db && !asked) { asked = true; navigator.storage?.persist?.().catch(() => {}); } // Firefox shows a question for this, so only once there's a chat to keep
  if (!db) { mem.chats.set(chat.id, chat); if (msgs) mem.msgs.set(chat.id, { id: chat.id, msgs }); return; }
  await run("readwrite", ["chats", "msgs"], (c, m) => { c.put(chat); if (msgs) m.put({ id: chat.id, msgs }); });
}
export async function remove(id) {
  if (!db) { mem.chats.delete(id); mem.msgs.delete(id); return; }
  await run("readwrite", ["chats", "msgs"], (c, m) => { c.delete(id); m.delete(id); });
}
