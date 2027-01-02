import React, { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { S, checkNow, toast } from "./store.js";

const btn = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40";
const plain = btn + " border border-zinc-200 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const field = "w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950";

// Choose the program that runs the model. Only in the downloadable app; otherwise --backend decides.
export function ServerPicker({ start }) {
  const [d, setD] = useState(null), [busy, setBusy] = useState(""), [own, setOwn] = useState(false), [url, setUrl] = useState(""), [key, setKey] = useState(""), [error, setError] = useState("");
  const look = async () => {
    setBusy("look");
    try { const r = await (await fetch("/api/servers")).json(); setD(r); if (!r.known) { setOwn(true); setUrl((u) => u || r.url); } } catch { setD({ found: [] }); }
    setBusy("");
  };
  useEffect(() => { look(); if (!start) return; const t = setInterval(() => { if (!document.hidden) look(); }, 5000); return () => clearInterval(t); }, []);
  const use = async (to, withKey = "") => {
    setBusy(to); setError("");
    try {
      const r = await (await fetch("/api/servers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: to, key: withKey }) })).json();
      if (r.error) setError(r.error); else { await checkNow(); await look(); toast(S.info.models?.length ? "Connected. You can start chatting." : "Connected, but it has no model yet."); }
    } catch { setError("Can't reach the app."); }
    setBusy("");
  };
  const found = d?.found || [];
  return (
    <div className="text-sm">
      {!d ? <p className="flex items-center gap-2 text-zinc-500"><Loader2 size={14} className="animate-spin" /> Looking for model programs on this computer</p>
        : found.length ? <ul className="flex flex-col gap-2">{found.map((f) => {
          const on = f.url === d.url;
          return (
            <li key={f.url} className="flex items-center gap-3 rounded-xl border border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800">
              <div className="min-w-0 flex-1"><div className="font-medium">{f.name}</div><div className="truncate text-xs text-zinc-500">{f.models.length ? f.models.slice(0, 3).join(", ") + (f.models.length > 3 ? ` and ${f.models.length - 3} more` : "") : `Running, but it has no model yet. Get one in ${f.name} first.`}</div></div>
              {on ? <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"><Check size={13} /> In use</span> : <button onClick={() => use(f.url)} disabled={!!busy} className={plain}>Use this</button>}
            </li>);
        })}</ul>
          : <p className="text-zinc-500">No model program is running on this computer. Open Ollama or LM Studio if you have one.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {start && d && !found.length && <><a href="https://ollama.com/download" target="_blank" rel="noreferrer" className={btn + " bg-accent-600 font-semibold text-white hover:bg-accent-700"}>Get Ollama <ExternalLink size={12} /></a><a href="https://lmstudio.ai" target="_blank" rel="noreferrer" className={plain}>Get LM Studio <ExternalLink size={12} /></a></>}
        <button onClick={look} disabled={!!busy} className={plain}><RefreshCw size={12} className={busy === "look" ? "animate-spin" : ""} /> Look again</button>
        {!own && <button onClick={() => setOwn(true)} className={plain}>Enter an address</button>}
      </div>
      {own && <form onSubmit={(e) => { e.preventDefault(); use(url, key); }} className="mt-3 flex flex-col gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} required aria-label="Address of the model server" placeholder="http://127.0.0.1:8080" spellCheck={false} className={field} />
        <div className="flex gap-2"><input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" aria-label="Key, if the server needs one" placeholder={d?.key ? "Key (one is saved)" : "Key, if it needs one"} className={field} /><button disabled={!!busy || !url.trim()} className={btn + " bg-accent-600 font-semibold text-white hover:bg-accent-700"}>Connect</button></div>
        {/^https?:\/\/(?!127\.|localhost|\[::1\])/.test(url.trim()) && <p className="text-xs text-amber-700 dark:text-amber-300">This isn't on your computer, so your chats will be sent there.</p>}
      </form>}
      {error && <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}
