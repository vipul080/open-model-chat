import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp, Square, Plus, FolderOpen, FolderPlus, FilePlus2, FilePen, FileText,
  MoveRight, ListTree, ChevronRight, Check, X, Sparkles, Brain, Cpu, AlertTriangle, Wrench, ChevronDown,
  Terminal, ScrollText, Zap, Paperclip, Loader2, Upload, HardDrive, NotebookPen, Copy, Download,
} from "lucide-react";
import { toFile, fromFile, toMarkdown, fileName, download } from "./transfer.js";

const STORE = "omc-chat-v1";
const PREFS = "omc-prefs-v1";
const CHAT_ID = "omc-chat-id-v1";
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
function loadChatId() { let id = localStorage.getItem(CHAT_ID); if (!id) { id = newId(); localStorage.setItem(CHAT_ID, id); } return id; }
function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS) || "{}"); } catch { return {}; } }
const TOOL_META = {
  list_folder: { icon: ListTree, label: "Listed folder", fail: "Couldn't list folder" },
  read_file: { icon: FileText, label: "Read file", fail: "Couldn't read file" },
  create_folder: { icon: FolderPlus, label: "Created folder", fail: "Couldn't create folder" },
  write_file: { icon: FilePlus2, label: "Wrote file", fail: "Couldn't write file" },
  edit_file: { icon: FilePen, label: "Edited file", fail: "Couldn't edit file" },
  append_file: { icon: FilePen, label: "Added to file", fail: "Couldn't add to file" },
  update_notes: { icon: NotebookPen, label: "Updated its notes", fail: "Couldn't save notes" },
  rename_or_move: { icon: MoveRight, label: "Moved", fail: "Couldn't move" },
  run_command: { icon: Terminal, label: "Ran", fail: "Command failed" },
  command_output: { icon: ScrollText, label: "Checked output", fail: "Couldn't check output" },
  stop_command: { icon: Square, label: "Stopped", fail: "Couldn't stop" },
};
const SUGGESTIONS = [
  "Create a folder called notes with a todo.md listing 3 tasks",
  "What's in my workspace?",
  "Write a Python script hello.py that prints the date",
  "Explain how mixture-of-experts models work, briefly",
];

function splitThink(c = "") {
  const m = c.match(/^\s*<think>([\s\S]*?)(<\/think>\s*|$)/);
  return m ? [m[1].trim(), c.slice(m[0].length)] : ["", c];
}
const apiOnly = (msgs) =>
  msgs.filter((m) => m.role !== "error").map(({ _reasoning, _name, _args, _ok, _usage, _files, _text, ...m }) => m);
