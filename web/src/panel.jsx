import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Code2, Download, File, FileText, Film, Folder, Image as ImageIcon, Music, Pencil, Play, RefreshCw, X } from "lucide-react";
import { CopyText, Markdown } from "./markdown.jsx";
import { fmtSize } from "./messages.jsx";
import { S, toast } from "./store.js";

const IMG = /\.(png|jpe?g|gif|webp|svg)$/i, VID = /\.(mp4|mov|webm)$/i, AUD = /\.(mp3|wav|m4a)$/i;
const TEXT_MAX = 400 * 1024;
const url = (p, dl) => `/api/file?path=${encodeURIComponent(p)}${dl ? "&download=1" : ""}`;
const btn = "flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800";

// Pages made by the model run in a sealed frame: no access to this app, your files or its storage.
function Frame({ kind, code }) {
  const [n, setN] = useState(0);
  const doc = kind === "svg" ? `<!doctype html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${code}` : code;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex justify-end px-2 pb-1"><button onClick={() => setN(n + 1)} className={btn}><RefreshCw size={12} /> Run again</button></div>
      <iframe key={n} title="Preview" sandbox="allow-scripts allow-pointer-lock" srcDoc={doc} className="min-h-0 w-full flex-1 bg-white" />
    </div>
  );
}

// Text, and whether it can be saved again without spoiling it.
function decoded(b) {
  try { return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b), clean: true }; } catch { return { text: new TextDecoder().decode(b), clean: false }; }
}

