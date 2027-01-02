import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { copyForModel, isPicture } from "./pictures.js";
import { lookForNews } from "./news.js";
import { AlertTriangle, ArrowDown, Box, Check, ChevronDown, Cpu, Loader2, Download, FileText, FolderOpen, FolderSearch, Globe, HardDrive, Lightbulb, MoreHorizontal, NotebookPen, PanelLeft, Pencil, SquarePen, Trash2, Upload } from "lucide-react";
import { S, addChat, again, boot, branch, chatOf, decide, edit, newChat, newId, openChat, removeChat, rename, send, session, setPrefs, showVersion, steer, stop, switchModel, toast, undo, useStore } from "./store.js";
import * as db from "./db.js";
import { grouped } from "./history.js";
import { download, fileName, fromFile, toBackup, toFile, toMarkdown } from "./transfer.js";
import { Changes, LiveTurn, Message, StepGroup, fmtSize } from "./messages.jsx";
import { Composer } from "./composer.jsx";
import { SearchBox, Sidebar } from "./sidebar.jsx";
import { SettingsBox } from "./settings.jsx";
import { ModelsBox } from "./models.jsx";
import { GitHubBox } from "./github.jsx";
import { ServerPicker } from "./servers.jsx";
import { Starter } from "./starter.jsx";
import { Panel } from "./panel.jsx";
import { Orb } from "./orb.jsx";
import { VoiceMode } from "./voicemode.jsx";
import { closeVoice, dictate, openVoice, stopDictating, useVoice } from "./voice.js";
import { Menu, MenuItem, Toasts, keyName, modKey } from "./ui.jsx";

const SUGGESTIONS = [
  [Globe, "Build a web page", "Create a folder called website with an index.html for a small coffee shop"],
  [Box, "Make a Blender script", "Write a Blender Python script that builds a simple spaceship, and save it as spaceship.py"],
  [FolderSearch, "Look through my files", "What files are in the workspace?"],
  [Lightbulb, "Explain something", "Explain how mixture-of-experts models work, briefly"],
];
const INLINE_MAX = 100 * 1024; // with tools off, small text files are pasted into the message
const xhrs = {};

// Streams the file as the raw request body, reporting progress (0-100).
const upload = (file, id, onProgress) => new Promise((ok, fail) => {
  const x = (xhrs[id] = new XMLHttpRequest()), end = (f, v) => { delete xhrs[id]; f(v); };
  x.open("POST", "/api/upload?name=" + encodeURIComponent(file.name));
  x.setRequestHeader("Content-Type", "application/octet-stream");
  x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.floor((e.loaded / e.total) * 100)); };
  x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status >= 200 && x.status < 300 ? end(ok, j) : end(fail, new Error(j.error || `failed (${x.status})`)); };
  x.onerror = () => end(fail, new Error("connection lost"));
  x.onabort = () => end(fail, new Error("cancelled"));
  x.send(file);
});

export default function App() {
  useStore();
  useEffect(() => { boot(); }, []);
  useEffect(() => { lookForNews(); const t = setInterval(lookForNews, 3600e3); return () => clearInterval(t); }, [S.info.app]);
  if (!S.ready) return null;
  return <Main s={session()} />;
}

