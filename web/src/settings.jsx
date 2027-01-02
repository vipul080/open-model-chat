import React, { useEffect, useRef, useState } from "react";
import { Download, Plus, Trash2, X } from "lucide-react";
import { S, checkNow, removeAll, setPrefs, toast, useStore } from "./store.js";
import { Orb } from "./orb.jsx";
import { VoiceSettings } from "./voicemode.jsx";
import { ServerPicker } from "./servers.jsx";
import { Toasts, keyName } from "./ui.jsx";
import { VERSION, lookForNews } from "./news.js";

const field = "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950";
const btn = "flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800";

function Switch({ on, set, title, hint, disabled }) {
  return (
    <label className="flex cursor-pointer items-center gap-4 py-1.5">
      <span className="flex-1"><span className="block text-sm">{title}</span>{hint && <span className="block text-xs text-zinc-500">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} className="peer sr-only" />
      <span className="relative h-5 w-9 shrink-0 rounded-full bg-zinc-300 transition after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition peer-checked:bg-accent-600 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-accent-400 dark:bg-zinc-700" />
    </label>
  );
}
const LOOKS = [["aurora", "Aurora"], ["ember", "Ember"], ["nebula", "Nebula"], ["rose", "Rose"], ["mono", "Mono"]];
const Section = ({ title, children }) => <section className="border-t border-zinc-200 px-6 py-4 first:border-0 dark:border-zinc-800"><h3 className="mb-2 font-display text-[15px] font-semibold">{title}</h3>{children}</section>;

