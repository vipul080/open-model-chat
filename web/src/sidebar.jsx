import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Github, Loader2, MoreHorizontal, PanelLeftClose, Pencil, Pin, PinOff, Plus, Search, Settings, Trash2, Upload, X } from "lucide-react";
import { S, newChat, openChat, patchChat, removeChat, rename, setPrefs } from "./store.js";
import * as db from "./db.js";
import { findIn, shown, splitThink } from "./history.js";
import { Orb } from "./orb.jsx";
import { active as loading, refresh, useHub } from "./hub.js";
import { keyName } from "./ui.jsx";
import { DOWNLOADS, news } from "./news.js";

const DAY = 86400000;
function groupOf(t) {
  const today = new Date().setHours(0, 0, 0, 0);
  if (t >= today) return "Today";
  if (t >= today - DAY) return "Yesterday";
  if (t >= today - 7 * DAY) return "Last 7 days";
  if (t >= today - 30 * DAY) return "Last 30 days";
  return new Date(t).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export function Sidebar({ chats, active, info, onClose, onSearch, onSettings, onModels, onGitHub, onImport, after }) {
  const hub = useHub(), jobs = hub.jobs.filter(loading), size = jobs.reduce((n, j) => n + j.size, 0), got = jobs.reduce((n, j) => n + j.got, 0);
  useEffect(() => { if (info.hub) refresh(); }, [info.hub]);
  const groups = useMemo(() => {
    const g = new Map();
    for (const c of chats) { const k = c.pinned ? "Pinned" : groupOf(c.updated); g.has(k) ? g.get(k).push(c) : g.set(k, [c]); }
    return [...g].sort((a, b) => (b[0] === "Pinned") - (a[0] === "Pinned"));
  }, [chats]);
  const pick = useRef(null);
  const row = "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800/70";
  return (
    <nav aria-label="Chats" className="flex h-full w-72 shrink-0 flex-col border-r border-zinc-200 bg-zinc-100 dark:border-zinc-800/80 dark:bg-zinc-900 md:bg-zinc-100/70 md:dark:bg-zinc-900/60">
      <div className="flex items-center gap-2.5 px-3 pb-2 pt-3">
        <Orb size={28} live={chats.some((c) => S.sessions.get(c.id)?.busy)} />
        <div className="flex-1 font-display text-base font-semibold">Open Model Chat</div>
        <button onClick={onClose} aria-label="Hide the chat list" title={`Hide the chat list (${keyName("B")})`} className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"><PanelLeftClose size={17} /></button>
      </div>
      <div className="px-2">
        <button onClick={() => { newChat(); after(); }} className={row}><Plus size={16} /> New chat</button>
        <button onClick={onSearch} className={row}><Search size={16} /> Search <kbd className="ml-auto text-[11px] text-zinc-400">{keyName("K")}</kbd></button>
      </div>
      <div className="mt-2 flex-1 overflow-y-auto px-2 pb-3">
        {!chats.length && <p className="px-2.5 py-3 text-xs text-zinc-500">Your chats will be listed here. They stay in this browser.</p>}
        {groups.map(([name, list]) => (
          <section key={name} className="mt-3 first:mt-1">
            <h2 className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500">{name}</h2>
            {list.map((c) => <Row key={c.id} c={c} on={c.id === active} running={!!S.sessions.get(c.id)?.busy || !!c.run} asking={!!S.sessions.get(c.id)?.live?.approval} after={after} />)}
          </section>
        ))}
      </div>
      <div className="border-t border-zinc-200 p-2 dark:border-zinc-800">
        <input ref={pick} type="file" multiple accept=".json,application/json" className="hidden" aria-label="Chat files to import"
          onChange={(e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) onImport(f); }} />
        {news() && <div className="mb-1 flex items-center gap-1 rounded-lg bg-accent-500/10 pl-2.5 text-xs text-accent-800 dark:text-accent-200"><a href={DOWNLOADS} target="_blank" rel="noreferrer" className="flex-1 py-2 font-medium hover:underline">Version {news()} is out. Get it</a><button onClick={() => setPrefs({ skipped: news() })} aria-label="Hide this" title="Hide until the next version" className="rounded-lg p-2 hover:bg-accent-500/15"><X size={13} /></button></div>}
        <button onClick={() => pick.current?.click()} title="Open chats saved with Export" className={row}><Upload size={15} /> Import chats</button>
        {info.hub && <button onClick={onModels} title="Find models and download them" className={row}><Download size={15} /> Get models {size > 0 && <span className="ml-auto text-xs text-accent-600 dark:text-accent-400">{Math.floor((100 * got) / size)}%</span>}</button>}
        {info.github && <button onClick={onGitHub} title="Open your GitHub projects here, and save work back" className={row}><Github size={15} /> GitHub</button>}
        <button onClick={onSettings} className={row}><Settings size={15} /> Settings</button>
        <div className="flex items-center gap-1.5 px-2.5 pt-1.5 text-xs text-zinc-500" title={info.engine && !info.choice && !info.model_ready ? "" : info.error || info.backend}>
          <span className={`h-1.5 w-1.5 rounded-full ${info.model_ready ? "bg-emerald-500" : info.model_ready === false ? "bg-amber-500" : "bg-rose-500"}`} />
          {info.starting ? `Starting ${info.starting}…` : info.model_ready ? "Model ready" : info.model_ready === false ? (info.engine && !info.choice ? "No model running" : "Model server not reachable") : "App offline"}
        </div>
      </div>
    </nav>
  );
}