function Main({ s }) {
  const { prefs, info, chats } = S;
  const chat = chatOf(s.id), voice = useVoice();
  const [, redraw] = useState(0);
  const setDraft = (v) => { s.draft = v; redraw((n) => n + 1); };
  const setFiles = (f) => { s.files = f(s.files); redraw((n) => n + 1); };
  const [view, setView] = useState(null), [box, setBox] = useState(""), [drag, setDrag] = useState(false), [editAt, setEditAt] = useState(-1);
  const [phoneList, setPhoneList] = useState(false);
  const taRef = useRef(null), scroller = useRef(null), stick = useRef(true), [far, setFar] = useState(false);
  const small = () => window.matchMedia("(max-width: 767px)").matches;
  const toggleList = () => (small() ? setPhoneList((v) => !v) : setPrefs({ sidebar: !prefs.sidebar }));

  // theme
  useEffect(() => {
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const set = () => document.documentElement.classList.toggle("dark", prefs.theme === "dark" || (prefs.theme === "system" && dark.matches));
    set(); dark.addEventListener("change", set);
    return () => dark.removeEventListener("change", set);
  }, [prefs.theme]);
  useEffect(() => { const d = document.documentElement; d.dataset.look = prefs.look; d.toggleAttribute("data-still", !prefs.motion); }, [prefs.look, prefs.motion]);
  const asking = !!s.live?.approval;
  useEffect(() => { document.title = (asking ? "Needs you: " : s.busy ? "… " : "") + (chat?.title || "Open Model Chat"); }, [chat?.title, s.busy, asking]);

  // keep the newest text in view, unless you've scrolled up to read
  const toEnd = () => { const e = scroller.current; if (e) e.scrollTop = e.scrollHeight; };
  useLayoutEffect(() => { stick.current = true; setFar(false); setEditAt(-1); toEnd(); taRef.current?.focus({ preventScroll: true }); }, [s.id]);
  useLayoutEffect(() => { if (stick.current) toEnd(); }, [s.msgs, s.live, s.pending]);
  const onScroll = () => { const e = scroller.current, gap = e.scrollHeight - e.scrollTop - e.clientHeight; stick.current = gap < 60; setFar(gap > 300); };

  const sendNow = (text = s.draft) => {
    text = text.trim();
    const done = s.files.filter((f) => f.status === "done");
    if ((!text && !done.length) || s.files.some((f) => f.status === "uploading")) return;
    const list = done.map((f) => ({ name: f.name, path: f.path, size: f.size })), seen = done.filter((f) => f.see).map((f) => f.see);
    const ask = text || `Please look at the attached ${seen.length === done.length ? "picture" : "file"}${done.length > 1 ? "s" : ""}.`, pictures = seen.length ? { pictures: seen } : {};
    let content = text;
    if (done.length) {
      content = `${ask}\n\n[Attached files, saved in the workspace: ${done.map((f) => `${f.path} (${fmtSize(f.size)}${f.text ? "" : ", binary"})`).join(", ")}]`;
      if (!prefs.tools) for (const f of done) if (f.inline != null) content += `\n\n--- ${f.name} ---\n\`\`\`\n${f.inline}\n\`\`\``;
    }
    s.draft = ""; s.files = []; stick.current = true; stopDictating();
    if (s.busy) steer(s, { id: newId(), content, text: ask, files: list, ...pictures });
    else send(s, { role: "user", content, ...pictures, ...(list.length ? { _files: list, _text: ask } : {}) });
    redraw((n) => n + 1);
  };
  const startDictating = async () => {
    const error = await dictate((t) => { s.draft += (s.draft && !/\s$/.test(s.draft) ? " " : "") + t; redraw((n) => n + 1); });
    if (error) toast(error); else if (error === "") taRef.current?.focus();
  };
  useEffect(() => () => stopDictating(), [s.id]);
  async function addFiles(list) {
    const max = info.max_upload || 50 * 1073741824;
    for (const file of Array.from(list || [])) {
      const id = newId(), set = (p) => setFiles((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : f)));
      const big = file.size > max;
      setFiles((fs) => [...fs, { id, name: file.name, size: file.size, pct: 0, ...(big ? { status: "error", error: `over ${fmtSize(max)}` } : { status: "uploading" }) }]);
      if (big) continue;
      try {
        const inline = file.size <= INLINE_MAX ? await file.text().catch(() => null) : null;
        const j = await upload(file, id, (pct) => set({ pct }));
        const see = isPicture(file.name) ? await copyForModel(file) : null;
        set({ status: "done", path: j.path, see, text: j.text, inline: j.text ? inline : null });
      } catch (e) { set({ status: "error", error: String(e.message || e) }); }
    }
  }

  // moving chats in and out
  const exportChat = (kind) => kind === "md" ? download(fileName(s.msgs, "md"), toMarkdown({ msgs: s.msgs, notes: s.notes }), "text/markdown")
    : download(fileName(s.msgs, "json"), toFile({ msgs: s.msgs, notes: s.notes, model: prefs.model }), "application/json");
  async function exportAll() {
    const texts = new Map((await db.allMessages()).map((c) => [c.id, c.msgs]));
    const list = await Promise.all(S.chats.map(async (c) => ({ title: c.title, named: c.named, pinned: c.pinned, created: c.created, updated: c.updated, msgs: texts.get(c.id) || [],
      notes: await fetch("/api/notes?chat=" + c.id).then((r) => r.json()).then((j) => j.notes).catch(() => "") })));
    download(`open-model-chat-${new Date().toLocaleDateString("sv")}.json`, toBackup(list), "application/json");
  }
  async function importFiles(files) {
    let n = 0, last = null, lostNotes = false;
    for (const f of files) {
      try {
        if (f.size > 500 * 1048576) throw new Error("That file is too big to be a chat.");
        for (const c of fromFile(await f.text())) { last = await addChat(c); lostNotes ||= !last.ok; n++; }
      } catch (e) { toast(files.length > 1 ? `${f.name}: ${e.message}` : String(e.message || e)); }
    }
    if (last) { await openChat(last.id); setPhoneList(false); toast((n === 1 ? "Chat imported." : `${n} chats imported.`) + (lostNotes ? " The model's notes couldn't be saved here." : "")); }
  }

  // keyboard
  const keys = useRef(null);
  keys.current = (e) => {
    if (voice.open) { if (e.key === "Escape" && !box) closeVoice(); return; }
    if (modKey(e) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "k" && !e.shiftKey) { e.preventDefault(); setBox(box === "search" ? "" : "search"); }
      else if (k === "o" && e.shiftKey) { e.preventDefault(); setBox(""); newChat(); taRef.current?.focus(); }
      else if (k === "b" && !e.shiftKey) { e.preventDefault(); toggleList(); }
    } else if (e.key === "Escape" && !box && !e.defaultPrevented) { if (phoneList) setPhoneList(false); else if (s.busy) stop(s); }
  };
  useEffect(() => { const f = (e) => keys.current(e); document.addEventListener("keydown", f); return () => document.removeEventListener("keydown", f); }, []);

  const ws = useRef(""); ws.current = info.workspace || "";
  const openFile = useCallback((p) => {
    const rel = p.startsWith(ws.current + "/") ? p.slice(ws.current.length + 1) : p.replace(/^\.\//, "");
    setView({ tab: "files", path: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : ".", file: rel });
  }, []);
  const preview = useCallback((p) => setView({ tab: "preview", ...p }), []);
  const on = useMemo(() => ({
    again: (i) => again(session(), i), edit: (i, t) => { setEditAt(-1); edit(session(), i, t); }, version: (i, k) => showVersion(session(), i, k), open: openFile, preview,
    undo: (ids, redo) => undo(session(), ids, redo), branch: (i) => branch(session(), i), stopEdit: () => setEditAt(-1),
  }), []);
  const items = useMemo(() => grouped(s.msgs, s.busy), [s.msgs, s.busy]);
  const used = useMemo(() => { const u = [...s.msgs].reverse().find((m) => m._usage?.prompt_tokens)?._usage; return u ? u.prompt_tokens + (u.completion_tokens || 0) : 0; }, [s.msgs]);
  const stamp = useMemo(() => s.msgs.reduce((n, m) => n + (m.role === "tool" ? 1 : 0) + (m._change?.undone ? 10000 : 0), 0), [s.msgs]);
  const choice = info.choices?.find((c) => c.id === info.choice);
  const lastText = s.msgs.length - 1, empty = !s.msgs.length && !s.busy;
  const icon = "rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

  return (
    <div className="relative flex h-full text-zinc-900 dark:text-zinc-100"
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }}
      onDrop={(e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); } }}>
      <div className={`sky ${empty ? "sky-on" : ""}`}><div className="aurora" /><div className="stars" /><div className="horizon" /></div>
      {drag && (
        <div className="pointer-events-none absolute inset-0 z-50 grid place-items-center bg-accent-500/10 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-accent-400 bg-white/90 px-10 py-8 text-accent-700 shadow-xl dark:bg-zinc-900/90 dark:text-accent-300"><Upload size={28} /><div className="text-sm font-semibold">Drop files to attach</div></div>
        </div>
      )}
      {phoneList && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setPhoneList(false)} />}
      <div className={`${phoneList ? "fixed inset-y-0 left-0 z-40 block" : "hidden"} ${prefs.sidebar ? "md:relative md:z-20 md:block" : "md:hidden"}`}>
        <Sidebar chats={chats} active={s.id} info={info} onClose={toggleList} onSearch={() => { setPhoneList(false); setBox("search"); }} onSettings={() => { setPhoneList(false); setBox("settings"); }} onModels={() => { setPhoneList(false); setBox("models"); }} onGitHub={() => { setPhoneList(false); setBox("github"); }}
          onImport={importFiles} after={() => { setPhoneList(false); taRef.current?.focus(); }} />
      </div>

      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-1.5 px-3 py-2">
          <button onClick={toggleList} aria-label="Show or hide the chat list" title={`Chat list (${keyName("B")})`} className={`${icon} ${prefs.sidebar ? "md:hidden" : ""}`}><PanelLeft size={18} /></button>
          <button onClick={() => newChat()} aria-label="New chat" title={`New chat (${keyName("O", true)})`} className={`${icon} ${prefs.sidebar ? "md:hidden" : ""}`}><SquarePen size={17} /></button>
          {info.choices?.length || (info.engine && !info.models?.length) ? <Menu label={`Model: ${info.starting || choice?.name || "none"}`} title="Choose a model" width="w-80" disabled={!!info.starting}
            className="flex max-w-[45vw] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold hover:bg-zinc-200/60 disabled:opacity-70 sm:max-w-xs dark:hover:bg-zinc-800"
            button={info.starting ? <><Loader2 size={14} className="shrink-0 animate-spin text-zinc-500" /><span className="truncate">Starting {info.starting}…</span></> : <><span className="truncate">{choice?.name || (info.engine && info.models?.length ? prefs.model : info.choices?.length ? "Choose a model" : "No model yet")}</span><ChevronDown size={14} className="shrink-0 text-zinc-500" /></>}>
            {(close) => <>
              {info.choices?.map((c) => <MenuItem key={c.id} title={c.name} hint={c.hint} on={c.id === info.choice} icon={c.id === info.choice ? Check : Cpu} onClick={() => { close(); if (c.id !== info.choice || !info.model_ready) switchModel(c); }} />)}
              {info.engine && !info.choice && info.models?.map((m) => <MenuItem key={"at-" + m} title={m} hint="From the connected server" on={m === prefs.model} icon={m === prefs.model ? Check : Cpu} onClick={() => { setPrefs({ model: m }); close(); }} />)}
              {info.engine && <MenuItem title="Get more models" icon={Download} onClick={() => { close(); setBox("models"); }} />}
              {info.choices?.length > 0 && <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-zinc-500">One model runs at a time. Switching closes the other one and takes up to a minute.</p>}
            </>}
          </Menu> : <Menu label={`Model: ${prefs.model || "none"}`} title={`Models from ${info.backend || "the model server"}`} width="w-72" disabled={!info.models?.length}
            className="flex max-w-[45vw] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold hover:bg-zinc-200/60 disabled:opacity-60 sm:max-w-xs dark:hover:bg-zinc-800"
            button={<><span className="truncate">{info.models?.length ? prefs.model : "No model"}</span><ChevronDown size={14} className="shrink-0 text-zinc-500" /></>}>
            {(close) => info.models.map((m) => <MenuItem key={m} title={m} on={m === prefs.model} icon={m === prefs.model ? Check : Cpu} onClick={() => { setPrefs({ model: m }); close(); }} />)}
          </Menu>}
          <div className="min-w-0 flex-1 truncate text-center text-sm text-zinc-500">{chat?.title}</div>
          {info.full_access && <div title="File tools can read and write anywhere on this computer." className="hidden items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 sm:flex dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"><HardDrive size={12} /> Full access</div>}
          <button onClick={() => setView(view?.tab === "files" ? null : { tab: "files", path: "." })} aria-label="Files" title="Files in the workspace" className={icon}><FolderOpen size={18} /></button>
          <button onClick={() => setView(view?.tab === "notes" ? null : { tab: "notes" })} aria-label="Notes" title="The model's notes for this chat" className={`relative ${icon}`}><NotebookPen size={17} />{s.notes && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />}</button>
          <Menu label="Chat options" align="right" className={icon} button={<MoreHorizontal size={18} />}>
            {(close) => <>
              <MenuItem icon={Pencil} title="Rename" disabled={!chat} onClick={() => { close(); const t = window.prompt("Name this chat", chat.title); if (t) rename(s.id, t); }} />
              <MenuItem icon={Download} title="Export chat file (.json)" hint="Open it in another Open Model Chat with Import" disabled={!chat || s.busy} onClick={() => { close(); exportChat("json"); }} />
              <MenuItem icon={FileText} title="Export readable text (.md)" hint="To read, or to paste into another AI app" disabled={!chat} onClick={() => { close(); exportChat("md"); }} />
              <MenuItem icon={Trash2} title="Delete chat" danger disabled={!chat} onClick={() => { close(); removeChat(s.id); }} />
            </>}
          </Menu>
        </header>
        {info.model_ready && (info.api || 1) < 2 && <Banner>The app was updated. Restart it to finish: until then, refreshing the page cuts off a running reply.</Banner>}
        {info.logged && <Banner>{info.shared ? "Your chats here are saved on the owner's computer, and the owner can read them." : "A copy of these chats is being saved in this computer's chat log."}</Banner>}
        {info.model_ready == null && <Banner>Can't reach the app. Your chats are safe; start it again to continue.</Banner>}
        {info.model_ready === false && !empty && !info.starting && <Banner>{info.engine && !info.choice ? "No model is running. Choose one in the menu at the top." : <>Can't reach the model server{info.backend ? ` at ${info.backend}` : ""}. Start it to continue.</>}</Banner>}

        <main ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 pb-6 pt-4">
            {empty ? <Empty onPick={sendNow} info={info} tools={prefs.tools} onModels={() => setBox("models")} /> : (
              <div className="flex flex-col gap-5">
                {items.map((x) => x.changes ? <Changes key={x.key} items={x.changes} busy={s.busy || !!s.undoing} on={on} /> : x.group
                  ? <StepGroup key={x.key} items={x.group} running={s.busy && x === items[items.length - 1]} on={on} />
                  : <Message key={x.i} m={x.m} i={x.i} busy={s.busy} last={x.i === lastText && !s.busy} startEdit={x.i === editAt} on={on} />)}
                {s.live && <LiveTurn live={s.live} since={s.since} onDecide={(a, b) => decide(s, a, b)} onPreview={preview} />}
              </div>
            )}
          </div>
        </main>
        <div className="relative">
          {far && <button onClick={() => { stick.current = true; toEnd(); }} aria-label="Jump to the newest message" className="absolute -top-10 left-1/2 z-10 grid h-8 w-8 -translate-x-1/2 place-items-center rounded-full border border-zinc-200 bg-white shadow-md hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800"><ArrowDown size={16} /></button>}
          <Composer s={s} draft={s.draft} setDraft={setDraft} prefs={prefs} info={info} used={used} taRef={taRef} onSend={() => sendNow()} onStop={() => { stop(s); taRef.current?.focus(); }}
            onAddFiles={addFiles} onDictate={startDictating} onVoice={openVoice} onRemoveFile={(id) => { xhrs[id]?.abort(); setFiles((fs) => fs.filter((f) => f.id !== id)); }}
            onEditLast={() => { for (let i = s.msgs.length - 1; i >= 0; i--) if (s.msgs[i].role === "user") return setEditAt(i); }} />
        </div>
      </div>
      {view && <Panel view={view} setView={setView} notes={s.notes} stamp={stamp} />}
      {voice.open && <VoiceMode s={s} onSettings={() => setBox("settings")} />}
      {box === "search" && <SearchBox onClose={() => { setBox(""); taRef.current?.focus(); }} />}
      {box === "models" && <ModelsBox onClose={() => setBox("")} />}
      {box === "github" && <GitHubBox onClose={() => setBox("")} onChat={(folder, repo) => {
        newChat(); setBox("");
        const c = session(); c.draft = `In the folder ${folder} (my GitHub repository ${repo}), `;
        redraw((n) => n + 1); setTimeout(() => { const t = taRef.current; t?.focus(); t?.setSelectionRange(c.draft.length, c.draft.length); }, 50);
      }} />}
      {box === "settings" && <SettingsBox prefs={prefs} info={info} onClose={() => setBox("")} onExportAll={exportAll} />}
      {!["models", "settings", "github"].includes(box) && <Toasts list={S.toasts} />}
    </div>
  );
}

const hello = (h = new Date().getHours()) => (h < 5 ? "Up late?" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
const Banner = ({ children }) => <div role="status" className="mx-auto mb-1 flex w-[calc(100%-2rem)] max-w-3xl items-center gap-2 rounded-xl bg-amber-50 px-3.5 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><AlertTriangle size={14} className="shrink-0" /> <span>{children}</span></div>;

function Empty({ onPick, info, tools, onModels }) {
  const place = info.shared ? "your shared folder" : (info.workspace || "the workspace").replace(/^(\/Users|\/home|[A-Za-z]:\/Users)\/[^/]+/, "~");
  return (
    <div className="flex flex-col items-center pt-[8vh] text-center">
      <Orb size={104} className="orb-calm mb-7" />
      <h1 className="font-display text-[2rem] font-semibold leading-tight">{hello()}</h1>
      <p className="mt-2 max-w-md text-sm text-zinc-500">
        {!tools ? "I can talk, but not touch files, because Tools are off." : info.full_access ? <>I can work with files anywhere on this computer. New files go in <span className="font-mono">{place}</span>.</>
          : <>I can make and edit files{info.commands !== false ? " and run commands" : ""} in <span className="break-all font-mono text-[13px] text-zinc-700 dark:text-zinc-300">{place}</span>.</>}
      </p>
      {info.servers && !info.starting && (info.model_ready === false || (info.model_ready && !info.models?.length)) && (
        <section aria-label="Connect a model" className="mt-5 w-full max-w-lg rounded-2xl border border-zinc-200 bg-white/80 p-5 text-left dark:border-zinc-800 dark:bg-zinc-900/80">
          <h2 className="mb-1 font-display text-base font-semibold">{info.engine ? (info.choices?.length ? "Choose a model to start" : "Get a model to start") : "Connect a model to start"}</h2>
          <p className="mb-3 text-xs text-zinc-500">{info.engine ? "It runs on this computer, free and private. You only download it once." : "The model runs in a separate free program on your computer. Once one is open, it shows up here by itself."}</p>
          {info.engine ? <Starter onModels={onModels} /> : <ServerPicker start />}
        </section>)}
      {!info.servers && info.model_ready === false && !info.starting && <p className="mt-4 max-w-md rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Can't reach a model server{info.backend ? <> at <span className="font-mono">{info.backend}</span></> : ""}. Start Ollama, LM Studio, llama.cpp or another compatible server.</p>}
      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map(([Icon, t, q]) => (
          <button key={t} onClick={() => onPick(q)} className="group flex items-start gap-3 rounded-2xl border border-zinc-200 bg-white/80 px-4 py-3.5 backdrop-blur-sm text-left transition hover:-translate-y-0.5 hover:border-accent-400 hover:shadow-lg hover:shadow-accent-500/10 dark:border-zinc-800 dark:bg-zinc-900/75 dark:hover:border-accent-500">
            <Icon size={18} className="mt-0.5 shrink-0 text-accent-600 transition group-hover:scale-110 dark:text-accent-400" />
            <span><span className="block text-sm font-medium">{t}</span><span className="mt-0.5 line-clamp-2 block text-xs text-zinc-500 dark:text-zinc-400">{q}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}
