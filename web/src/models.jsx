import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, CircleAlert, CircleCheck, CircleX, Download, ExternalLink, Eye, FolderOpen, Heart, Loader2, Pause, Play, Search, Trash2, X } from "lucide-react";
import { S, checkNow, switchModel, toast, useStore } from "./store.js";
import { Toasts } from "./ui.jsx";
import { act, active, gb, refresh, search, useHub } from "./hub.js";

const FIT = {
  good: ["Should run well", "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", CircleCheck],
  tight: ["Tight fit", "bg-amber-500/10 text-amber-800 dark:text-amber-300", CircleAlert],
  big: ["Too big", "bg-rose-500/10 text-rose-700 dark:text-rose-300", CircleX],
  no: ["Not supported", "bg-rose-500/10 text-rose-700 dark:text-rose-300", CircleX],
  unknown: ["Can't tell", "bg-zinc-500/10 text-zinc-600 dark:text-zinc-300", CircleAlert],
};
function Badge({ kind }) {
  const [text, look, Icon] = FIT[kind] || FIT.unknown;
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${look}`}><Icon size={11} /> {text}</span>;
}
const many = (n) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
const btn = "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-40";
const plain = btn + " border border-zinc-200 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

function left(j) {
  if (!j.speed) return "";
  const s = (j.size - j.got) / j.speed;
  return s < 60 ? "less than a minute left" : s < 3600 ? `${Math.round(s / 60)} min left` : `${(s / 3600).toFixed(1)} hours left`;
}
// With the built-in engine, a downloaded model can be started from here.
function StartIt({ c, onClose, look }) {
  if (!c) return null;
  if (c.id === S.info.choice) return <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"><Check size={13} /> In use</span>;
  return <button onClick={() => { switchModel(c); onClose(); }} disabled={!!S.info.starting} className={look || plain}><Play size={12} /> Chat with it</button>;
}
function Job({ j, onClose }) {
  const [sure, setSure] = useState(false);
  const pct = j.size ? Math.min(100, (100 * j.got) / j.size) : 0;
  const text = { queued: "Waiting for the one before it", downloading: [`${gb(j.got)} of ${gb(j.size)}`, j.speed ? `${(j.speed / 1e6).toFixed(j.speed < 1e7 ? 1 : 0)} MB/s` : "connecting…", left(j)].filter(Boolean).join(" · "),
    checking: "Checking that it arrived undamaged…", paused: `Paused at ${gb(j.got)} of ${gb(j.size)}`, failed: j.error, done: `${gb(j.size)} · downloaded and checked` }[j.state];
  return (
    <li className="rounded-xl border border-zinc-200 px-3.5 py-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <div className="truncate text-sm font-medium" title={`${j.repo} ${j.label}`}>{j.repo.split("/")[1]}</div>
          <div className={`text-xs ${j.state === "failed" ? "text-rose-600 dark:text-rose-400" : "text-zinc-500"}`}>{j.label} · {text}</div>
        </div>
        {active(j) && <button onClick={() => act({ do: "pause", id: j.id })} className={plain}><Pause size={12} /> Pause</button>}
        {(j.state === "paused" || j.state === "failed") && <button onClick={() => act({ do: "resume", id: j.id })} className={plain}><Play size={12} /> Resume</button>}
        {j.state === "done" && <StartIt c={S.info.engine && S.info.choices?.find((c) => c.folder === j.folder)} onClose={onClose} />}
        {j.state === "done" && <button onClick={() => act({ do: "reveal", id: j.id })} title={j.folder} className={plain}><FolderOpen size={12} /> Show folder</button>}
        {j.state === "done" ? <button onClick={() => act({ do: "remove", id: j.id })} aria-label="Take off this list" title="Take off this list. The model stays on your computer." className={plain}><X size={12} /></button>
          : sure ? <button onClick={() => act({ do: "remove", id: j.id })} onBlur={() => setSure(false)} autoFocus className={btn + " bg-rose-600 text-white hover:bg-rose-700"}>Delete what's downloaded</button>
            : <button onClick={() => (j.got ? setSure(true) : act({ do: "remove", id: j.id }))} aria-label="Cancel this download" title="Cancel this download" className={plain}><Trash2 size={12} /></button>}
      </div>
      {j.state !== "done" && <div role="progressbar" aria-label={`Download of ${j.label}`} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"><div className={`h-full rounded-full ${active(j) ? "bg-accent-500" : "bg-zinc-400"}`} style={{ width: pct + "%" }} /></div>}
    </li>
  );
}

function Option({ m, o, jobs, free, onClose }) {
  const mine = S.info.engine && o.have && S.info.choices?.find((c) => c.file === o.file && c.size === (o.main ?? o.size));
  const [busy, setBusy] = useState(false);
  const job = jobs.find((j) => j.repo === m.id && j.label === o.label && j.size === o.size);
  const full = o.size > free - 5e9;
  const get = async () => { setBusy(true); await act({ do: "download", repo: m.id, key: o.key }); setBusy(false); };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-zinc-100 py-2.5 first:border-0 dark:border-zinc-800/70">
      <div className="min-w-0 flex-1 basis-52">
        <div className="flex flex-wrap items-center gap-2 text-sm"><span className="break-all font-medium">{o.label}</span><span className="text-zinc-500">{gb(o.size)}</span>{o.sees && <span className="inline-flex items-center gap-1 rounded-full bg-zinc-500/10 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300"><Eye size={11} /> Sees pictures</span>}{m.best === o.key && <span className="rounded-full bg-accent-500/15 px-2 py-0.5 text-[11px] font-medium text-accent-700 dark:text-accent-300">Best for this computer</span>}</div>
        <div className="text-xs text-zinc-500">{o.note}{full && !o.have ? ` Not enough disk space: ${gb(free)} is free.` : ""}</div>
      </div>
      <Badge kind={o.fit} />
      {mine ? <StartIt c={mine} onClose={onClose} /> : o.have || job?.state === "done" ? <span className="inline-flex w-28 items-center justify-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"><Check size={13} /> You have it</span>
        : job ? <span className="w-28 text-center text-xs text-zinc-500">{active(job) ? `${Math.floor((100 * job.got) / job.size)}%` : "Paused"}</span>
          : <button onClick={get} disabled={busy || full || m.gated} aria-label={`Download ${o.label}, ${gb(o.size)}`} className={btn + " w-28 justify-center bg-accent-600 text-white hover:bg-accent-700"}>{busy ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Download</button>}
    </li>
  );
}

function Model({ m, open, onOpen, jobs, free, onClose }) {
  const [all, setAll] = useState(false);
  const [who, name] = m.id.split("/");
  const shown = all ? m.options : m.options.filter((o) => o.fit !== "big" || o.have);
  const hidden = m.options.length - shown.length;
  return (
    <li className="rounded-xl border border-zinc-200 dark:border-zinc-800">
      <button onClick={onOpen} aria-expanded={open} className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold">{name}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500">
            <span className="sm:hidden"><Badge kind={m.support === "no" ? "no" : m.fit} /></span><span>by {who}</span><span className="inline-flex items-center gap-1"><Download size={11} /> {many(m.downloads)}</span><span className="inline-flex items-center gap-1"><Heart size={11} /> {many(m.likes)}</span>
            {m.options.some((o) => o.have) && <span className="text-emerald-700 dark:text-emerald-300">On this computer</span>}
          </span>
        </span>
        <span className="hidden sm:block"><Badge kind={m.support === "no" ? "no" : m.fit} /></span>
        <ChevronDown size={15} className={`shrink-0 text-zinc-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-zinc-200 px-3.5 pb-2 pt-2.5 dark:border-zinc-800">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
            <span className={m.support === "no" ? "text-rose-600 dark:text-rose-400" : ""}>{m.why}</span>
            {m.license && <span>License: {m.license}</span>}
            <a href={`https://huggingface.co/${m.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-600 hover:underline dark:text-accent-400">Model page <ExternalLink size={11} /></a>
          </p>
          {m.gated && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">You have to accept this model's terms on Hugging Face first, so it can't be downloaded here.</p>}
          <ul className="mt-1">{shown.map((o) => <Option key={o.key} m={m} o={o} jobs={jobs} free={free} onClose={onClose} />)}</ul>
          {!m.options.length && <p className="py-2 text-xs text-zinc-500">No chat model files were found on this page.</p>}
          {hidden > 0 && <button onClick={() => setAll(true)} className="py-1.5 text-xs font-medium text-accent-600 hover:underline dark:text-accent-400">Show {hidden} more that {hidden === 1 ? "is" : "are"} too big</button>}
        </div>
      )}
    </li>
  );
}

// The models on this computer, for the built-in engine: start one, or delete it to get the space back.
function Mine({ c, onClose }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const del = async () => { setBusy(true); if (await act({ do: "delete", model: c.id })) { toast(`${c.name} is deleted.`); await checkNow(); } setBusy(false); setSure(false); };
  return (
    <li className="rounded-xl border border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-48"><div className="truncate text-sm font-medium" title={c.folder}>{c.name}</div><div className="text-xs text-zinc-500">{c.hint}{c.eyes ? " · sees pictures" : ""}</div></div>
        <StartIt c={c} onClose={onClose} />
        {!sure && <button onClick={() => setSure(true)} aria-label={`Delete ${c.name}`} title="Delete this model from your computer" className={plain}><Trash2 size={12} /></button>}
      </div>
      {sure && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span className="mr-auto">Delete {c.name} for good? This frees {gb(c.size)}. To use it again you'd have to download it again.</span>
        <button onClick={() => setSure(false)} className={plain}>Keep it</button><button onClick={del} disabled={busy} className={btn + " bg-rose-600 text-white hover:bg-rose-700"}>{busy && <Loader2 size={12} className="animate-spin" />} Delete</button></div>}
    </li>
  );
}

const SORTS = [["downloads", "Most downloaded"], ["trendingScore", "Trending"], ["likes", "Most liked"], ["lastModified", "Newest"]];
const remembered = () => { try { return JSON.parse(localStorage.getItem("omc-models")) || {}; } catch { return {}; } };

export function ModelsBox({ onClose }) {
  const box = useRef(null), hub = useHub();
  useStore();
  const [ask, setAsk] = useState(() => ({ q: "", sort: "downloads", format: "gguf", free: false, runs: true, ...remembered(), q: "" }));
  const [got, setGot] = useState(null), [busy, setBusy] = useState(true), [error, setError] = useState(""), [open, setOpen] = useState(""), [turn, setTurn] = useState(0);
  const set = (p) => setAsk((a) => { const n = { ...a, ...p }; try { localStorage.setItem("omc-models", JSON.stringify({ ...n, q: undefined })); } catch { /* private window */ } return n; });
  useEffect(() => { box.current.showModal(); refresh(); }, []);
  useEffect(() => {
    const ctrl = new AbortController(), link = /huggingface\.co\//.test(ask.q);
    setBusy(true); setError("");
    const t = setTimeout(() => search(link || !ask.free ? ask.q : `${ask.q} uncensored`.trim(), ask.sort, ask.format, ctrl.signal)
      .then((d) => { setGot(d); setOpen(d.models.length === 1 ? d.models[0].id : ""); setBusy(false); })
      .catch((e) => { if (e.name !== "AbortError") { setError(e.message); setBusy(false); } }), ask.q ? 450 : 0);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [ask.q, ask.sort, ask.format, ask.free, turn]);
  const runs = (m) => m.support !== "no" && m.fit !== "big";
  const link = /huggingface\.co\//.test(ask.q), list = (got?.models || []).filter((m) => link || !ask.runs || runs(m)), cut = (got?.models.length || 0) - list.length;
  const chip = (on) => `rounded-full border px-3 py-1.5 text-xs font-medium ${on ? "border-accent-500 bg-accent-500/10 text-accent-700 dark:text-accent-300" : "border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}`;
  const pick = "rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300";
  const pc = got?.computer, free = hub.free || got?.free || 0;
  return (
    <dialog ref={box} aria-label="Get models" onClose={onClose} onMouseDown={(e) => { if (e.target === box.current) onClose(); }}
      className="m-auto h-[86vh] w-[min(820px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
      <Toasts list={S.toasts} />
      <div className="flex h-full flex-col">
        <div className="border-b border-zinc-200 px-5 pb-3 pt-3.5 dark:border-zinc-800">
          <div className="flex items-start">
            <div className="flex-1"><h2 className="font-display text-lg font-semibold">Get models</h2>
              <p className="text-xs text-zinc-500">{pc ? `${pc.name} · ${Math.round(pc.ram / 2 ** 30)} GB memory · ${gb(free)} disk space free` : "Checking your computer…"}</p></div>
            <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X size={17} /></button>
          </div>
          <label className="mt-3 flex items-center gap-2.5 rounded-xl border border-zinc-200 px-3 focus-within:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950">
            {busy ? <Loader2 size={16} className="shrink-0 animate-spin text-zinc-400" /> : <Search size={16} className="shrink-0 text-zinc-400" />}
            <input autoFocus value={ask.q} onChange={(e) => set({ q: e.target.value })} aria-label="Search Hugging Face for models" placeholder="Search Hugging Face, or paste a model's link" className="w-full bg-transparent py-2.5 text-sm outline-none" />
          </label>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button aria-pressed={ask.runs} onClick={() => set({ runs: !ask.runs })} className={chip(ask.runs)}>Runs on this computer</button>
            <button aria-pressed={ask.free} onClick={() => set({ free: !ask.free })} className={chip(ask.free)}>Uncensored</button>
            <select value={ask.sort} onChange={(e) => set({ sort: e.target.value })} aria-label="Order" className={pick + " ml-auto"}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <select value={ask.format} onChange={(e) => set({ format: e.target.value })} aria-label="File type" className={pick}><option value="gguf">GGUF files</option><option value="mlx">MLX files</option></select>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {S.info.engine && S.info.choices?.length > 0 && !ask.q && <section className="mb-5"><h3 className="mb-2 text-xs font-medium text-zinc-500">On this computer</h3><ul className="flex flex-col gap-2">{S.info.choices.map((c) => <Mine key={c.id} c={c} onClose={onClose} />)}</ul></section>}
          {hub.jobs.length > 0 && <section className="mb-5"><h3 className="mb-2 text-xs font-medium text-zinc-500">Downloads</h3><ul className="flex flex-col gap-2">{hub.jobs.map((j) => <Job key={j.id} j={j} onClose={onClose} />)}</ul></section>}
          {error ? <div role="alert" className="py-10 text-center text-sm text-zinc-500">{error}<div className="mt-3"><button onClick={() => setTurn(turn + 1)} className={plain}>Try again</button></div></div> : (
            <div aria-busy={busy} className={busy && got ? "opacity-60" : ""}>
              {!got && <p className="py-10 text-center text-sm text-zinc-500">Looking for models that suit your computer…</p>}
              <ul className="flex flex-col gap-2">{list.map((m) => <Model key={m.id} m={m} open={open === m.id} onOpen={() => setOpen(open === m.id ? "" : m.id)} jobs={hub.jobs} free={free} onClose={onClose} />)}</ul>
              {got && !busy && !list.length && !cut && <p className="py-10 text-center text-sm text-zinc-500">No models found. Try fewer or different words.</p>}
              {got && cut > 0 && !link && <p className="py-3 text-center text-xs text-zinc-500">{cut} of {got.models.length} results {cut === 1 ? "is" : "are"} hidden because {cut === 1 ? "it" : "they"} won't run here. <button onClick={() => set({ runs: false })} className="font-medium text-accent-600 hover:underline dark:text-accent-400">Show {cut === 1 ? "it" : "them"}</button></p>}
              {got?.missing > 0 && !busy && <p className="py-1 text-center text-xs text-zinc-500">{got.missing} more couldn't be checked just now.</p>}
            </div>
          )}
        </div>
        <p className="border-t border-zinc-200 px-5 py-2.5 text-[11px] text-zinc-500 dark:border-zinc-800">"Should run well" is an estimate from the file sizes and your memory. Downloads go to {hub.folder || got?.folder || "your models folder"}. {S.info.engine ? "A new model shows up in the model menu by itself." : "To chat with a new model, start it in your model server."}</p>
      </div>
    </dialog>
  );
}