function Row({ c, on, running, asking, after }) {
  const [menu, setMenu] = useState(false), [name, setName] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e) => { if (!box.current?.contains(e.target)) setMenu(false); };
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(false); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [menu]);
  if (name !== null) {
    const done = () => { rename(c.id, name); setName(null); };
    return <input autoFocus value={name} aria-label="Chat name" maxLength={120} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onBlur={done}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.nativeEvent.isComposing) done(); if (e.key === "Escape") setName(null); }}
      className="w-full rounded-lg border border-accent-400 bg-white px-2.5 py-1.5 text-sm outline-none dark:bg-zinc-950" />;
  }
  const item = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800";
  return (
    <div ref={box} className={`group relative flex items-center rounded-lg ${on ? "bg-white shadow-sm before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-accent-500 dark:bg-zinc-800/80" : "hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60"}`}>
      <button onClick={() => { openChat(c.id); after(); }} onDoubleClick={() => setName(c.title)} aria-current={on ? "page" : undefined} title={c.title}
        className={`flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2.5 text-left text-sm ${c.unread ? "font-semibold" : ""}`}>
        <span className="truncate">{c.title}</span>
        {asking ? <span className="shrink-0 rounded bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">Needs you</span>
          : running ? <Loader2 size={12} aria-label="Writing" className="shrink-0 animate-spin text-accent-500" />
          : c.unread ? <span aria-label="New reply" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-500" /> : null}
      </button>
      <button onClick={() => setMenu(!menu)} aria-label={`Options for ${c.title}`} aria-expanded={menu}
        className={`mr-1 rounded-md p-1 text-zinc-500 hover:bg-zinc-300/60 focus:opacity-100 group-hover:opacity-100 dark:hover:bg-zinc-700 [@media(hover:none)]:opacity-100 ${menu || on ? "" : "opacity-0"}`}><MoreHorizontal size={15} /></button>
      {menu && (
        <div className="absolute right-1 top-full z-30 w-36 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
          <button className={item} onClick={() => { setMenu(false); setName(c.title); }}><Pencil size={13} /> Rename</button>
          <button className={item} onClick={() => { setMenu(false); patchChat(c.id, { pinned: !c.pinned }); }}>{c.pinned ? <><PinOff size={13} /> Unpin</> : <><Pin size={13} /> Pin</>}</button>
          <button className={item + " text-rose-600 dark:text-rose-400"} onClick={() => { setMenu(false); removeChat(c.id); }}><Trash2 size={13} /> Delete</button>
        </div>
      )}
    </div>
  );
}

export function SearchBox({ onClose }) {
  const [q, setQ] = useState(""), [at, setAt] = useState(0), [texts, setTexts] = useState(null);
  const box = useRef(null), list = useRef(null);
  useEffect(() => {
    box.current.showModal();
    db.allMessages().then((all) => setTexts(new Map(all.map((c) => [c.id, c.msgs.filter((m) => m.role === "user" || m.role === "assistant").map((m) => m.role === "user" ? shown(m) : splitThink(m.content || "")[1]).filter(Boolean)])))).catch(() => setTexts(new Map()));
  }, []);
  const found = useMemo(() => {
    const s = q.trim();
    if (!s) return S.chats.slice(0, 30).map((c) => ({ c }));
    const names = [], inside = [];
    for (const c of S.chats) {
      let bit = null;
      for (const t of texts?.get(c.id) || []) if ((bit = findIn(t, s))) break;
      if (c.title.toLowerCase().includes(s.toLowerCase())) names.push({ c, bit }); else if (bit) inside.push({ c, bit });
    }
    return [...names, ...inside].slice(0, 60);
  }, [q, texts]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  const go = (x) => { if (x) { openChat(x.c.id); onClose(); } };
  return (
    <dialog ref={box} aria-label="Search chats" onClose={onClose} onMouseDown={(e) => { if (e.target === box.current) onClose(); }}
      className="mx-auto mt-[12vh] w-[min(620px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
      <div className="flex items-center gap-2.5 border-b border-zinc-200 px-4 dark:border-zinc-800">
        <Search size={17} className="text-zinc-400" />
        <input autoFocus value={q} placeholder="Search your chats" aria-label="Search your chats" onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAt((n) => Math.min(n + 1, found.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); }
            if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); go(found[at]); }
          }} className="flex-1 bg-transparent py-3.5 text-[15px] outline-none" />
      </div>
      <div ref={list} className="max-h-[50vh] overflow-y-auto p-1.5">
        {found.map((x, n) => (
          <button key={x.c.id} onClick={() => go(x)} onMouseMove={() => setAt(n)}
            className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left ${n === at ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}>
            <FileText size={14} className="mt-1 shrink-0 text-zinc-400" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{x.c.title}</span>
              {x.bit && <span className="line-clamp-2 text-xs text-zinc-500">{x.bit.before}<mark className="rounded bg-amber-200 px-0.5 text-zinc-900 dark:bg-amber-400/80">{x.bit.hit}</mark>{x.bit.after}</span>}
            </span>
            <span className="mt-0.5 shrink-0 text-xs text-zinc-500">{new Date(x.c.updated).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
          </button>
        ))}
        {!found.length && <p className="px-3 py-6 text-center text-sm text-zinc-500">{texts || !q ? `No chats mention "${q.trim()}".` : "Searching"}</p>}
      </div>
    </dialog>
  );
}
