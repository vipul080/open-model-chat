// Voice: talk to the model and hear its answers, or dictate into the message box. Your voice goes to this app on
// your own computer and nowhere else; answers are read by voices installed on it.
import { useSyncExternalStore } from "react";
import { S, newId, send, session, setPrefs, steer, toast } from "./store.js";
import { splitThink } from "./history.js";
import { Ear, speakable, toWav, voiceOf } from "./speech.js";

// state: off | starting | listening | hearing | writing | thinking | asking | speaking | paused
export const V = { open: false, state: "off", heard: "", saying: "", error: "", dictating: false, languages: null, reading: "", installing: "" };
const listeners = new Set();
let version = 0;
const set = (p) => { Object.assign(V, p); version++; listeners.forEach((f) => f()); };
export function useVoice() { useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => version); return V; }

const SPOKEN = "\n\n[The user said this out loud and your answer will be read out loud. Names and file names may have been misheard, so go by what makes sense. Answer in a few short, plain sentences, like in a conversation: no lists, tables or headings. Put code in files or code blocks; it won't be read out.]";
const IDLE = 90; // seconds of silence after which the microphone is turned off

// ---- languages
export async function loadLanguages() {
  try { const j = await (await fetch("/api/voice")).json(); set({ languages: (j.languages || []).sort((a, b) => b.ready - a.ready || a.name.localeCompare(b.name)), error: j.error || "" }); }
  catch { set({ languages: [] }); }
}
export async function installLanguage(lang) {
  set({ installing: lang });
  let error = "";
  try { error = (await (await fetch(`/api/voice?install=1&lang=${lang}`, { method: "POST" })).json()).error || ""; } catch { error = "The download stopped. Check your internet connection and try again."; }
  await loadLanguages(); set({ installing: "" });
  return error;
}

// The first time: your browser's language if the Mac already has it, or the nearest one it has.
async function chooseLanguage() {
  if (S.prefs.voiceLang) return;
  await loadLanguages();
  const ready = (V.languages || []).filter((l) => l.ready).map((l) => l.id), here = (navigator.language || "en-US").replace("-", "_");
  const india = /Kolkata|Calcutta/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) && here.startsWith("en") ? "en_IN" : here;
  const lang = [india, here].find((l) => ready.includes(l)) || ready.find((l) => l.slice(0, 2) === here.slice(0, 2)) || ready[0];
  if (!lang) throw new Error(V.error || "No language is ready yet. Choose one in Settings, under Voice.");
  setPrefs({ voiceLang: lang });
}

// ---- microphone
const WORKLET = `registerProcessor("mic", class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
  process([[ch]]) {
    if (ch) for (let i = 0; i < ch.length; i++) { this.b[this.n++] = ch[i]; if (this.n === 1024) { this.port.postMessage(this.b.slice()); this.n = 0; } }
    return true;
  } })`;
let mic = null, turn = 0, onLevel = null;
export const watchLevel = (f) => { onLevel = f; return () => { onLevel = null; }; };

async function openMic() {
  if (mic) return mic;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the microphone here. Open the app at 127.0.0.1 or localhost.");
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  catch (e) {
    throw new Error(e.name === "NotFoundError" ? "No microphone was found." : e.name === "NotReadableError" ? "The microphone is being used by another app, or macOS is blocking it for this browser."
      : "The microphone is blocked. Allow it for this page in your browser, and for your browser in System Settings > Privacy & Security > Microphone.");
  }
  let ctx;
  try {
    ctx = new AudioContext();
    const src = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await ctx.audioWorklet.addModule(src); URL.revokeObjectURL(src);
    const node = new AudioWorkletNode(ctx, "mic", { numberOfOutputs: 1 });
    ctx.createMediaStreamSource(stream).connect(node); node.connect(ctx.destination); // stays silent: it writes no output
    await Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(no, 4000))]); // never answers if the computer has no sound output
    mic = { stream, ctx, node, ear: new Ear(ctx.sampleRate), on: null };
    node.port.onmessage = ({ data }) => mic?.on?.(data);
    return mic;
  } catch { stream.getTracks().forEach((t) => t.stop()); ctx?.close(); throw new Error("The microphone couldn't be started."); }
}
function closeMic() {
  if (mic) { mic.on = null; mic.stream.getTracks().forEach((t) => t.stop()); mic.ctx.close(); mic = null; }
  onLevel?.(0);
}

