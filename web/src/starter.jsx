import React, { useEffect, useState } from "react";
import { Cpu, Download, Loader2, Play, Search } from "lucide-react";
import { S, switchModel } from "./store.js";
import { act, active, gb, refresh, useHub } from "./hub.js";
import { ServerPicker } from "./servers.jsx";

const btn = "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40";
const plain = btn + " border border-zinc-200 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const main = btn + " bg-accent-600 font-semibold text-white hover:bg-accent-700";
const row = "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800";

// The first thing a new user sees: one click gets a model that suits this computer. It starts by itself when it's there.
export function Starter({ onModels }) {
  const hub = useHub(), have = S.info.choices || [];
  const [found, setFound] = useState(null), [error, setError] = useState(""), [busy, setBusy] = useState(""), [other, setOther] = useState(false);
  const look = async () => {
    setError(""); setFound(null);
    try { const d = await (await fetch("/api/hub/starters")).json(); if (d.error) setError(d.error); else setFound(d.models); } catch { setError("Can't reach the app."); }
  };
  useEffect(() => { refresh(); if (!have.length) look(); }, []);
  const get = async (m) => { setBusy(m.id); await act({ do: "download", repo: m.id, key: m.option.key }); setBusy(""); };
  const jobs = hub.jobs.filter((j) => j.state !== "done");
  return (
    <div className="text-sm">
      {have.length > 0 && <ul className="flex flex-col gap-2">{have.slice(0, 6).map((c) => (
        <li key={c.id} className={row}>
          <Cpu size={16} className="shrink-0 text-accent-600 dark:text-accent-400" />
          <div className="min-w-0 flex-1 basis-40"><div className="break-words font-medium">{c.name}</div><div className="text-xs text-zinc-500">{c.hint}</div></div>
          <button onClick={() => switchModel(c)} className={main}><Play size={12} /> Start</button>
        </li>))}</ul>}
      {jobs.length > 0 && <ul className="mt-2 flex flex-col gap-2 first:mt-0">{jobs.map((j) => {
        const pct = j.size ? Math.min(100, (100 * j.got) / j.size) : 0;
        return (
          <li key={j.id} className={row}>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{j.repo.split("/")[1]}</div>
              <div className={`text-xs ${j.state === "failed" ? "text-rose-600 dark:text-rose-400" : "text-zinc-500"}`}>{j.state === "failed" ? j.error : j.state === "checking" ? "Checking that it arrived undamaged…" : j.state === "paused" ? `Paused at ${gb(j.got)} of ${gb(j.size)}` : `${gb(j.got)} of ${gb(j.size)}${j.speed ? ` · ${(j.speed / 1e6).toFixed(j.speed < 1e7 ? 1 : 0)} MB/s` : ""}. It starts by itself when it's ready.`}</div>
              <div role="progressbar" aria-label="Download" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"><div className={`h-full rounded-full ${active(j) ? "bg-accent-500" : "bg-zinc-400"}`} style={{ width: pct + "%" }} /></div>
            </div>
            {!active(j) && <button onClick={() => act({ do: "resume", id: j.id })} className={plain}><Play size={12} /> Resume</button>}
          </li>);
      })}</ul>}
      {!have.length && !jobs.length && (error ? <p role="alert" className="text-zinc-500">{error} <button onClick={look} className="font-medium text-accent-600 hover:underline dark:text-accent-400">Try again</button></p>
        : !found ? <p className="flex items-center gap-2 text-zinc-500"><Loader2 size={14} className="animate-spin" /> Looking for models that suit this computer</p>
          : found.length ? <ul className="flex flex-col gap-2">{found.map((m) => (
            <li key={m.kind} className={row}>
              <div className="min-w-0 flex-1 basis-48">
                <div className="break-words font-medium">{m.id.split("/")[1].replace(/-GGUF$/, "").replace(/-/g, " ")}</div>
                <div className="text-xs text-zinc-500">{m.kind === "uncensored" ? "Uncensored" : "Recommended"} · {m.text}{m.option.sees ? " It can see pictures too." : ""}</div>
              </div>
              <button onClick={() => get(m)} disabled={!!busy} className={m.kind === "uncensored" ? plain : main}>{busy === m.id ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Download {gb(m.option.size)}</button>
            </li>))}</ul>
            : <p className="text-zinc-500">No suggested model fits this computer's memory. Look for a small one in Get models.</p>)}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={onModels} className={plain}><Search size={12} /> {have.length ? "Get more models" : "See all models"}</button>
        {!other && <button onClick={() => setOther(true)} className={plain}>Use Ollama, LM Studio or a server</button>}
      </div>
      {other && <div className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800"><ServerPicker start /></div>}
    </div>
  );
}
