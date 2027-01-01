import React, { useEffect, useRef, useState } from "react";
import { Download, Loader2, Settings, Volume2, X } from "lucide-react";
import { S, decide, setPrefs } from "./store.js";
import { V, closeVoice, installLanguage, loadLanguages, tap, tryVoice, useVoice, watch, watchLevel } from "./voice.js";
import { voicesFor } from "./speech.js";
import { ApprovalCard } from "./messages.jsx";
import { Orb } from "./orb.jsx";

const SAYS = { starting: "Starting the microphone", listening: "Listening", hearing: "Listening", writing: "Writing that down", thinking: "Thinking", asking: "It needs your OK", speaking: "", paused: "Microphone off" };
const HINT = { listening: "Just talk. Tap the orb to turn the microphone off.", hearing: "Pause when you're done, or tap the orb.", thinking: "Tap the orb to add something.", speaking: "Tap the orb to interrupt.", paused: "Tap the orb to talk." };

// The whole screen: the orb moves with your voice, and with the model's.
export function VoiceMode({ s, onSettings }) {
  const v = useVoice(), orb = useRef(null), box = useRef(null);
  useEffect(() => { watch(); });
  useEffect(() => watchLevel((l) => orb.current?.style.setProperty("--lv", l.toFixed(3))), []);
  useEffect(() => { box.current?.focus(); }, []);
  const ask = s.live?.approval, status = v.state === "thinking" && s.live?.status ? s.live.status.replace(/…$/, "") : SAYS[v.state];
  const icon = "grid h-12 w-12 place-items-center rounded-full border border-zinc-200 bg-white/80 text-zinc-600 backdrop-blur-sm transition hover:border-accent-400 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:text-white";
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label="Voice mode" tabIndex={-1} className="fixed inset-0 z-40 flex flex-col items-center overflow-hidden bg-zinc-50 text-zinc-900 outline-none dark:bg-zinc-950 dark:text-zinc-100">
      <div className="sky sky-on sky-voice"><div className="aurora" /><div className="stars" /><div className="horizon" /></div>
      <div className="relative z-10 flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto overflow-x-hidden">
      <div className="my-auto flex w-full max-w-2xl flex-col items-center gap-14 px-6 pb-2 pt-14">
        <button ref={orb} onClick={tap} aria-label={v.state === "paused" ? "Talk" : v.state === "speaking" ? "Interrupt" : "Orb"} className={`voice-orb voice-${v.state}`}>
          <span className="halo" /><span className="halo halo-2" />
          <Orb size={176} live={["hearing", "writing", "thinking", "speaking"].includes(v.state)} className="orb-calm" />
        </button>
        <div aria-live="polite" className="min-h-[7.5rem] w-full text-center">
          {v.error ? <p className="mx-auto max-w-md text-[15px] text-rose-700 dark:text-rose-300">{v.error}</p>
            : v.state === "speaking" && v.saying ? <p key={v.saying} className="rise mx-auto line-clamp-4 max-w-xl text-xl leading-relaxed">{v.saying}</p>
            : <p className="font-display text-2xl font-medium">{status}</p>}
          {!ask && <p className="mt-2 text-sm text-zinc-500">{HINT[v.state]}</p>}
          {v.heard && ["thinking", "speaking", "asking", "writing"].includes(v.state) && <p className="mx-auto mt-4 line-clamp-2 max-w-md text-sm text-zinc-500">You: {v.heard}</p>}
        </div>
        {ask && <div className="-ml-11 w-[calc(100%+2.75rem)] text-left"><ApprovalCard ev={ask} onDecide={(a, b) => decide(s, a, b)} /></div>}
      </div>
      </div>
      <div className="relative z-10 flex items-center gap-4 pb-10 pt-6">
        <button onClick={onSettings} aria-label="Voice settings" title="Language and voice" className={icon}><Settings size={19} /></button>
        <button onClick={closeVoice} className="flex h-12 items-center gap-2 rounded-full bg-zinc-900 px-6 text-sm font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"><X size={17} /> End</button>
      </div>
    </div>
  );
}

const field = "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950";
const btn = "flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800";

// In Settings: which language you speak, and which voice answers.
export function VoiceSettings({ canTalk }) {
  const v = useVoice(), { prefs } = S, [all, setAll] = useState(() => window.speechSynthesis?.getVoices() || []), [problem, setProblem] = useState("");
  useEffect(() => { if (canTalk && !v.languages) loadLanguages(); }, []);
  useEffect(() => { const sy = window.speechSynthesis, f = () => setAll(sy.getVoices()); sy?.addEventListener?.("voiceschanged", f); return () => sy?.removeEventListener?.("voiceschanged", f); }, []);
  const langs = v.languages || [], lang = langs.find((l) => l.id === prefs.voiceLang), voices = voicesFor(all, prefs.voiceLang || navigator.language);
  const mine = voices.some((x) => x.voiceURI === prefs.voice) ? prefs.voice : "";
  return (
    <div className="space-y-3">
      {canTalk ? (
        <div>
          <label htmlFor="vlang" className="mb-1 block text-sm">Language you speak</label>
          <div className="flex gap-2">
            <select id="vlang" value={prefs.voiceLang} onChange={(e) => { setProblem(""); setPrefs({ voiceLang: e.target.value, voice: "" }); }} className={field}>
              {!lang && <option value={prefs.voiceLang}>{v.languages ? "Choose a language" : "Loading"}</option>}
              {langs.map((l) => <option key={l.id} value={l.id}>{l.name}{l.ready ? "" : " (needs a download)"}</option>)}
            </select>
            {lang && !lang.ready && <button onClick={async () => setProblem(await installLanguage(lang.id))} disabled={!!v.installing} className={btn}>{v.installing ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} {v.installing ? "Downloading" : "Download from Apple"}</button>}
          </div>
          <p className={`mt-1 text-xs ${problem ? "text-rose-600 dark:text-rose-400" : "text-zinc-500"}`}>{problem || "Speech is turned into text on this Mac. Recordings are never kept or sent anywhere."}</p>
        </div>
      ) : <p className="text-xs text-zinc-500">Talking needs a Mac with macOS 26 or later and Apple's command line tools. Reading answers out loud works everywhere.</p>}
      <div>
        <label htmlFor="vvoice" className="mb-1 block text-sm">Voice that answers</label>
        <div className="flex gap-2">
          <select id="vvoice" value={mine} onChange={(e) => setPrefs({ voice: e.target.value })} className={field}>
            <option value="">Best one installed{voices[0] ? ` (${voices[0].name})` : ""}</option>
            {voices.map((x) => <option key={x.voiceURI} value={x.voiceURI}>{x.name} · {x.lang}</option>)}
          </select>
          <button onClick={tryVoice} className={btn}><Volume2 size={13} /> Try</button>
        </div>
        <p className="mt-1 text-xs text-zinc-500">For more natural voices on a Mac: System Settings, Accessibility, then the spoken content voices.</p>
      </div>
      <label className="flex items-center gap-4 text-sm">Speed <input type="range" min="0.7" max="1.6" step="0.1" value={prefs.voiceRate} onChange={(e) => setPrefs({ voiceRate: Number(e.target.value) })} className="flex-1 accent-accent-600" /><span className="w-8 text-right tabular-nums text-zinc-500">{prefs.voiceRate.toFixed(1)}×</span></label>
    </div>
  );
}
