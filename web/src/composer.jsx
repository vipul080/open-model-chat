import React, { useEffect, useRef, useState } from "react";
import { isPicture, pictureUrl } from "./pictures.js";
import { AlertTriangle, ArrowUp, AudioLines, Brain, Check, ChevronDown, FileText, Loader2, Mic, Paperclip, Square, Wrench, X, Zap } from "lucide-react";
import { fmtSize } from "./messages.jsx";
import { setPrefs, modelName } from "./store.js";
import { useVoice } from "./voice.js";
import { Menu, MenuItem, modKey } from "./ui.jsx";

const EFFORT = [["default", "Default", "Whatever the model normally does"], ["off", "Fast", "Answer without thinking first"], ["low", "Balanced", "Think a little"], ["high", "Deep", "Think longer, for hard problems"], ["xhigh", "Max", "Think longest; slowest to answer"]];
const CHIP = "flex h-8 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition disabled:opacity-40";
const QUIET = "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

function Meter({ used, max }) {
  if (!used || !max) return null;
  const f = Math.min(1, used / max), c = 2 * Math.PI * 7;
  return (
    <div title={`${used.toLocaleString()} of ${max.toLocaleString()} tokens of the model's memory used.${f > 0.75 ? " Older parts will be left out to make room; a new chat is faster." : ""}`}
      className="flex h-8 items-center gap-1.5 px-1.5 text-xs tabular-nums text-zinc-500">
      <svg width="18" height="18" viewBox="0 0 18 18" className="-rotate-90" aria-hidden="true">
        <circle cx="9" cy="9" r="7" fill="none" strokeWidth="2.5" className="stroke-zinc-200 dark:stroke-zinc-700" />
        <circle cx="9" cy="9" r="7" fill="none" strokeWidth="2.5" strokeDasharray={`${f * c} ${c}`} className={f > 0.75 ? "stroke-amber-500" : "stroke-accent-500"} />
      </svg>
      <span className="chip-label">{Math.round(f * 100)}%</span><span className="sr-only">of the model's memory used</span>
    </div>
  );
}

