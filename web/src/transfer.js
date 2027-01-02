// Saving a chat to a file and opening it again, here or in another copy of the app.
import { UNDONE, strip } from "./history.js";

const FORMAT = "open-model-chat";
const NOTES_MAX = 12000; // same limit as the server

const str = (v) => (typeof v === "string" ? v : "");
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isJson = (s) => { try { return isObj(JSON.parse(s || "{}")); } catch { return false; } };

export function toFile({ msgs, notes, model }) {
  return JSON.stringify({ format: FORMAT, version: 1, exported: new Date().toISOString(), model: model || "", notes: notes || "", messages: msgs.map(strip) }, null, 1);
}
// Every chat in one file. Opened again with the same Import button.
export function toBackup(chats) {
  return JSON.stringify({ format: FORMAT + "-backup", version: 1, exported: new Date().toISOString(),
    chats: chats.map(({ msgs, ...c }) => ({ ...c, messages: msgs.map(strip) })) });
}

// Keeps only what the app understands, and only tool calls that have their results, so the model server accepts the history.
export function cleanMessages(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!isObj(m)) continue;
    if (m.role === "user") {
      const u = { role: "user", content: str(m.content) };
      if (typeof m._text === "string") u._text = m._text;
      if (Array.isArray(m.pictures)) { const p = m.pictures.filter((x) => typeof x === "string"); if (p.length) u.pictures = p; }
      if (Array.isArray(m._files)) {
        const files = m._files.filter(isObj).map((f) => ({ name: str(f.name), path: str(f.path), size: Number(f.size) || 0 }));
        if (files.length) u._files = files;
      }
      if (u.content) out.push(u);
    } else if (m.role === "error") {
      if (str(m.content)) out.push({ role: "error", content: m.content });
    } else if (m.role === "assistant") {
      const a = { role: "assistant", content: str(m.content) };
      if (str(m._reasoning)) a._reasoning = m._reasoning;
      const results = [];
      let j = i + 1;
      for (; j < list.length && (list[j]?.role === "tool" || list[j]?.role === "error"); j++) results.push(list[j]);
      const calls = [], answers = [];
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const id = str(c?.id), name = str(c?.function?.name), args = str(c?.function?.arguments);
        const r = results.find((x) => x.role === "tool" && x.tool_call_id === id);
        if (!id || !name || !isJson(args) || !r || calls.some((x) => x.id === id)) continue;
        calls.push({ id, type: "function", function: { name, arguments: args || "{}" } });
        answers.push({ role: "tool", tool_call_id: id, content: str(r.content) + (r._change?.undone ? UNDONE : ""), _name: str(r._name) || name,
          _args: isObj(r._args) ? Object.fromEntries(Object.entries(r._args).map(([k, v]) => [k, isObj(v) || Array.isArray(v) ? JSON.stringify(v) : v])) : {},
          ...(typeof r._ok === "boolean" ? { _ok: r._ok } : {}) });
      }
      if (calls.length) a.tool_calls = calls;
      if (a.content || a._reasoning || calls.length) out.push(a);
      out.push(...answers);
      for (const r of results) if (r.role === "error" && str(r.content)) out.push({ role: "error", content: r.content });
      i = j - 1;
    }
  }
  return out;
}

// Returns the chats in a file: one from Export, or many from "Export all".
export function fromFile(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error("That isn't a chat file. Choose a .json file saved with Export."); }
  const many = isObj(d) && d.format === FORMAT + "-backup" && Array.isArray(d.chats);
  if (!many && (!isObj(d) || d.format !== FORMAT || !Array.isArray(d.messages))) throw new Error("That file wasn't saved by Open Model Chat's Export.");
  if (d.version > 1) throw new Error("That file comes from a newer version of Open Model Chat. Update this copy first.");
  const chats = (many ? d.chats : [d]).filter((c) => isObj(c) && Array.isArray(c.messages)).map((c) => ({
    msgs: cleanMessages(c.messages), notes: str(c.notes).slice(0, NOTES_MAX), title: str(c.title).slice(0, 120), named: c.named === true,
    pinned: c.pinned === true, created: Number(c.created) || 0, updated: many ? Number(c.updated) || 0 : 0,
  })).filter((c) => c.msgs.some((m) => m.role === "user"));
  if (!chats.length) throw new Error("There are no messages in that file.");
  return chats;
}

// Plain text for reading, or for pasting into a different AI app.
export function toMarkdown({ msgs, notes }) {
  const parts = ["# Chat from Open Model Chat"];
  if (notes?.trim()) parts.push("## Notes\n\n" + notes.trim());
  let last = "";
  const say = (who, text) => { parts.push((who !== last ? `## ${who}\n\n` : "") + text); last = who; };
  for (const m of msgs) {
    if (m.role === "user") say("You", (m._text ?? m.content) + (m._files?.length ? "\n\nAttached: " + m._files.map((f) => f.name).join(", ") : ""));
    else if (m.role === "assistant") {
      const body = str(m.content).replace(/^\s*<think>[\s\S]*?(<\/think>\s*|$)/, "").trim();
      if (body) say("Assistant", body);
    } else if (m.role === "tool") {
      const a = m._args || {};
      const what = str(a.command) || str(a.path) || str(a.source);
      say("Assistant", `*Used ${m._name || "a tool"}${what ? `: ${what.replace(/\s+/g, " ").slice(0, 200)}` : ""}${m._ok === false ? " (failed)" : ""}*`);
    }
  }
  return parts.join("\n\n") + "\n";
}

export function fileName(msgs, ext) {
  const first = msgs.find((m) => m.role === "user");
  const slug = str(first?._text ?? first?.content).normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `chat-${slug || "export"}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.${ext}`;
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