const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB`
  : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const INLINE_MAX = 100 * 1024; // with tools off, small text files are pasted into the message

// Streams the file as the raw request body, reporting progress (0-100).
function uploadFile(file, onProgress, xhrs, id) {
  return new Promise((ok, fail) => {
    const x = new XMLHttpRequest();
    xhrs.current[id] = x;
    x.open("POST", "/api/upload?name=" + encodeURIComponent(file.name));
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.floor((e.loaded / e.total) * 100)); };
    x.onload = () => {
      delete xhrs.current[id];
      let j = {}; try { j = JSON.parse(x.responseText); } catch {}
      x.status >= 200 && x.status < 300 ? ok(j) : fail(new Error(j.error || `HTTP ${x.status}`));
    };
    x.onerror = () => { delete xhrs.current[id]; fail(new Error("connection lost")); };
    x.onabort = () => { delete xhrs.current[id]; fail(new Error("cancelled")); };
    x.send(file);
  });
}

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(STORE) || "[]"); } catch { return []; }
}

export default function App() {
  const [msgs, setMsgs] = useState(loadHistory);
  const [chatId, setChatId] = useState(loadChatId);
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  useEffect(() => { try { localStorage.setItem(CHAT_ID, chatId); } catch {} }, [chatId]);
  useEffect(() => {
    fetch("/api/notes?chat=" + encodeURIComponent(chatId)).then((r) => r.json()).then((j) => setNotes(j.notes || "")).catch(() => {});
  }, [chatId]);
  const [live, setLive] = useState(null); // {reasoning, content} while streaming
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const prefs0 = loadPrefs();
  const [effort, setEffort] = useState(prefs0.effort || "default");
  const [model, setModel] = useState(prefs0.model || "");
  const [tools, setTools] = useState(prefs0.tools ?? true);
  const [autoRunPref, setAutoRun] = useState(prefs0.autoRun ?? false);
  const [info, setInfo] = useState({ workspace: "", models: [], model_ready: null });
  const commands = info.commands !== false;
  const autoRun = commands && autoRunPref;
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef(null);
  const runRef = useRef("");          // id of the reply that is running, for messages sent meanwhile
  const [pending, setPending] = useState([]); // messages sent while it runs, not yet read by the model
  const pendingRef = useRef([]);
  const laterRef = useRef([]);        // sent too late to join the run: sent as the next message
  const setPend = (f) => { pendingRef.current = f(pendingRef.current); setPending(pendingRef.current); };
  const endRef = useRef(null);
  const taRef = useRef(null);

  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(msgs)); } catch {} }, [msgs]);
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify({ effort, model, tools, autoRun: autoRunPref })); } catch {} }, [effort, model, tools, autoRunPref]);
  useEffect(() => {
    if (info.models?.length && !info.models.includes(model)) setModel(info.default_model || info.models[0]);
  }, [info]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs, live]);
  useEffect(() => {
    let t;
    const poll = async () => {
      try {
        const j = await (await fetch("/api/info")).json();
        setInfo(j);
        if (!j.model_ready) t = setTimeout(poll, 3000);
      } catch { setInfo((i) => ({ ...i, model_ready: null })); t = setTimeout(poll, 3000); }
    };
    poll();
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!busy) return;
    const s = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.round((Date.now() - s) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  const [files, setFiles] = useState([]); // attachments for the next message
  const [dragging, setDragging] = useState(false);
  const uploading = files.some((f) => f.status === "uploading");
  const xhrs = useRef({});

  async function addFiles(list) {
    for (const file of Array.from(list || [])) {
      const id = Math.random().toString(36).slice(2);
      const max = info.max_upload || 50 * 1073741824;
      if (file.size > max) {
        setFiles((fs) => [...fs, { id, name: file.name, size: file.size, status: "error", error: `over ${fmtSize(max)}` }]);
        continue;
      }
      setFiles((fs) => [...fs, { id, name: file.name, size: file.size, status: "uploading", pct: 0 }]);
      try {
        const inline = file.size <= INLINE_MAX ? await file.text().catch(() => null) : null;
        const j = await uploadFile(file, (pct) => setFiles((fs) => fs.map((f) => f.id === id ? { ...f, pct } : f)), xhrs, id);
        setFiles((fs) => fs.map((f) => f.id === id ? { ...f, status: "done", path: j.path, text: j.text, inline: j.text ? inline : null } : f));
      } catch (e) {
        setFiles((fs) => fs.map((f) => f.id === id ? { ...f, status: "error", error: String(e.message || e) } : f));
      }
    }
  }

  function withAttachments(text) {
    const done = files.filter((f) => f.status === "done");
    if (!done.length) return { content: text, list: [] };
    const list = done.map((f) => ({ name: f.name, path: f.path, size: f.size }));
    const ask = text || "Please look at the attached file" + (done.length > 1 ? "s." : ".");
    let content = ask + "\n\n[Attached files, saved in the workspace: " +
      done.map((f) => `${f.path} (${fmtSize(f.size)}${f.text ? "" : ", binary"})`).join(", ") + "]";
    if (!tools) {
      for (const f of done) if (f.inline != null) content += `\n\n--- ${f.name} ---\n\`\`\`\n${f.inline}\n\`\`\``;
    }
    return { content, list, ask };
  }

  async function steerSend(text) {
    const att = withAttachments(text);
    const item = { id: newId(), content: att.content, text: att.list.length ? att.ask : text, files: att.list };
    setPend((p) => [...p, item]); setInput(""); setFiles([]);
    try {
      const r = await fetch("/api/steer", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: runRef.current, id: item.id, content: item.content }) });
      const j = await r.json();
      if (!j.queued && pendingRef.current.some((p) => p.id === item.id)) { // the reply just ended: send it next
        setPend((p) => p.filter((x) => x.id !== item.id)); laterRef.current.push(item);
      }
    } catch { setPend((p) => p.filter((x) => x.id !== item.id)); laterRef.current.push(item); }
  }

  async function send(text, preset) {
    text = (text || "").trim();
    const hasFiles = files.some((f) => f.status === "done");
    if ((!text && !hasFiles && !preset) || uploading) return;
    if (busy) return steerSend(text);
    let userMsg;
    if (preset) {
      userMsg = { role: "user", content: preset.content };
      if (preset.files?.length || preset.text !== preset.content) { userMsg._files = preset.files; userMsg._text = preset.text; }
    } else {
      const att = withAttachments(text);
      userMsg = { role: "user", content: att.content };
      if (att.list.length) { userMsg._files = att.list; userMsg._text = att.ask; }
    }
    const runId = newId(); runRef.current = runId;
    const next = [...msgs, userMsg];
    setMsgs(next); if (!preset) { setInput(""); setFiles([]); } setBusy(true); setLive({ reasoning: "", content: "" });
    const ctrl = new AbortController(); abortRef.current = ctrl;
    let acc = next;
    const push = (m) => { acc = [...acc, m]; setMsgs(acc); };
    try {
      const r = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiOnly(next), effort, model, tools, auto_run: autoRun, chat_id: chatId, run_id: runId }), signal: ctrl.signal,
      });
      const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i).replace(/^data: /, ""); buf = buf.slice(i + 2);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "step") setLive({ reasoning: "", content: "" });
          else if (ev.type === "status") setLive((l) => ({ ...l, status: ev.text }));
          else if (ev.type === "notes") setNotes(ev.text || "");
          else if (ev.type === "interrupted") setLive({ reasoning: "", content: "", status: "Reading your new message…" });
          else if (ev.type === "injected") {
            const p = pendingRef.current.find((x) => x.id === ev.id);
            setPend((ps) => ps.filter((x) => x.id !== ev.id));
            push({ ...ev.message, _text: p ? p.text : ev.message.content.replace(/^\[[^\]]*\]\n/, ""), _files: p?.files?.length ? p.files : undefined });
          }
          else if (ev.type === "reasoning") setLive((l) => ({ ...l, status: "", reasoning: (l?.reasoning || "") + ev.text }));
          else if (ev.type === "content") setLive((l) => ({ ...l, status: "", content: (l?.content || "") + ev.text }));
          else if (ev.type === "message") { setLive(null); push({ ...ev.message, _reasoning: ev.reasoning, _usage: ev.usage }); }
          else if (ev.type === "approve") setLive({ reasoning: "", content: "", approval: ev });
          else if (ev.type === "tool") push({ ...ev.message, _name: ev.name, _args: ev.args, _ok: ev.ok });
          else if (ev.type === "error") push({ role: "error", content: ev.text });
        }
      }
    } catch (e) {
      if (e.name !== "AbortError") push({ role: "error", content: "Request failed: " + e.message });
      // drop a trailing tool request whose results never arrived, so history stays valid
      const last = acc[acc.length - 1];
      if (last?.role === "assistant" && last.tool_calls?.length) { acc = acc.slice(0, -1); setMsgs(acc); }
    } finally {
      const left = pendingRef.current; setPend(() => []); runRef.current = "";
      if (ctrl.signal.aborted) {   // Stop pressed: give unsent messages back to the box
        const back = [...left, ...laterRef.current].map((x) => x.text).join("\n\n");
        laterRef.current = []; if (back) setInput((v) => (v ? v + "\n\n" : "") + back);
      } else laterRef.current.push(...left);
      setLive(null); setBusy(false); abortRef.current = null; taRef.current?.focus();
    }
  }

  // Messages that arrived as a reply was ending go out as the next message.
  useEffect(() => {
    if (busy || !laterRef.current.length) return;
    const items = laterRef.current; laterRef.current = [];
    send("", { content: items.map((x) => x.content).join("\n\n"), text: items.map((x) => x.text).join("\n\n"),
      files: items.flatMap((x) => x.files || []) });
  }, [busy]);

  async function decide(allow, always) {
    const id = live?.approval?.id; if (!id) return;
    if (always) setAutoRun(true);
    setLive((l) => ({ ...l, approval: null, status: allow ? "Running command" : "" }));
    try {
      await fetch("/api/approve", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, allow }) });
    } catch {}
  }

  // Move a chat between copies of the app: Export saves it as a file, Import opens one.
  const [incoming, setIncoming] = useState(null); // {name, msgs, notes} waiting for an OK to replace the open chat
  const [notice, setNotice] = useState("");
  function exportChat(kind) {
    if (kind === "md") download(fileName(msgs, "md"), toMarkdown({ msgs, notes }), "text/markdown");
    else download(fileName(msgs, "json"), toFile({ msgs, notes, model }), "application/json");
  }
  async function pickImport(file) {
    setNotice(""); setIncoming(null);
    try {
      if (file.size > 50 * 1048576) throw new Error("That file is too big to be a chat.");
      const chat = { name: file.name, ...fromFile(await file.text()) };
      if (msgs.length) setIncoming(chat); else await openChat(chat);
    } catch (e) { setNotice(String(e.message || e)); }
  }
  async function openChat(chat) {
    setIncoming(null);
    try { localStorage.setItem(STORE, JSON.stringify(chat.msgs)); }
    catch { return setNotice("That chat is too long for this browser to keep, so it wasn't opened."); }
    const id = newId();
    let warn = "";
    if (chat.notes) {
      try {
        const r = await fetch("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat: id, notes: chat.notes }) });
        if (!r.ok) throw new Error();
      } catch { warn = "The chat was opened, but the model's notes couldn't be saved here."; }
    }
    setMsgs(chat.msgs); setNotes(warn ? "" : chat.notes); setChatId(id); setShowNotes(false); setNotice(warn);
  }

  const empty = msgs.length === 0 && !live;

  return (
    <div className="relative flex h-full flex-col text-zinc-900 dark:text-zinc-100"
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={(e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); } }}>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-50 grid place-items-center bg-indigo-500/10 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-indigo-400 bg-white/90 px-10 py-8 text-indigo-700 shadow-xl dark:bg-zinc-900/90 dark:text-indigo-300">
            <Upload size={28} /><div className="text-sm font-semibold">Drop files to attach</div>
          </div>
        </div>
      )}
      <Header info={info} effort={effort} setEffort={setEffort} busy={busy}
        model={model} setModel={setModel} tools={tools} setTools={setTools} autoRun={autoRun} setAutoRun={setAutoRun} commands={commands}
        notes={notes} showNotes={showNotes} setShowNotes={setShowNotes}
        canExport={msgs.length > 0} onExport={exportChat} onImport={pickImport}
        onNew={() => { if (!busy) { setNotice(""); setIncoming(null); setMsgs([]); setChatId(newId()); setNotes(""); setShowNotes(false); } }} />
      {incoming && (
        <div role="alertdialog" aria-label="Import chat" className="border-b border-indigo-200 bg-indigo-50/80 dark:border-indigo-900/60 dark:bg-indigo-950/40">
          <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-2 px-4 py-3 text-sm">
            <span className="mr-auto min-w-0">Opening <b className="break-all">{incoming.name}</b> replaces the chat that's open now.</span>
            <button disabled={busy} onClick={() => { exportChat("json"); openChat(incoming); }}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40">Save this chat, then open</button>
            <button disabled={busy} onClick={() => openChat(incoming)}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800">Replace it</button>
            <button onClick={() => setIncoming(null)}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800">Cancel</button>
          </div>
        </div>
      )}
      {notice && (
        <div role="alert" className="border-b border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/40">
          <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            <AlertTriangle size={15} className="shrink-0" /> <span className="mr-auto">{notice}</span>
            <button onClick={() => setNotice("")} aria-label="Close" className="rounded p-1 hover:bg-rose-100 dark:hover:bg-rose-900/40"><X size={14} /></button>
          </div>
        </div>
      )}
      {showNotes && (
        <div className="border-b border-amber-200 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="mx-auto max-h-72 w-full max-w-3xl overflow-y-auto px-4 py-3">
            <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <NotebookPen size={13} /> The model's notes for this chat
            </div>
            {notes
              ? <div className="prose-chat text-sm text-zinc-800 dark:text-zinc-200"><ReactMarkdown remarkPlugins={[remarkGfm]}>{notes}</ReactMarkdown></div>
              : <div className="text-xs text-zinc-500">No notes yet. The model writes notes when it works on a task with several steps.</div>}
          </div>
        </div>
      )}

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-8">
          {empty ? (
            <Empty onPick={(s) => send(s)} workspace={info.workspace} tools={tools} info={info} commands={commands} />
          ) : (
            <div className="flex flex-col gap-5">
              {msgs.map((m, i) => <Message key={i} m={m} />)}
              {live && <LiveTurn live={live} elapsed={elapsed} onDecide={decide} />}
            </div>
          )}
          <div ref={endRef} className="h-4" />
        </div>
      </main>

      <Composer taRef={taRef} input={input} setInput={setInput} busy={busy} model={model} tools={tools} autoRun={autoRun} commands={commands}
        full={!!info.full_access} files={files} onAddFiles={addFiles} onRemoveFile={(id) => { xhrs.current[id]?.abort(); setFiles((fs) => fs.filter((f) => f.id !== id)); }} uploading={uploading} pending={pending}
        onSend={() => send(input)} onStop={() => abortRef.current?.abort()} />
    </div>
  );
}