function FileView({ path, onPreview, onEdit, reload }) {
  const [f, setF] = useState({ state: "loading" }), [run, setRun] = useState(false);
  const media = IMG.test(path) || VID.test(path) || AUD.test(path);
  useEffect(() => {
    let live = true; setRun(false);
    if (media) { setF({ state: "media" }); return; }
    setF({ state: "loading" });
    fetch(url(path), { headers: { Range: `bytes=0-${TEXT_MAX - 1}` } }).then(async (r) => {
      if (r.status === 416) return { state: "text", text: "" };
      if (!r.ok) throw new Error();
      const version = r.headers.get("x-file-version"), b = new Uint8Array(await r.arrayBuffer()), size = Number((r.headers.get("content-range") || "").split("/")[1]) || b.length;
      return b.subarray(0, 8192).includes(0) || /\.pdf$/i.test(path) ? { state: "binary", size } : { state: "text", ...decoded(b), version, size };
    }).then((x) => live && setF(x)).catch(() => live && setF({ state: "error" }));
    return () => { live = false; };
  }, [path]);
  const [draft, setDraft] = useState(null), [saving, setSaving] = useState(false), dirty = draft != null && draft !== f.text;
  useEffect(() => { onEdit(dirty); return () => onEdit(false); }, [dirty]);
  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    let j;
    try { j = await (await fetch("/api/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, content: draft, version: f.version }) })).json(); }
    catch { j = { error: "Can't reach the app, so it wasn't saved. Your text is still here." }; }
    setSaving(false);
    if (j.error) return toast(j.error);
    setF({ ...f, text: draft, size: new Blob([draft]).size, version: j.version }); setDraft(null);
    toast("Saved.", j.change && { label: "Undo", run: async () => {
      const r = await fetch("/api/undo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [j.change] }) }).then((x) => x.json()).catch(() => ({ error: "Can't reach the app." }));
      r.error ? toast(r.error) : reload();
    } });
  }
  if (f.state === "loading") return <p className="p-4 text-sm text-zinc-500">Opening</p>;
  if (f.state === "error") return <p className="p-4 text-sm text-zinc-500">This file can't be opened here. It may have been moved, or be outside the workspace folder.</p>;
  if (f.state === "binary") return <p className="p-4 text-sm text-zinc-500">This kind of file can't be shown here ({fmtSize(f.size)}). Use Download to save it.</p>;
  if (f.state === "media") return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
      {IMG.test(path) ? <img src={url(path)} alt={path} className="max-h-full max-w-full rounded-lg" /> : VID.test(path) ? <video src={url(path)} controls className="max-h-full max-w-full rounded-lg" /> : <audio src={url(path)} controls className="w-full" />}
    </div>);
  const html = /\.html?$/i.test(path), md = /\.(md|markdown)$/i.test(path), ext = path.split(".").pop().toLowerCase();
  const fence = "`".repeat(Math.max(3, ...[...f.text.matchAll(/`+/g)].map((x) => x[0].length + 1)));
  if (draft != null) return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 pb-1">
        <span className="flex-1 px-1 text-xs text-zinc-500">{dirty ? "Not saved yet" : "Editing"}</span>
        <button onClick={() => { if (!dirty || window.confirm("Throw away what you changed?")) setDraft(null); }} className={btn}>Cancel</button>
        <button onClick={save} disabled={!dirty || saving} className="rounded-lg bg-accent-600 px-3 py-1 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-40">{saving ? "Saving" : "Save"}</button>
      </div>
      <textarea autoFocus value={draft} spellCheck={md} aria-label={`Edit ${path}`} onChange={(e) => setDraft(e.target.value)} wrap={md ? "soft" : "off"}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
          if (e.key === "Escape") { e.preventDefault(); if (!dirty) setDraft(null); }
        }}
        className="mx-2 mb-2 min-h-0 flex-1 resize-none rounded-xl border border-zinc-200 bg-white p-3 font-mono text-[13px] leading-relaxed outline-none focus:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950" />
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 pb-1">
        {f.version && f.clean && !(f.size > TEXT_MAX) && (S.info.api || 1) >= 3 && <button onClick={() => { setRun(false); setDraft(f.text); }} className={btn}><Pencil size={12} /> Edit</button>}
        {html && <button onClick={() => setRun(!run)} className={btn}>{run ? <><Code2 size={12} /> Show code</> : <><Play size={12} /> Preview</>}</button>}
        <span className="flex-1" /><CopyText text={f.text} className={btn} />
      </div>
      {f.size > TEXT_MAX && <p className="px-4 pb-1 text-xs text-amber-700 dark:text-amber-400">Showing the first {fmtSize(TEXT_MAX)} of {fmtSize(f.size)}.</p>}
      {run ? <Frame kind="html" code={f.text} />
        : <div className="min-h-0 flex-1 overflow-auto px-4 pb-4 text-sm">{md ? <div className="prose-chat"><Markdown text={f.text} onPreview={onPreview} /></div>
          : f.text.length > 60000 || /[^\n]{20000}/.test(f.text) ? <pre className="whitespace-pre font-mono text-xs">{f.text}</pre>
          : <div className="prose-chat file-code"><Markdown text={`${fence}${/^[a-z0-9]+$/.test(ext) ? ext : ""}\n${f.text}\n${fence}`} /></div>}</div>}
    </div>
  );
}

function FileList({ path, go, stamp }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let live = true;
    fetch("/api/files?path=" + encodeURIComponent(path)).then((r) => r.json()).then((j) => live && setD(j)).catch(() => live && setD({ error: "offline" }));
    return () => { live = false; };
  }, [path, stamp]);
  if (!d) return null;
  if (d.error || !d.items) return <p className="p-4 text-sm text-zinc-500">This folder can't be opened. If you just updated the app, restart it.</p>;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {!d.items.length && <p className="px-2 py-3 text-sm text-zinc-500">Nothing here yet. Files the model makes, and files you attach, show up here.</p>}
      {d.items.map((f) => {
        const Icon = f.dir ? Folder : IMG.test(f.name) ? ImageIcon : VID.test(f.name) ? Film : AUD.test(f.name) ? Music : /\.(txt|md|py|js|jsx|ts|tsx|html|css|json|csv)$/i.test(f.name) ? FileText : File;
        return (
          <button key={f.path} onClick={() => go(f)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-zinc-200/60 dark:hover:bg-zinc-800">
            <Icon size={15} className={`shrink-0 ${f.dir ? "text-accent-500" : "text-zinc-400"}`} /><span className="min-w-0 flex-1 truncate">{f.name}</span>
            {!f.dir && <span className="shrink-0 text-xs text-zinc-500">{fmtSize(f.size)}</span>}
          </button>);
      })}
      {d.more > 0 && <p className="px-2 py-2 text-xs text-zinc-500">And {d.more.toLocaleString()} more.</p>}
    </div>
  );
}

// view: {tab: "files", path, file} | {tab: "notes"} | {tab: "preview", kind, code}
export function Panel({ view, setView, notes, stamp }) {
  const up = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ".");
  const [more, setMore] = useState(0), dirty = useRef(false);
  const sure = () => !dirty.current || window.confirm("You have changes that aren't saved. Leave them?");
  const go = setView; setView = (v) => { if (sure()) go(v); };
  const file = view.tab === "files" && view.file;
  const tab = (id, label, to) => <button key={id} role="tab" aria-selected={view.tab === id} onClick={() => setView(to)} className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${view.tab === id ? "bg-white shadow-sm dark:bg-zinc-800" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"}`}>{label}</button>;
  return (
    <aside aria-label="Files and notes" className="fixed inset-y-0 right-0 z-30 flex w-full max-w-[560px] flex-col border-l border-zinc-200 bg-zinc-100 shadow-2xl xl:static xl:z-0 xl:w-[40%] xl:shadow-none dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center gap-1 px-3 py-2.5" role="tablist">
        {tab("files", "Files", { tab: "files", path: "." })}
        {tab("notes", "Notes", { tab: "notes" })}
        {view.tab === "preview" && tab("preview", "Preview", view)}
        <span className="flex-1" /><button onClick={() => setView(null)} aria-label="Close panel" className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"><X size={17} /></button>
      </div>
      {view.tab === "files" && (
        <>
          <div className="flex items-center gap-1 px-2 pb-1.5">
            {(file || view.path !== ".") && <button onClick={() => setView({ tab: "files", path: up(file || view.path) })} aria-label="Back to the folder" className={btn}><ArrowLeft size={14} /></button>}
            <span className="min-w-0 flex-1 truncate px-1 font-mono text-xs text-zinc-500" title={file || view.path}>{file || (view.path === "." ? "Workspace" : view.path)}</span>
            {file ? <a href={url(file, true)} download className={btn}><Download size={13} /> Download</a> : null}
            <button onClick={() => { if (sure()) setMore(more + 1); }} aria-label="Refresh" title="Refresh" className={btn}><RefreshCw size={13} /></button>
          </div>
          {file ? <FileView key={file + more + (dirty.current ? "" : stamp)} path={file} onEdit={(d) => { dirty.current = d; }} reload={() => setMore((n) => n + 1)} onPreview={(p) => setView({ tab: "preview", ...p })} />
            : <FileList path={view.path} stamp={more + ":" + stamp} go={(f) => setView(f.dir ? { tab: "files", path: f.path } : { tab: "files", path: view.path, file: f.path })} />}
        </>
      )}
      {view.tab === "notes" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
          {notes ? <div className="prose-chat"><Markdown text={notes} /></div> : <p className="py-2 text-zinc-500">No notes yet. The model writes notes here when it works on something with several steps.</p>}
        </div>
      )}
      {view.tab === "preview" && <Frame key={view.code} kind={view.kind} code={view.code} />}
    </aside>
  );
}