// Waits for one thing to be said and gives back its text. Resolves to null if something else happened first.
let finish = null;
async function hear(my, patient = IDLE) {
  await chooseLanguage();
  const m = await openMic();
  if (my !== turn) { if (!V.open && !V.dictating) closeMic(); return null; }
  m.ear.reset(); set({ state: "listening", error: "" });
  let quiet = 0;
  const frames = await new Promise((done) => {
    const over = (x) => { m.on = null; finish = null; onLevel?.(0); done(x); };
    finish = (x) => over(x === undefined ? m.ear.end() : x);
    m.on = (f) => {
      const r = m.ear.feed(f);
      onLevel?.(Math.min(1, m.ear.level * 9));
      if (r === "start") set({ state: "hearing" });
      else if (r === "nothing") set({ state: "listening" });
      else if (r) return over(r);
      quiet = m.ear.talking ? 0 : quiet + f.length / m.ctx.sampleRate;
      if (quiet > patient) over("idle");
    };
  });
  if (my !== turn || frames === null) return null;
  if (frames === "idle") return frames;
  if (frames === "nothing") return "";
  set({ state: "writing" });
  let j;
  try {
    const r = await fetch("/api/voice?lang=" + encodeURIComponent(S.prefs.voiceLang), { method: "POST", headers: { "Content-Type": "audio/wav" }, body: toWav(frames, m.ctx.sampleRate) });
    j = await r.json();
  } catch { j = { error: "Can't reach the app. Check that it's running." }; }
  if (my !== turn) return null;
  if (j.error) throw new Error(j.error);
  return j.text || "";
}

// ---- saying things
const synth = window.speechSynthesis;
let queue = new Set(), after = null, stuck = 0, told = false;
function speak(text) {
  const all = synth.getVoices(), u = new SpeechSynthesisUtterance(text), v = voiceOf(all, text, S.prefs.voiceLang, S.prefs.voice);
  if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = S.prefs.voiceRate;
  const gone = () => { if (!queue.delete(u)) return; if (!queue.size) set({ saying: "" }); after?.(); };
  const asked = Date.now(); let began = false;
  u.onstart = () => { began = true; if (queue.has(u)) { set({ saying: text }); after?.(); } };
  u.onerror = gone;
  u.onend = () => { // over at once without a sound: this browser only pretends
    if (!began && !told && queue.has(u) && Date.now() - asked < 300) { told = true; toast("This browser can't read out loud. Open the app in Firefox, Chrome, Edge or Safari to hear answers."); }
    gone();
  };
  queue.add(u); synth.speak(u); // the set also keeps the browser from forgetting it before it has ended
}
export function hush() { queue = new Set(); synth?.cancel(); set({ saying: "", reading: "" }); }
setInterval(() => { // some browsers now and then never say that a sentence has ended
  if (!queue.size || synth.speaking || synth.pending) { stuck = 0; return; }
  if (++stuck > 2) { stuck = 0; queue = new Set(); set({ saying: "" }); after?.(); }
}, 1000);

// The button under an answer.
export function readAloud(text, id) {
  const was = V.reading; hush();
  if (was === id) return;
  const { say } = speakable(text, true); if (!say.length) return;
  set({ reading: id }); after = () => { if (!queue.size) set({ reading: "" }); };
  say.forEach(speak);
}
export function tryVoice() { hush(); after = null; speak(/^hi/.test(S.prefs.voiceLang) ? "नमस्ते, मेरी आवाज़ ऐसी है।" : "Hi, this is how I sound."); }