export function Composer({ s, draft, setDraft, prefs, info, used, taRef, onSend, onStop, onAddFiles, onRemoveFile, onEditLast, onDictate, onVoice }) {
  const pickRef = useRef(null), [at, setAt] = useState(0), [hide, setHide] = useState(false);
  const { files, busy, pending } = s, commands = info.commands !== false;
  const uploading = files.some((f) => f.status === "uploading");
  const canSend = (draft.trim() || files.some((f) => f.status === "done")) && !uploading;
  useEffect(() => { const t = taRef.current; if (t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 280) + "px"; } }, [draft, s.id]);
  const q = /^\/([^\n]*)$/.exec(draft)?.[1];
  const found = q == null || hide ? [] : prefs.prompts.filter((p) => p.text.trim() && (p.name || p.text).toLowerCase().includes(q.trim().toLowerCase()));
  useEffect(() => { setAt(0); if (q == null) setHide(false); }, [q]);
  const use = (p) => { setDraft(p.text); taRef.current?.focus(); };
  // @ and part of a name: files in the workspace
  const v = useVoice(), [caret, setCaret] = useState(0), [hits, setHits] = useState(null), [shut, setShut] = useState("");
  const tag = prefs.tools && (info.api || 1) >= 3 ? /(?:^|[\s(])@([^\s@`]{0,80})$/.exec(draft.slice(0, caret))?.[1] : undefined, where = tag == null ? "" : `${caret - tag.length}`;
  useEffect(() => {
    if (tag == null || shut === where) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => fetch("/api/find?q=" + encodeURIComponent(tag)).then((r) => r.json()).then((j) => { if (live) { setHits(j.files || []); setAt(0); } }).catch(() => {}), 80);
    return () => { live = false; clearTimeout(t); };
  }, [tag, where, shut]);
  const files_ = tag != null && shut !== where ? hits : null;
  const mention = (p) => {
    const a = caret - tag.length - 1, put = "`" + p + "` ";
    setDraft(draft.slice(0, a) + put + draft.slice(caret).replace(/^ /, "")); setHits(null); setCaret(a + put.length);
    requestAnimationFrame(() => { const t = taRef.current; t?.focus(); t?.setSelectionRange(a + put.length, a + put.length); });
  };
  const key = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (files_?.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); return setAt((at + 1) % files_.length); }
      if (e.key === "ArrowUp") { e.preventDefault(); return setAt((at + files_.length - 1) % files_.length); }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") { e.preventDefault(); return mention(files_[Math.min(at, files_.length - 1)]); }
    }
    if (files_ && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return setShut(where); }
    if (found.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); return setAt((at + 1) % found.length); }
      if (e.key === "ArrowUp") { e.preventDefault(); return setAt((at + found.length - 1) % found.length); }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return use(found[Math.min(at, found.length - 1)]); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return setHide(true); }
    }
    if (e.key === "ArrowUp" && !draft && !busy) { e.preventDefault(); return onEditLast(); }
    if (e.key === "Enter" && !e.shiftKey && (prefs.enterSends || modKey(e))) { e.preventDefault(); onSend(); }
  };
  const [, effort] = EFFORT.find(([v]) => v === prefs.effort) || EFFORT[0];
  const turbo = prefs.autoRun && commands;
  return (
    <div className="px-4 pb-4 pt-2">
      <div className="composer mx-auto max-w-3xl">
        {pending.map((p) => (
          <div key={p.id} className="mb-1.5 flex items-center gap-2 rounded-xl border border-accent-200 bg-accent-50/70 px-3 py-1.5 text-xs text-accent-800 dark:border-accent-900/60 dark:bg-accent-950/30 dark:text-accent-300">
            <Loader2 size={12} className="shrink-0 animate-spin" /><span className="min-w-0 flex-1 truncate">{p.text || "(attachments)"}</span>
            <span className="shrink-0 opacity-80">Sent. It'll read this right away</span>
          </div>
        ))}
        <div className="relative">
        <div className={`orbit ${busy ? "orbit-on" : ""}`} />
        <div className={`relative rounded-[1.2rem] border bg-white p-2 shadow-xl shadow-zinc-950/5 transition dark:bg-zinc-900 dark:shadow-black/30 ${busy ? "orbit-glow border-transparent" : "border-zinc-200 focus-within:border-accent-400 dark:border-zinc-700/80 dark:focus-within:border-accent-500"}`}>
          {q != null && !hide && (
            <div role="listbox" aria-label="Saved prompts" className="absolute inset-x-0 bottom-full mb-2 max-h-64 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
              {found.map((p, i) => (
                <button key={i} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => use(p)} className={`block w-full rounded-lg px-3 py-2 text-left ${i === at ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}>
                  <span className="block text-xs font-medium">{p.name || "Untitled"}</span><span className="block truncate text-[11px] text-zinc-500">{p.text}</span>
                </button>
              ))}
              {!found.length && <p className="px-3 py-2 text-xs text-zinc-500">{prefs.prompts.length ? "No saved prompt matches." : "No saved prompts yet. Add some in Settings."}</p>}
            </div>
          )}
          {files_ && (
            <div role="listbox" aria-label="Files in the workspace" className="absolute inset-x-0 bottom-full mb-2 max-h-64 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
              {files_.map((p, i) => (
                <button key={p} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => mention(p)} className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left ${i === at ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}>
                  <FileText size={13} className="shrink-0 text-accent-500" /><span className="shrink-0 text-xs font-medium">{p.split("/").pop()}</span><span className="min-w-0 truncate text-[11px] text-zinc-500">{p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ""}</span>
                </button>
              ))}
              {!files_.length && <p className="px-3 py-2 text-xs text-zinc-500">No file in the workspace matches.</p>}
            </div>
          )}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-1 pb-2">
              {files.map((f) => (
                <span key={f.id} title={f.error || f.path || f.name} className={`relative flex items-center gap-1.5 overflow-hidden rounded-lg border px-2.5 py-1 text-xs ${f.status === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300" : "border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"}`}>
                  {f.status === "uploading" && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent-500 transition-all" style={{ width: `${f.pct || 0}%` }} />}
                  {f.status === "uploading" ? <Loader2 size={12} className="animate-spin" /> : f.status === "error" ? <AlertTriangle size={12} /> : f.see ? <img src={pictureUrl(f.path)} alt="" className="-my-0.5 -ml-1.5 h-9 w-9 rounded object-cover" /> : <FileText size={12} className="text-accent-500" />}
                  <span className="max-w-[180px] truncate">{f.name}</span>
                  <span className="text-zinc-500">{f.status === "error" ? f.error : f.status === "uploading" ? `${f.pct || 0}% of ${fmtSize(f.size)}` : fmtSize(f.size)}</span>
                  <button onClick={() => onRemoveFile(f.id)} aria-label={`Remove ${f.name}`} className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700"><X size={11} /></button>
                </span>
              ))}
            </div>
          )}
          {info.sees === false && files.some((f) => isPicture(f.name)) && <p className="px-2 pb-2 text-xs text-amber-700 dark:text-amber-300">{modelName() || "This model"} can't see pictures. It can still use the file{info.engine ? ", or you can get a model marked “Sees pictures” in Get models" : ""}.</p>}
          <textarea ref={taRef} rows={1} value={draft} autoFocus aria-label="Message" onChange={(e) => { setDraft(e.target.value); setCaret(e.target.selectionStart); }} onSelect={(e) => setCaret(e.target.selectionStart)} onKeyDown={key}
            onPaste={(e) => { if (e.clipboardData?.files?.length) { e.preventDefault(); onAddFiles(e.clipboardData.files); } }}
            placeholder={v.dictating ? (v.state === "starting" ? "Starting the microphone" : v.state === "writing" ? "Writing that down" : "Listening. Say something") : busy ? "Add to this while it works" : prefs.model && info.models?.length ? `Message ${modelName()}` : "Message"}
            className="block w-full resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-zinc-500" />
          <div className="mt-1 flex items-center gap-1">
            <input ref={pickRef} type="file" multiple hidden onChange={(e) => { onAddFiles(e.target.files); e.target.value = ""; }} />
            <button onClick={() => pickRef.current?.click()} aria-label="Attach files" title="Attach files (or drop them anywhere)" className={`${CHIP} ${QUIET} px-2`}><Paperclip size={16} /></button>
            <Menu up label={`Thinking: ${effort}`} title="How much the model thinks before answering" className={`${CHIP} ${QUIET}`} button={<><Brain size={14} /> <span className="chip-label">{effort}</span> <ChevronDown size={12} /></>}>
              {(close) => EFFORT.map(([v, l, h]) => <MenuItem key={v} title={l} hint={h} on={prefs.effort === v} icon={prefs.effort === v ? Check : Brain} onClick={() => { setPrefs({ effort: v }); close(); }} />)}
            </Menu>
            <button onClick={() => setPrefs({ tools: !prefs.tools })} aria-pressed={prefs.tools} title={prefs.tools ? "The model can work with files" + (commands ? " and run commands" : "") : "The model can only talk"}
              className={`${CHIP} ${prefs.tools ? "bg-accent-50 text-accent-700 dark:bg-accent-950/60 dark:text-accent-300" : QUIET}`}><Wrench size={14} /> <span className="chip-label">Tools {prefs.tools ? "on" : "off"}</span></button>
            {prefs.tools && commands && (
              <button onClick={() => setPrefs({ autoRun: !prefs.autoRun })} aria-pressed={turbo} title={turbo ? "Commands run without asking. Click to be asked before each one." : "Turbo: run commands without asking each time"}
                className={`${CHIP} ${turbo ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300" : QUIET}`}><Zap size={14} fill={turbo ? "currentColor" : "none"} /> <span className="chip-label">Turbo {turbo ? "on" : "off"}</span></button>
            )}
            <span className="flex-1" />
            <Meter used={used} max={info.context} />
            {info.voice && <button onClick={onDictate} aria-pressed={v.dictating} aria-label={v.dictating ? "Stop dictating" : "Dictate"} title={v.dictating ? "Stop dictating" : "Dictate: say it instead of typing it"}
              className={`${CHIP} px-2 ${v.dictating ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300" : QUIET}`}>{v.dictating && v.state === "writing" ? <Loader2 size={16} className="animate-spin" /> : <Mic size={16} className={v.state === "hearing" ? "animate-pulse" : ""} />}</button>}
            {info.voice && !busy && !canSend && !uploading ? (
              <button onClick={onVoice} aria-label="Voice mode" title="Voice mode: talk with the model" className="grid h-8 w-8 place-items-center rounded-lg bg-accent-600 text-white transition hover:bg-accent-700"><AudioLines size={17} /></button>
            ) : (!busy || canSend) && (
              <button onClick={onSend} disabled={!canSend} aria-label={uploading ? "Uploading" : "Send"} title={uploading ? "Uploading" : busy ? "Send now: the model reads it right away" : "Send"}
                className="grid h-8 w-8 place-items-center rounded-lg bg-accent-600 text-white transition hover:bg-accent-700 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"><ArrowUp size={17} /></button>
            )}
            {busy && <button onClick={onStop} aria-label="Stop" title="Stop (Esc)" className="grid h-8 w-8 place-items-center rounded-lg bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"><Square size={13} fill="currentColor" /></button>}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
