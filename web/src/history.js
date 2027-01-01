// Pure helpers for a chat's messages. Fields that start with "_" are for the page only and never go to the model.
export const strip = ({ _br, ...m }) => m;

// Added to a tool result when you took that change back, so the model doesn't think the file still has it.
export const UNDONE = "\n[The user undid this change afterwards, so the file no longer has it.]";

// What the model gets: no errors, no page-only fields, no tool requests without results, no empty replies.
export function forModel(msgs) {
  const out = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === "error") continue;
    const clean = Object.fromEntries(Object.entries(m).filter(([k]) => k[0] !== "_"));
    if (m._change?.undone) clean.content = (m.content || "") + UNDONE;
    if (m.role === "assistant" && m.tool_calls?.length) {
      const have = new Set();
      for (let j = i + 1; j < msgs.length && (msgs[j].role === "tool" || msgs[j].role === "error"); j++) have.add(msgs[j].tool_call_id);
      clean.tool_calls = m.tool_calls.filter((c) => have.has(c.id));
      if (!clean.tool_calls.length) delete clean.tool_calls;
    }
    if (m.role === "assistant" && !clean.tool_calls && !(m.content || "").trim()) continue;
    out.push(clean);
  }
  return out;
}

// Versions. When a message is edited or answered again, everything from it on is kept as a "tail" on the new
// message (_br), so you can go back. Later messages carry their own versions inside their tail.
export function fork(msgs, i, first) {
  const cur = msgs[i], br = cur._br || { i: 0, tails: [null] };
  const tails = [...br.tails];
  tails[br.i] = [strip(cur), ...msgs.slice(i + 1)];
  return [...msgs.slice(0, i), { ...strip(first), _br: { i: tails.length, tails: [...tails, null] } }];
}
export function pick(msgs, i, k) {
  const cur = msgs[i], br = cur._br;
  if (!br || k === br.i || !br.tails[k]) return msgs;
  const tails = [...br.tails], [first, ...rest] = tails[k];
  tails[br.i] = [strip(cur), ...msgs.slice(i + 1)]; tails[k] = null;
  return [...msgs.slice(0, i), { ...first, _br: { i: k, tails } }, ...rest];
}

export function splitThink(c = "") {
  const m = c.match(/^\s*<think>([\s\S]*?)(<\/think>\s*|$)/);
  return m ? [m[1].trim(), c.slice(m[0].length)] : ["", c];
}
export const shown = (m) => m._text ?? m.content ?? "";
export function titleOf(msgs) {
  const first = msgs.find((m) => m.role === "user");
  const line = (first ? shown(first).slice(0, 5000) : "").trim().split("\n").find((l) => l.trim()) || "";
  const t = line.replace(/^[#>*\-\s]+/, "").replace(/\s+/g, " ").trim();
  if (t.length <= 60) return t || "New chat";
  const cut = t.slice(0, 60);
  return (cut.lastIndexOf(" ") > 30 ? cut.slice(0, cut.lastIndexOf(" ")) : cut) + "…";
}

// For display: long runs of tool steps are folded into one group, and each finished turn that changed files
// ends with a list of those changes.
export function grouped(msgs, busy = false, min = 4) {
  const out = [];
  let run = [], changes = [];
  const endTurn = () => { if (changes.length) out.push({ changes, key: "c" + changes[0].i }); changes = []; };
  const flush = () => {
    if (run.filter((x) => x.m.role === "tool").length >= min) out.push({ group: run, key: "g" + run[0].i });
    else out.push(...run);
    run = [];
  };
  msgs.forEach((m, i) => {
    if (m.role === "user" && !String(m.content).startsWith("[The user sent this while you were working.")) { flush(); endTurn(); }
    if (m._change) changes.push({ m, i });
    const quiet = m.role === "tool" || (m.role === "assistant" && !splitThink(m.content || "")[1].trim());
    if (quiet) run.push({ m, i }); else { flush(); out.push({ m, i }); }
  });
  flush();
  if (!busy) endTurn();
  return out;
}

// One row per file, newest name last, with everything that happened to it in order.
export function byFile(changes) {
  const files = new Map();
  for (const x of changes) {
    const c = x.m._change, old = c.kind === "move" ? files.get(c.from) : null;
    const f = files.get(c.path) || old || { list: [] };
    if (old) files.delete(c.from);
    f.path = c.path; f.list.push(x); files.set(c.path, f);
  }
  return [...files.values()].map((f) => {
    const on = f.list.map((x) => x.m._change).filter((c) => !c.undone), sum = (k) => on.reduce((n, c) => n + (c[k] || 0), 0);
    return { ...f, added: sum("added"), removed: sum("removed"), created: !!f.list[0].m._change.created, moved: f.list.find((x) => x.m._change.kind === "move")?.m._change.from,
      undone: !on.length, big: f.list.some((x) => x.m._change.big) };
  });
}

export function findIn(text, q, around = 60) {
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return null;
  const a = Math.max(0, at - around);
  return { before: (a ? "…" : "") + text.slice(a, at), hit: text.slice(at, at + q.length), after: text.slice(at + q.length, at + q.length + around * 2) };
}
