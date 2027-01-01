// Pure parts of voice: noticing when someone talks, making a recording, and turning an answer into sentences to say.

// Listens to small pieces of sound. feed() returns "start" when someone begins to talk, the recording when they
// stop, and null otherwise. It learns how loud the room is, so a fan or a street doesn't count as talking.
export class Ear {
  constructor(rate, { silence = 1.1, longest = 90 } = {}) { Object.assign(this, { rate, silence, longest, floor: 0.004, recent: [] }); this.reset(); }
  reset() { this.talking = false; this.pre = []; this.frames = []; this.loud = 0; this.quiet = 0; this.time = 0; this.voiced = 0; }
  feed(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length), dt = frame.length / this.rate;
    this.level = rms;
    this.recent.push(rms); if (this.recent.length * dt > 1.5) this.recent.shift();
    const low = Math.min(...this.recent);
    if (this.recent.length * dt > 1.3) this.floor = this.talking ? Math.max(this.floor, low) : low;
    const loud = rms > Math.max(0.008, Math.min(0.08, this.floor * 3));
    if (!this.talking) {
      this.pre.push(frame); if (this.pre.length * dt > 0.5) this.pre.shift();
      if (loud) { this.loud += dt; this.quiet = 0; } else if ((this.quiet += dt) > 0.12) this.loud = 0;
      if (this.loud < 0.1) return null;
      this.talking = true; this.frames = this.pre; this.pre = []; this.quiet = 0; this.time = 0; this.voiced = this.loud;
      return "start";
    }
    this.frames.push(frame); this.time += dt;
    if (loud) { this.quiet = 0; this.voiced += dt; } else this.quiet += dt;
    return this.quiet >= this.silence || this.time >= this.longest ? this.end() : null;
  }
  // What was said so far, or null if it was only a click or a cough.
  end() {
    const said = this.talking && this.voiced >= 0.2 ? this.frames : null;
    this.reset();
    return said || "nothing";
  }
}

// A mono WAV file from pieces of sound. Made smaller it was understood a little less well, so it keeps its rate.
export function toWav(frames, rate) {
  const n = frames.reduce((a, f) => a + f.length, 0), v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  let at = 44;
  for (const f of frames) for (const x of f) { v.setInt16(at, Math.max(-1, Math.min(1, x)) * 32767, true); at += 2; }
  return v.buffer;
}

const plain = (t) => t
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "a link")
  .replace(/\$\$[^$]*\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, " a formula ").replace(/<[^>\n]{1,200}>/g, " ")
  .replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?)+/, "").replace(/[*~`]+/g, "").replace(/(^|\s)_+|_+(?=\s|[.,!?]|$)/g, "$1")
  .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/\s+/g, " ").trim();

// The parts of an answer that can be said now, and how far that got. Code and tables are left for the screen.
export function speakable(text, final = false) {
  const say = [];
  let at = 0;
  const line = (from) => { const e = text.indexOf("\n", from); return e < 0 ? text.length : e + 1; };
  while (at < text.length) {
    const start = at === 0 || text[at - 1] === "\n", rest = text.slice(at);
    if (start) {
      const fence = /^[ \t]*(`{3,}|~{3,})/.exec(rest);
      if (fence) {
        const close = new RegExp("\\n[ \\t]*" + (fence[1][0] === "`" ? "`" : "~") + `{${fence[1].length},}[ \\t]*(?=\\n|$)`).exec(rest.slice(fence[0].length));
        if (!close && !final) break;
        say.push("The code is on the screen.");
        at = close ? line(at + fence[0].length + close.index + 1) : text.length;
        continue;
      }
      if (/^[ \t]*(`{1,2}|~{1,2})?$/.test(rest) && !final) break; // could still become a code block
      if (/^[ \t]*\|/.test(rest) || /^[ \t]*([-*_][ \t]*){3,}(\n|$)/.test(rest)) {
        if (rest.indexOf("\n") < 0 && !final) break;
        at = line(at); continue;
      }
    }
    const end = /(?<!^\s*\d{1,3}|\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Dr))[.!?…]["')\]*_]*(?=\s)|।|\n/.exec(rest);
    if (!end && !final) break;
    const to = end ? at + end.index + end[0].length : text.length, s = plain(text.slice(at, to));
    if (/[\p{L}\p{N}]/u.test(s)) say.push(s);
    at = to;
  }
  return { say, used: at };
}

const TOYS = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Wobble|Fred|Good News|Jester|Junior|Kathy|Organ|Ralph|Superstar|Trinoids|Whisper|Zarvox|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/;
const norm = (l) => (l || "").replace("_", "-").toLowerCase();
// Voices that run on this computer, best first for a language. Some browsers also list voices that send the text away.
export function voicesFor(all, lang) {
  const l = norm(lang).replace(/^mul-/, "en-"), base = l.split("-")[0];
  const score = (v) => (norm(v.lang) === l ? 4 : 0) + (/premium/i.test(v.name) ? 3 : /enhanced|siri/i.test(v.name) ? 2 : 0) + (v.default ? 1 : 0);
  return all.filter((v) => v.localService && norm(v.lang).split("-")[0] === base && !TOYS.test(v.name)).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
}
// Hindi inside an English answer needs a Hindi voice.
export const voiceOf = (all, text, lang, chosen) => {
  if (/[\u0900-\u097F]/.test(text)) return voicesFor(all, "hi-IN")[0];
  return all.find((v) => v.voiceURI === chosen && v.localService) || voicesFor(all, norm(lang).startsWith("hi") ? "en-IN" : lang)[0] || voicesFor(all, "en-US")[0];
};