// ---- a conversation
let track = null; // the answer being read: {id, from: first message, n: answers read, at: how far into the next, quiet}
const answers = (s) => s.msgs.slice(track.from).filter((m) => m.role === "assistant").map((m) => splitThink(m.content || "")[1].trim()).filter(Boolean);

// Called whenever the chat changes: reads what is new, and listens again when the answer is over.
export function watch() {
  if (!V.open || !track) return;
  const s = S.sessions.get(track.id); if (!s) { track = null; return pause(); }
  const done = answers(s), live = s.busy ? splitThink(s.live?.content || "")[1].trimStart() : "";
  if (track.old && !live.startsWith(track.old)) track.old = ""; // the answer you talked over has ended
  const texts = live && !track.old ? [...done, live] : done;
  for (; track.n < texts.length; track.n++, track.at = 0) {
    const final = track.n < done.length, { say, used } = speakable(texts[track.n].slice(track.at), final);
    track.at += used;
    if (!track.quiet) say.forEach(speak);
    if (!final) break;
  }
  if (track.quiet) return;
  const asking = !!s.live?.approval;
  if (asking && track.asked !== s.live.approval.id) { track.asked = s.live.approval.id; speak("I need your OK to run a command."); }
  const wait = s.busy || s.later.length || s.pending.length;
  const state = asking ? "asking" : queue.size ? "speaking" : wait ? "thinking" : "";
  if (state) { if (V.state !== state) set({ state }); return; }
  const problem = s.msgs.slice(track.from).find((m) => m.role === "error");
  track = null;
  if (problem) return pause(problem.content);
  listen();
}
function pause(error = "") { turn++; finish?.(null); closeMic(); set({ state: "paused", error }); }

async function listen() {
  const my = ++turn;
  finish?.(null);
  if (!mic) set({ state: "starting", error: "" });
  try {
    for (;;) {
      const text = await hear(my);
      if (text === null) return;
      if (text === "idle") return pause();
      if (!text) continue;
      const s = session();
      track = { id: s.id, from: s.msgs.length, n: 0, at: 0, old: s.busy ? splitThink(s.live?.content || "")[1].trimStart() : "" };
      after = watch;
      set({ heard: text, state: "thinking" });
      if (s.busy) steer(s, { id: newId(), content: text + SPOKEN, text, files: [] });
      else send(s, { role: "user", content: text + SPOKEN, _text: text });
      return;
    }
  } catch (e) { if (my === turn) pause(e.message); }
}
export function openVoice() { stopDictating(); hush(); track = null; after = watch; set({ open: true, heard: "", error: "", state: "starting" }); listen(); }
export function closeVoice() { turn++; finish?.(null); track = null; after = null; hush(); closeMic(); set({ open: false, state: "off", heard: "", error: "" }); }
// The orb: stop talking and listen, or send what I said so far, or wake up.
export function tap() {
  if (V.state === "hearing") return finish?.();
  if (V.state === "listening") return pause();
  if (V.state === "starting" || V.state === "writing") return;
  if (track) track.quiet = true;
  hush(); listen();
}

// ---- dictation: every pause adds what you said to the message box
export async function dictate(add) {
  if (V.dictating) return stopDictating(true);
  const my = ++turn; hush();
  set({ dictating: true, state: "starting", error: "" });
  let error = "";
  try {
    for (;;) {
      const text = await hear(my, 30);
      if (text === null || text === "idle") break;
      if (text) add(text);
      if (my !== turn || V.last) break;
    }
  } catch (e) { error = e.message; }
  if (my === turn) { closeMic(); set({ dictating: false, last: false, state: "off" }); }
  return error;
}
export function stopDictating(keep) {
  if (!V.dictating) return;
  if (keep && V.state === "hearing") { V.last = true; return finish?.(); } // write down what was said, then stop
  if (keep && V.state === "writing") { V.last = true; return; }
  turn++; finish?.(null); closeMic(); set({ dictating: false, last: false, state: "off" });
}
window.addEventListener("pagehide", () => { synth?.cancel(); closeMic(); });