export function SettingsBox({ prefs, info, onClose, onExportAll }) {
  const box = useRef(null);
  const [sure, setSure] = useState(false), [free, setFree] = useState(false);
  useStore();
  const access = async (full) => {
    setFree(false);
    try {
      const r = await (await fetch("/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ full }) })).json();
      if (r.error) toast(r.error); else await checkNow();
    } catch { toast("Can't reach the app."); }
  };
  useEffect(() => { box.current.showModal(); }, []);
  const notify = async (on) => {
    if (on && Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted")
      return toast("Notifications are blocked for this page. Allow them in your browser's site settings, then try again.");
    setPrefs({ notify: on });
  };
  const prompts = prefs.prompts, setPrompt = (i, p) => setPrefs({ prompts: prompts.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  const temp = prefs.temperature;
  return (
    <dialog ref={box} aria-label="Settings" onClose={onClose} onMouseDown={(e) => { if (e.target === box.current) onClose(); }}
      className="m-auto max-h-[86vh] w-[min(620px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
      <Toasts list={S.toasts} />
      <div className="flex max-h-[86vh] flex-col">
        <div className="flex items-center border-b border-zinc-200 px-6 py-3.5 dark:border-zinc-800">
          <h2 className="flex-1 font-display text-lg font-semibold">Settings</h2>
          <button onClick={onClose} aria-label="Close settings" className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X size={17} /></button>
        </div>
        <div className="overflow-y-auto">
          <Section title="Look and feel">
            <div className="mb-2 flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800" role="radiogroup" aria-label="Theme">
              {[["system", "Match my computer"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => (
                <button key={v} role="radio" aria-checked={prefs.theme === v} onClick={() => setPrefs({ theme: v })}
                  className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium ${prefs.theme === v ? "bg-white shadow-sm dark:bg-zinc-950" : "text-zinc-500 dark:text-zinc-400"}`}>{l}</button>
              ))}
            </div>
            <div className="mb-2 grid grid-cols-5 gap-1" role="radiogroup" aria-label="Colour">
              {LOOKS.map(([v, l]) => (
                <button key={v} role="radio" aria-checked={prefs.look === v} data-look={v} onClick={() => setPrefs({ look: v })}
                  className={`look flex flex-col items-center gap-2 rounded-xl border py-3 text-xs font-medium ${prefs.look === v ? "border-accent-500 bg-accent-500/10" : "border-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}><Orb size={30} />{l}</button>
              ))}
            </div>
            <Switch title="Moving effects" hint="The swirl and the light around the message box while the model works" on={prefs.motion} set={(v) => setPrefs({ motion: v })} />
            <Switch title="Enter sends the message" hint={prefs.enterSends ? "Shift+Enter starts a new line" : `Enter starts a new line, ${keyName("Enter")} sends`} on={prefs.enterSends} set={(v) => setPrefs({ enterSends: v })} />
            {typeof Notification !== "undefined" && <Switch title="Notify me when a reply is ready" hint="Or when the model needs your OK, while you're in another window" on={prefs.notify && Notification.permission === "granted"} set={notify} />}
          </Section>
          {info.can_free && <Section title="What the model may do">
            <Switch title="Full computer access" hint={info.full_access ? "It can open and change files anywhere on this computer" : "Now it can only open and change files in its workspace folder"} on={info.full_access} set={(v) => (v ? setFree(true) : access(false))} />
            {free && !info.full_access && <div role="alert" className="mb-2 rounded-xl bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">The model can then change or overwrite any file of yours, also by mistake. Keep a backup of what matters.
              <div className="mt-2 flex gap-2"><button onClick={() => access(true)} className="rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700">Turn on</button><button onClick={() => setFree(false)} className={btn}>Not now</button></div></div>}
            <Switch title="Turbo" hint={prefs.autoRun ? "Commands run without asking you" : "It asks you before each command"} on={!!prefs.autoRun} set={(v) => setPrefs({ autoRun: v })} />
            <p className="mt-1 text-xs text-zinc-500">Replies and the number of steps have no limit. The Stop button always works.</p>
          </Section>}
          {info.servers && <Section title={info.engine ? "Another model program" : "Where the model runs"}>{info.engine && <p className="mb-2.5 text-xs text-zinc-500">Models you download here run inside this app. You can also use one that runs in Ollama, LM Studio or on a server.</p>}<ServerPicker /></Section>}
          <Section title="How the model answers">
            <label className="block text-sm" htmlFor="own">Your instructions</label>
            <p className="mb-1.5 text-xs text-zinc-500">Added to every chat, for example what you work on or how you like answers.</p>
            <textarea id="own" rows={4} maxLength={20000} value={prefs.instructions} onChange={(e) => setPrefs({ instructions: e.target.value })} placeholder="Keep answers short. I use Blender 5 and Python." className={field + " resize-y"} />
            <div className="mt-3"><Switch title="Set the creativity myself" hint={temp == null ? "The model server's own setting is used" : `Temperature ${temp.toFixed(1)}: lower is steadier, higher is more varied`} on={temp != null} set={(v) => setPrefs({ temperature: v ? 0.7 : null })} /></div>
            {temp != null && <input type="range" min="0" max="1.5" step="0.1" value={temp} aria-label="Temperature" onChange={(e) => setPrefs({ temperature: Number(e.target.value) })} className="w-full accent-accent-600" />}
          </Section>
          {"speechSynthesis" in window && <Section title="Voice"><VoiceSettings canTalk={!!info.voice} /></Section>}
          <Section title="Saved prompts">
            <p className="mb-2 text-xs text-zinc-500">Type / in an empty message box to use one.</p>
            {prompts.map((p, i) => (
              <div key={i} className="mb-2 flex items-start gap-2">
                <div className="flex-1 space-y-1.5">
                  <input value={p.name} aria-label="Prompt name" placeholder="Name" maxLength={60} onChange={(e) => setPrompt(i, { name: e.target.value })} className={field} />
                  <textarea rows={2} value={p.text} aria-label="Prompt text" placeholder="What it should say" onChange={(e) => setPrompt(i, { text: e.target.value })} className={field + " resize-y"} />
                </div>
                <button onClick={() => setPrefs({ prompts: prompts.filter((_, k) => k !== i) })} aria-label={`Delete ${p.name || "this prompt"}`} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><Trash2 size={15} /></button>
              </div>
            ))}
            <button onClick={() => setPrefs({ prompts: [...prompts, { name: "", text: "" }] })} className={btn}><Plus size={13} /> Add a prompt</button>
          </Section>
          <Section title="Your chats">
            <p className="mb-2.5 text-xs text-zinc-500">Chats are kept in this browser only. Save a copy before clearing browser data or moving to another computer.</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={onExportAll} disabled={!S.chats.length} className={btn}><Download size={13} /> Export all ({S.chats.length})</button>
              {sure
                ? <><button onClick={() => { setSure(false); removeAll(); }} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500">Delete all {S.chats.length} for good</button><button onClick={() => setSure(false)} className={btn}>Keep them</button></>
                : <button onClick={() => setSure(true)} disabled={!S.chats.length} className={btn + " text-rose-600 dark:text-rose-400"}><Trash2 size={13} /> Delete all chats</button>}
            </div>
          </Section>
          {info.app && <Section title="This app">
            <Switch title="Tell me about new versions" hint={`You have version ${VERSION}. The app asks GitHub a few times a day, and sends nothing about you`} on={prefs.news !== false} set={(v) => { setPrefs({ news: v }); if (v) lookForNews(); }} />
          </Section>}
          <Section title="Keyboard">
            <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
              {[["Search chats", keyName("K")], ["New chat", keyName("O", true)], ["Show or hide the chat list", keyName("B")], ["Stop the reply", "Esc"], ["Use a saved prompt", "/"], ["Mention a file", "@"], ["Edit your last message", "↑ in an empty box"]].map(([a, b]) => (
                <React.Fragment key={a}><dt className="text-zinc-600 dark:text-zinc-400">{a}</dt><dd><kbd className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">{b}</kbd></dd></React.Fragment>
              ))}
            </dl>
          </Section>
        </div>
      </div>
    </dialog>
  );
}