function Header({ info, effort, setEffort, busy, onNew, model, setModel, tools, setTools, autoRun, setAutoRun, commands, notes, showNotes, setShowNotes, canExport, onExport, onImport }) {
  const status = info.model_ready === true ? ["Model ready", "bg-emerald-500"]
    : info.model_ready === false ? ["Model server not reachable", "bg-amber-500 animate-pulse"] : ["App offline", "bg-rose-500"];
  return (
    <header className="sticky top-0 z-10 border-b border-zinc-200/70 bg-white/80 backdrop-blur-xl dark:border-zinc-800/70 dark:bg-zinc-950/80">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-500/30">
            <Sparkles size={16} />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-tight">Open Model Chat</div>
            <div className="flex items-center gap-1.5 text-xs text-zinc-500" title={info.error || info.backend}>
              <span className={`h-1.5 w-1.5 rounded-full ${status[1]}`} />{status[0]}
            </div>
          </div>
        </div>
        <label className="relative flex items-center" title={`Models served by ${info.backend || "the backend"}`}>
          <Cpu size={13} className="pointer-events-none absolute left-2.5 text-zinc-500" />
          <select value={model} disabled={busy || !info.models?.length} onChange={(e) => setModel(e.target.value)}
            className="max-w-[240px] appearance-none truncate rounded-lg border border-zinc-200 bg-white py-1.5 pl-7 pr-7 text-xs font-medium outline-none hover:bg-zinc-50 focus:border-indigo-400 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800">
            {info.models?.length ? info.models.map((m) => <option key={m} value={m}>{m}</option>) : <option>No models found</option>}
          </select>
          <ChevronDown size={13} className="pointer-events-none absolute right-2 text-zinc-500" />
        </label>
        <div className="flex-1" />
        {info.full_access && (
          <div title="File tools can read and write anywhere on this computer. Relative paths start in the workspace."
            className="flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
            <HardDrive size={12} /> Full Mac access
          </div>
        )}
        {info.workspace && !info.shared && !info.full_access && (
          <div title="All file actions stay inside this folder"
            className="hidden max-w-xs items-center gap-1.5 truncate rounded-full border border-zinc-200 px-3 py-1 text-xs text-zinc-600 sm:flex dark:border-zinc-800 dark:text-zinc-400">
            <FolderOpen size={12} className="shrink-0" />
            <span className="truncate">{info.workspace.replace(/^\/Users\/[^/]+/, "~")}</span>
          </div>
        )}
        <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 text-xs dark:bg-zinc-900" title="How much the model thinks before answering">
          <Brain size={12} className="mx-1.5 text-zinc-500" />
          {[["default", "Default"], ["off", "Fast"], ["low", "Balanced"], ["high", "Deep"]].map(([v, l]) => (
            <button key={v} disabled={busy} onClick={() => setEffort(v)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${effort === v
                ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"}`}>{l}</button>
          ))}
        </div>
        {tools && commands && (
          <button onClick={() => setAutoRun(!autoRun)} disabled={busy}
            title={autoRun ? "Turbo is on: commands run without asking. Click to ask before each command again." : "Turbo mode: run commands without asking for permission each time."}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${autoRun
              ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
              : "border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"}`}>
            <Zap size={13} fill={autoRun ? "currentColor" : "none"} /> Turbo {autoRun ? "on" : "off"}
          </button>
        )}
        <button onClick={() => setTools(!tools)} disabled={busy} title="Let the model work with files and run commands in the workspace"
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${tools
            ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
            : "border-zinc-200 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"}`}>
          <Wrench size={13} /> Tools {tools ? "on" : "off"}
        </button>
        <button onClick={() => setShowNotes(!showNotes)} title="What the model has written down to remember for this chat"
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${showNotes
            ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
            : "border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"}`}>
          <NotebookPen size={13} /> Notes{notes ? ` · ${notes.trim().split("\n").length}` : ""}
        </button>
        <ExportMenu disabled={busy || !canExport} onExport={onExport} />
        <ImportButton disabled={busy} onImport={onImport} />
        <button onClick={onNew} disabled={busy}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900">
          <Plus size={14} /> New chat
        </button>
      </div>
    </header>
  );
}

const HEAD_BTN = "flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900";

function ExportMenu({ disabled, onExport }) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState("left-0"); // open towards whichever side has room for the menu
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button onClick={() => { setSide(box.current.getBoundingClientRect().left + 264 < window.innerWidth ? "left-0" : "right-0"); setOpen(!open); }}
        disabled={disabled} aria-expanded={open} title="Save this chat as a file" className={HEAD_BTN}>
        <Download size={13} /> Export
      </button>
      {open && !disabled && (
        <div className={`absolute ${side} top-full z-20 mt-1.5 w-64 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900`}>
          {[["json", "Chat file (.json)", "Open it in another Open Model Chat with Import"],
            ["md", "Readable text (.md)", "To read, or to paste into another AI app"]].map(([k, label, hint]) => (
            <button key={k} onClick={() => { setOpen(false); onExport(k); }}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <span className="block text-xs font-medium">{label}</span>
              <span className="block text-[11px] text-zinc-500">{hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ImportButton({ disabled, onImport }) {
  const pick = useRef(null);
  return (
    <>
      <input ref={pick} type="file" accept=".json,application/json" className="hidden" aria-label="Chat file to import"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onImport(f); }} />
      <button onClick={() => pick.current?.click()} disabled={disabled} title="Open a chat saved with Export" className={HEAD_BTN}>
        <Upload size={13} /> Import
      </button>
    </>
  );
}

function Empty({ onPick, workspace, tools, info, commands }) {
  return (
    <div className="flex flex-col items-center pt-[12vh] text-center">
      <div className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/25">
        <Sparkles size={26} />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">What can I help with?</h1>
      <p className="mt-2 max-w-md text-sm text-zinc-500">
        Running on your own computer.{" "}
        {tools && info.full_access ? <>I have <b>full access to this Mac</b>: ask me to read, create or edit files anywhere{commands ? " and run commands" : ""}. New files go in{" "}
          <span className="font-mono text-zinc-700 dark:text-zinc-300">{(workspace || "the workspace").replace(/^\/Users\/[^/]+/, "~")}</span> unless you say otherwise.</>
          : tools ? <>Ask me to create or edit files{commands ? ", or run commands like npm install," : ""} inside{" "}
          <span className="font-mono text-zinc-700 dark:text-zinc-300">{info.shared ? "your shared folder" : (workspace || "the workspace").replace(/^\/Users\/[^/]+/, "~")}</span>.</>
          : "Tools are off."}
        {info.model_ready === false && (
          <span className="mt-3 block rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            Can't reach a model server at <span className="font-mono">{info.backend}</span>. Start Ollama, LM Studio, llama.cpp or another OpenAI-compatible server, or pass <span className="font-mono">--backend</span>.
          </span>)}
      </p>
      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => onPick(s)}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-left text-sm text-zinc-700 transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-indigo-700">
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function Message({ m }) {
  if (m.role === "user")
    return (
      <div className="flex justify-end">
        <div className="flex max-w-[85%] flex-col items-end gap-1.5">
          {m._files?.length > 0 && (
            <div className="flex flex-wrap justify-end gap-1.5">
              {m._files.map((f) => (
                <span key={f.path} title={f.path}
                  className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                  <FileText size={12} className="text-indigo-500" /> {f.name} <span className="text-zinc-400">{fmtSize(f.size)}</span>
                </span>
              ))}
            </div>
          )}
          <div className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-[15px] text-white shadow-sm">
            {m._text ?? m.content}
          </div>
        </div>
      </div>
    );
  if (m.role === "tool") return <ToolCard m={m} />;
  if (m.role === "error")
    return (
      <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {m.content}
      </div>
    );
  const [thinkTag, body] = splitThink(m.content || "");
  const reasoning = m._reasoning || thinkTag;
  if (!body.trim() && !reasoning) return null;
  return (
    <div className="flex flex-col gap-2">
      {reasoning && <Reasoning text={reasoning} />}
      {body.trim() && <Assistant text={body.trim()} />}
    </div>
  );
}

function LiveTurn({ live, elapsed, onDecide }) {
  if (live.approval) return <ApprovalCard ev={live.approval} onDecide={onDecide} />;
  const [thinkTag, body] = splitThink(live.content || "");
  const reasoning = live.reasoning || thinkTag;
  const writing = body.trim().length > 0;
  return (
    <div className="flex flex-col gap-2">
      {reasoning && <Reasoning text={reasoning} open={!writing} live={!writing} />}
      {writing ? <Assistant text={body} streaming /> : (
        <div className="flex items-center gap-2.5 pl-11 text-sm text-zinc-500">
          <span className="flex gap-1">
            {[0, 150, 300].map((d) => (
              <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-500" style={{ animationDelay: `${d}ms` }} />
            ))}
          </span>
          {live.status || (reasoning ? "Thinking" : "Reading your message")} · {elapsed}s
        </div>
      )}
    </div>
  );
}

function ApprovalCard({ ev, onDecide }) {
  const a = ev.args || {};
  return (
    <div className="pl-11">
      <div className="overflow-hidden rounded-xl border border-amber-300 bg-amber-50/60 text-sm shadow-sm dark:border-amber-800/70 dark:bg-amber-950/30">
        <div className="flex items-center gap-2 px-3 pt-3 font-medium text-amber-900 dark:text-amber-200">
          <Terminal size={15} /> Run this command{a.background ? " in the background" : ""}?
          <span className="ml-auto font-mono text-xs font-normal text-amber-700/80 dark:text-amber-400/80">in {a.cwd || "."}</span>
        </div>
        <pre className="mx-3 my-2.5 overflow-x-auto whitespace-pre-wrap rounded-lg bg-zinc-900 px-3 py-2 font-mono text-[13px] text-zinc-100">$ {a.command}</pre>
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-200/70 px-3 py-2.5 dark:border-amber-900/50">
          <button onClick={() => onDecide(true)} autoFocus
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">Allow</button>
          <button onClick={() => onDecide(true, true)}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800">Turn on Turbo</button>
          <button onClick={() => onDecide(false)}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800">Deny</button>
          <span className="ml-auto text-[11px] text-amber-800/70 dark:text-amber-400/70">Runs on your Mac with your permissions</span>
        </div>
      </div>
    </div>
  );
}

function Avatar() {
  return (
    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white">
      <Sparkles size={15} />
    </div>
  );
}

function Assistant({ text, streaming }) {
  return (
    <div className="flex gap-3">
      <Avatar />
      <div className={`prose-chat min-w-0 flex-1 pt-1 text-[15px] ${streaming ? "cursor-blink" : ""}`}>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
        {!streaming && <CopyButton text={text} />}
      </div>
    </div>
  );
}

function CopyButton({ text }) {
  const [state, setState] = useState("");
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => setState(""), 2000);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); } catch { setState("failed"); }
  };
  return (
    <button type="button" onClick={copy} title="Copy this answer"
      className="-ml-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-300">
      {state === "done" ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
      <span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Couldn't copy" : "Copy"}</span>
    </button>
  );
}

function Reasoning({ text, open: initial = false, live }) {
  const [open, setOpen] = useState(initial);
  useEffect(() => setOpen(initial), [initial]);
  return (
    <div className="pl-11">
      <button onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300">
        <ChevronRight size={13} className={`transition ${open ? "rotate-90" : ""}`} />
        <Brain size={13} /> {live ? "Thinking…" : "Reasoning"}
      </button>
      {open && (
        <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap border-l-2 border-zinc-200 pl-3 text-[13px] leading-relaxed text-zinc-500 dark:border-zinc-800">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolCard({ m }) {
  const [open, setOpen] = useState(false);
  const meta = TOOL_META[m._name] || { icon: FileText, label: m._name || "Tool" };
  const Icon = meta.icon;
  const ok = m._ok ?? !String(m.content).startsWith("Error");
  const a = m._args || {};
  const target = a.command || a.path || a.id || (a.source && `${a.source} → ${a.destination}`) || "";
  const detail = m._name === "write_file" || m._name === "append_file" ? a.content : m._name === "update_notes" ? a.notes : m._name === "edit_file" ? `- ${a.old_text}\n+ ${a.new_text}` : m.content;
  return (
    <div className="pl-11">
      <div className={`overflow-hidden rounded-xl border bg-white text-sm dark:bg-zinc-900 ${ok
        ? "border-zinc-200 dark:border-zinc-800" : "border-rose-200 dark:border-rose-900/60"}`}>
        <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
          <span className={`grid h-6 w-6 place-items-center rounded-md ${ok
            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400"
            : "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400"}`}><Icon size={14} /></span>
          <span className="shrink-0 font-medium">{ok ? meta.label : (meta.fail || "Failed")}</span>
          <span className="truncate font-mono text-xs text-zinc-500">{target}</span>
          <span className="flex-1" />
          {ok ? <Check size={14} className="text-emerald-500" /> : <X size={14} className="text-rose-500" />}
          <ChevronRight size={14} className={`text-zinc-400 transition ${open ? "rotate-90" : ""}`} />
        </button>
        {open && (
          <pre className="max-h-72 overflow-auto border-t border-zinc-100 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {ok ? detail : m.content}
          </pre>
        )}
      </div>
    </div>
  );
}

function Composer({ taRef, input, setInput, busy, onSend, onStop, model, tools, autoRun, commands, files, onAddFiles, onRemoveFile, uploading, full, pending = [] }) {
  const pickRef = useRef(null);
  const canSend = (input.trim() || files.some((f) => f.status === "done")) && !uploading;
  useEffect(() => {
    const t = taRef.current; if (!t) return;
    t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 220) + "px";
  }, [input]);
  return (
    <div className="border-t border-zinc-200/70 bg-gradient-to-t from-zinc-50 via-zinc-50 to-transparent px-4 pb-5 pt-3 dark:border-zinc-800/70 dark:from-zinc-950 dark:via-zinc-950">
      <div className="mx-auto max-w-3xl">
        {pending.length > 0 && (
          <div className="mb-2 space-y-1">
            {pending.map((p) => (
              <div key={p.id} className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-300">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="min-w-0 flex-1 truncate">{p.text || "(attachments)"}</span>
                <span className="shrink-0 text-indigo-500/80">sent · it'll read this right away</span>
              </div>
            ))}
          </div>
        )}
        <div className="rounded-2xl border border-zinc-200 bg-white p-2 shadow-sm transition focus-within:border-indigo-400 focus-within:shadow-md focus-within:shadow-indigo-500/10 dark:border-zinc-800 dark:bg-zinc-900">
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-1 pb-2">
            {files.map((f) => (
              <span key={f.id} title={f.error || f.path || f.name}
                className={`relative flex items-center gap-1.5 overflow-hidden rounded-lg border px-2.5 py-1 text-xs ${f.status === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  : "border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"}`}>
                {f.status === "uploading" && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-indigo-500 transition-all" style={{ width: `${f.pct || 0}%` }} />}
                {f.status === "uploading" ? <Loader2 size={12} className="animate-spin" /> : f.status === "error" ? <AlertTriangle size={12} /> : <FileText size={12} className="text-indigo-500" />}
                <span className="max-w-[180px] truncate">{f.name}</span>
                <span className="text-zinc-400">{f.status === "error" ? f.error : f.status === "uploading" ? `${f.pct || 0}% of ${fmtSize(f.size)}` : fmtSize(f.size)}</span>
                <button onClick={() => onRemoveFile(f.id)} title="Remove" className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700"><X size={11} /></button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={pickRef} type="file" multiple hidden onChange={(e) => { onAddFiles(e.target.files); e.target.value = ""; }} />
          <button onClick={() => pickRef.current?.click()} title="Attach files (or drop them anywhere)"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-40 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
            <Paperclip size={17} />
          </button>
          <textarea ref={taRef} rows={1} value={input} autoFocus
            onPaste={(e) => { if (e.clipboardData?.files?.length) { e.preventDefault(); onAddFiles(e.clipboardData.files); } }}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); } }}
            placeholder={busy ? "Message while it works… it reads it right away" : model ? `Message ${model}…` : "Message…"}
            className="max-h-56 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-zinc-400" />
          {busy && canSend && (
            <button onClick={onSend} title="Send now: the model reads it right away"
              className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-500">
              <ArrowUp size={17} />
            </button>
          )}
          {busy ? (
            <button onClick={onStop} title="Stop"
              className="grid h-9 w-9 place-items-center rounded-xl bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900">
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button onClick={onSend} disabled={!canSend} title={uploading ? "Uploading…" : "Send"}
              className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-500 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800">
              <ArrowUp size={17} />
            </button>
          )}
        </div>
        </div>
        <p className="mt-2 text-center text-[11px] text-zinc-400">
          {tools && full ? (autoRun ? "Full Mac access · Turbo on · runs commands without asking" : "Full Mac access · files anywhere · asks before running commands") : tools && !commands ? "Edits files in your shared folder · can't run commands" : tools ? (autoRun ? "Turbo on · runs commands without asking · edits files in the workspace" : "Runs locally · edits files in the workspace · asks before running commands") : "Runs locally · tools off"}
        </p>
      </div>
    </div>
  );
}
