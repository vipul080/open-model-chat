import React, { memo, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Brain, Check, ChevronLeft, ChevronRight, Eye, FileDiff, FilePen, FilePlus2, FileText, FolderPlus, Github, GitBranch, Image as ImageIcon, ListTree, MoveRight,
  NotebookPen, Pencil, Redo2, RefreshCw, ScrollText, Search, Square, Terminal, Undo2, Volume2, VolumeX, Wrench, X,
} from "lucide-react";
import { CopyText, LiveMarkdown, Markdown } from "./markdown.jsx";
import { Orb } from "./orb.jsx";
import { GitHubApproval } from "./github.jsx";
import { readAloud, useVoice } from "./voice.js";
import { byFile, shown, splitThink } from "./history.js";
import { isPicture, pictureUrl } from "./pictures.js";

export const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB`
  : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const TOOL_META = {
  list_folder: { icon: ListTree, label: "Listed folder", fail: "Couldn't list folder" },
  look_at_picture: { icon: Eye, label: "Looked at", fail: "Couldn't look at" },
  read_file: { icon: FileText, label: "Read file", fail: "Couldn't read file" },
  search_files: { icon: Search, label: "Searched files", fail: "Couldn't search" },
  create_folder: { icon: FolderPlus, label: "Created folder", fail: "Couldn't create folder" },
  write_file: { icon: FilePlus2, label: "Wrote file", fail: "Couldn't write file" },
  edit_file: { icon: FilePen, label: "Edited file", fail: "Couldn't edit file" },
  append_file: { icon: FilePen, label: "Added to file", fail: "Couldn't add to file" },
  update_notes: { icon: NotebookPen, label: "Updated its notes", fail: "Couldn't save notes" },
  rename_or_move: { icon: MoveRight, label: "Moved", fail: "Couldn't move" },
  run_command: { icon: Terminal, label: "Ran", fail: "Command failed" },
  command_output: { icon: ScrollText, label: "Checked output", fail: "Couldn't check output" },
  make_image: { icon: ImageIcon, label: "Made a picture", fail: "Couldn't make a picture" },
  github_look: { icon: Github, label: "Looked on GitHub", fail: "Couldn't look on GitHub" },
  github_get: { icon: Github, label: "Got from GitHub", fail: "Couldn't get it from GitHub" },
  github_save: { icon: Github, label: "Saved to GitHub", fail: "Not saved to GitHub" },
  github_post: { icon: Github, label: "Posted on GitHub", fail: "Not posted on GitHub" },
  stop_command: { icon: Square, label: "Stopped", fail: "Couldn't stop" },
};
const ACT = "flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 disabled:opacity-40 dark:hover:bg-zinc-800 dark:hover:text-zinc-300";

// Very long text is folded: drawing millions of characters would freeze the page.
function Long({ text, max }) {
  const [n, setN] = useState(max);
  if (text.length <= n * 1.2) return text;
  return <>{text.slice(0, n)}… <button type="button" onClick={() => setN(n + Math.max(max * 5, 100000))} className="font-semibold underline">Show more ({(text.length - n).toLocaleString()} characters)</button></>;
}

export const Message = memo(function Message({ m, i, busy, last, startEdit, on }) {
  if (m.role === "user") return <UserMessage m={m} i={i} busy={busy} startEdit={startEdit} on={on} />;
  if (m.role === "tool") return <ToolCard m={m} onOpen={on.open} />;
  if (m.role === "error")
    return (
      <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span className="min-w-0 flex-1 break-words">{m.content}</span>
        {last && !busy && <button onClick={() => on.again(i)} className="shrink-0 rounded-lg border border-rose-300 px-2.5 py-1 text-xs font-medium hover:bg-rose-100 dark:border-rose-800 dark:hover:bg-rose-900/40">Try again</button>}
      </div>
    );
  const [thinkTag, body] = splitThink(m.content || "");
  const reasoning = m._reasoning || thinkTag, text = body.trim();
  if (!text && !reasoning && !m._stopped) return null;
  const u = m._usage;
  return (
    <div className="group flex flex-col gap-2">
      {reasoning && <Reasoning text={reasoning} />}
      {(text || m._stopped) && (
        <div className="flex gap-3">
          <Avatar />
          <div className="min-w-0 flex-1 pt-1">
            {text && <div className="prose-chat text-[15px]">{text.length > 200000 ? <div className="whitespace-pre-wrap"><Long text={text} max={50000} /></div> : <Markdown text={text} onPreview={on.preview} />}</div>}
            <div className="-ml-2 mt-1.5 flex flex-wrap items-center gap-0.5">
              {text && <CopyText text={text} className={ACT} />}
              {text && "speechSynthesis" in window && <ReadAloud text={text} />}
              {last && <button onClick={() => on.again(i)} disabled={busy} title="Answer again. This answer is kept as another version." className={ACT}><RefreshCw size={13} /> Try again</button>}
              <span className="px-2 text-xs text-zinc-500">
                {m._stopped ? "Stopped" : u?.completion_tokens ? `${u.tps ? `${Math.round(u.tps)} tokens/s · ` : ""}${u.completion_tokens.toLocaleString()} tokens` : ""}
              </span>
              {text && !m.tool_calls?.length && <button onClick={() => on.branch(i)} disabled={busy} title="Continue from here in a new chat" className={`${ACT} ${last ? "" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"}`}><GitBranch size={13} /> Branch</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

function ReadAloud({ text }) {
  const on = useVoice().reading === text;
  return <button onClick={() => readAloud(text, text)} aria-pressed={on} title={on ? "Stop reading" : "Read this answer out loud"} className={ACT}>{on ? <VolumeX size={13} /> : <Volume2 size={13} />} {on ? "Stop" : "Listen"}</button>;
}

function Thumb({ f, onOpen }) {
  const [gone, setGone] = useState(false);
  return (
    <button onClick={() => onOpen(f.path)} title={f.name} className="overflow-hidden rounded-xl border border-zinc-200 bg-white text-xs text-zinc-500 hover:border-accent-300 dark:border-zinc-700 dark:bg-zinc-900">
      {gone ? <span className="block px-2.5 py-1">{f.name}</span> : <img src={pictureUrl(f.path)} alt={f.name} loading="lazy" onError={() => setGone(true)} className="max-h-56 max-w-full object-contain" />}
    </button>
  );
}

function UserMessage({ m, i, busy, startEdit, on }) {
  const [draft, setDraft] = useState(null);
  const box = useRef(null);
  const editing = draft !== null;
  useEffect(() => { if (startEdit && shown(m).length <= 200000) setDraft(shown(m)); }, [startEdit]);
  const cancel = () => { setDraft(null); on.stopEdit(); };
  useEffect(() => { const t = box.current; if (t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 400) + "px"; } }, [draft]);
  const save = () => { if (draft.trim()) { on.edit(i, draft); setDraft(null); } };
  const br = m._br;
  return (
    <div className="rise group flex justify-end">
      <div className={`flex max-w-[85%] flex-col items-end gap-1 ${editing ? "w-full" : ""}`}>
        {m._files?.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5">
            {m._files.map((f) => isPicture(f.name) ? <Thumb key={f.path} f={f} onOpen={on.open} /> : (
              <button key={f.path} title={f.path} onClick={() => on.open(f.path)}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 hover:border-accent-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                <FileText size={12} className="text-accent-500" /> {f.name} <span className="text-zinc-400">{fmtSize(f.size)}</span>
              </button>
            ))}
          </div>
        )}
        {editing ? (
          <div className="w-full rounded-2xl border border-accent-300 bg-white p-2 dark:border-accent-800 dark:bg-zinc-900">
            <textarea ref={box} autoFocus value={draft} aria-label="Edit your message" onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); cancel(); } if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }}
              className="w-full resize-none bg-transparent px-2 py-1 text-[15px] outline-none" />
            <div className="flex items-center justify-end gap-2 pt-1">
              <span className="mr-auto pl-2 text-xs text-zinc-500">The old version is kept.</span>
              <button onClick={cancel} className={ACT}>Cancel</button>
              <button onClick={save} disabled={busy || !draft.trim()} className="rounded-lg bg-accent-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-40">Send</button>
            </div>
          </div>
        ) : (
          <div className="whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-accent-200 bg-accent-100 px-4 py-2.5 text-[15px] text-accent-950 dark:border-accent-800/70 dark:bg-accent-950/80 dark:text-accent-50 [overflow-wrap:anywhere]"><Long text={shown(m)} max={6000} /></div>
        )}
        {!editing && (
          <div className="flex items-center">
            <div className="flex items-center opacity-0 transition focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
              <CopyText text={shown(m)} className={ACT} />
              <button onClick={() => setDraft(shown(m))} disabled={busy || shown(m).length > 200000} className={ACT}><Pencil size={12} /> Edit</button>
            </div>
            {br && (
              <div className="flex items-center text-xs text-zinc-500">
                <button onClick={() => on.version(i, br.i - 1)} disabled={busy || br.i === 0} aria-label="Previous version" className={ACT}><ChevronLeft size={13} /></button>
                <span className="tabular-nums">{br.i + 1} / {br.tails.length}</span>
                <button onClick={() => on.version(i, br.i + 1)} disabled={busy || br.i === br.tails.length - 1} aria-label="Next version" className={ACT}><ChevronRight size={13} /></button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const StepGroup = memo(function StepGroup({ items, running, on }) {
  const [open, setOpen] = useState(false);
  const tools = items.filter((x) => x.m.role === "tool"), failed = tools.filter((x) => x.m._ok === false).length;
  const seen = open ? items : running ? items.slice(-3) : [];
  return (
    <div className="flex flex-col gap-3">
      <div className="pl-11">
        <button onClick={() => setOpen(!open)} aria-expanded={open}
          className="flex w-full items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800/50">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-accent-50 text-accent-600 dark:bg-accent-950/50 dark:text-accent-400"><Wrench size={14} /></span>
          <span className="font-medium">{running ? "Working" : "Worked"}: {tools.length} steps</span>
          {failed > 0 && <span className="text-xs text-rose-500">{failed} failed</span>}
          <span className="flex-1" /><span className="text-xs text-zinc-500">{open ? "Hide" : "Show all"}</span>
          <ChevronRight size={14} className={`text-zinc-400 transition ${open ? "rotate-90" : ""}`} />
        </button>
      </div>
      {seen.map(({ m, i }) => <Message key={i} m={m} i={i} on={on} />)}
      {items.filter((x) => picture(x.m) && !seen.includes(x)).map(({ m, i }) => <div key={"p" + i} className="pl-11"><MadePicture m={m} onOpen={on.open} /></div>)}
    </div>
  );
});

const Count = ({ c }) => c.added == null && c.removed == null ? null : (
  <span className="shrink-0 font-mono text-xs tabular-nums"><span className="text-emerald-600 dark:text-emerald-400">+{c.added || 0}</span> <span className="text-rose-600 dark:text-rose-400">−{c.removed || 0}</span></span>);

function Diff({ text }) {
  return (
    <pre className="max-h-96 overflow-auto border-t border-zinc-100 bg-zinc-50 py-1 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-950">
      <div className="w-max min-w-full">
        {text.split("\n").map((l, k) => l.startsWith("@@")
          ? <div key={k} className="px-3 py-0.5 text-zinc-400 dark:text-zinc-500">{l.includes("more") ? "The rest is too long to show" : `line ${l.replace(/\D/g, "")}`}</div>
          : <div key={k} className={`px-3 ${l[0] === "+" ? "bg-emerald-100/70 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" : l[0] === "-" ? "bg-rose-100/70 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200" : "text-zinc-500"}`}>{l || " "}</div>)}
      </div>
    </pre>
  );
}

const UNDO = "flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-accent-600 hover:bg-accent-50 disabled:opacity-40 dark:text-accent-400 dark:hover:bg-accent-950/50";
// What a reply did to your files, with a way back.
export const Changes = memo(function Changes({ items, busy, on }) {
  const [open, setOpen] = useState("");
  const files = byFile(items), can = items.filter((x) => x.m._change.id), left = can.filter((x) => !x.m._change.undone);
  const ids = (list, undone) => list.filter((x) => x.m._change.id && !!x.m._change.undone === undone).map((x) => x.m._change.id);
  const Button = ({ list, all }) => {
    const undone = !ids(list, false).length, what = ids(list, undone);
    if (!what.length) return null;
    return <button onClick={() => on.undo(what, undone)} disabled={busy} className={UNDO}>{undone ? <Redo2 size={13} /> : <Undo2 size={13} />} {undone ? "Redo" : "Undo"}{all && files.length > 1 ? " all" : ""}</button>;
  };
  return (
    <section aria-label="Files changed by this reply" className="rise pl-11">
      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2.5 px-3 py-2">
          <FileDiff size={15} className="shrink-0 text-zinc-500" />
          <span className="font-medium">{files.length === 1 ? "1 file changed" : `${files.length} files changed`}</span>
          {left.length > 0 ? <Count c={files.reduce((a, f) => ({ added: a.added + f.added, removed: a.removed + f.removed }), { added: 0, removed: 0 })} /> : can.length > 0 && <span className="text-xs text-zinc-500">undone</span>}
          <span className="flex-1" /><Button list={items} all />
        </div>
        {files.map((f) => {
          const diffs = f.list.filter((x) => x.m._change.diff), show = open === f.path;
          return (
            <div key={f.path} className="border-t border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-1 pr-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                <button onClick={() => setOpen(show ? "" : f.path)} aria-expanded={show} disabled={!diffs.length} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left">
                  <ChevronRight size={13} className={`shrink-0 text-zinc-400 transition ${show ? "rotate-90" : ""} ${diffs.length ? "" : "invisible"}`} />
                  <span title={f.path} className={`truncate font-mono text-xs ${f.undone ? "text-zinc-400 line-through" : ""}`}>{f.path}</span>
                  {f.created && <span className="shrink-0 text-xs text-zinc-500">new</span>}
                  {f.moved && <span title={`was ${f.moved}`} className="shrink-0 truncate text-xs text-zinc-500">moved</span>}
                  {!f.undone && f.list.some((x) => x.m._change.added != null) && <Count c={f} />}
                  {f.big && <span className="shrink-0 text-xs text-zinc-500">too big to undo</span>}
                </button>
                {!f.undone && <button onClick={() => on.open(f.path)} className={UNDO}>Open</button>}
                {files.length > 1 && <Button list={f.list} />}
              </div>
              {show && diffs.map((x) => <Diff key={x.i} text={x.m._change.diff} />)}
            </div>
          );
        })}
      </div>
    </section>
  );
});

export function LiveTurn({ live, since, onDecide, onPreview }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const step = useRef({ what: "", at: 0 });
  if (live.approval) return <ApprovalCard ev={live.approval} onDecide={onDecide} />;
  const [thinkTag, body] = splitThink(live.content || "");
  const reasoning = live.reasoning || thinkTag, writing = body.trim().length > 0;
  // How long this step has taken (the number of lines changing doesn't start it again), and the whole reply when that is longer.
  const label = (live.status || (reasoning ? "Thinking" : "Working")).replace(/…$/, ""), what = label.replace(/ \(\d+ lines\)$/, "").replace(/ step \d+ of \d+$/, "");
  if (step.current.what !== what) step.current = { what, at: step.current.what ? Date.now() : since };
  const secs = (from) => Math.max(0, Math.round((now - from) / 1000)), part = secs(step.current.at), all = secs(since);
  const time = (n) => n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${n % 60}s`;
  const line = <span className="min-w-0 break-words">{label} · {time(part)}{all > part + 5 && <span className="text-zinc-400 dark:text-zinc-500"> ({time(all)} in total)</span>}</span>;
  return (
    <div className="flex flex-col gap-2">
      {reasoning && <Reasoning text={reasoning} open={!writing} live={!writing} />}
      {writing ? (
        <div className="flex gap-3"><Avatar live /><div className="prose-chat cursor-blink min-w-0 flex-1 pt-1 text-[15px]"><LiveMarkdown text={body} onPreview={onPreview} />{live.status && <p role="status" className="text-sm text-zinc-500 dark:text-zinc-400">{line}</p>}</div></div>
      ) : (
        <div role="status" className="flex items-center gap-3 text-sm text-zinc-500 dark:text-zinc-400">
          <Avatar live />
          {line}
        </div>
      )}
    </div>
  );
}

export function ApprovalCard({ ev, onDecide }) {
  const a = ev.args || {};
  if (a.plan) return <GitHubApproval plan={a.plan} onDecide={onDecide} />;
  return (
    <div className="pl-11">
      <div role="alertdialog" aria-label="Allow this command?" className="overflow-hidden rounded-xl border border-amber-300 bg-amber-50/60 text-sm shadow-sm dark:border-amber-800/70 dark:bg-amber-950/30">
        <div className="flex items-center gap-2 px-3 pt-3 font-medium text-amber-900 dark:text-amber-200">
          <Terminal size={15} /> Run this command{a.background ? " in the background" : ""}?
          <span className="ml-auto font-mono text-xs font-normal text-amber-700/80 dark:text-amber-400/80">in {a.cwd || "."}</span>
        </div>
        <pre className="mx-3 my-2.5 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-900 px-3 py-2 font-mono text-[13px] text-zinc-100">$ {a.command}</pre>
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-200/70 px-3 py-2.5 dark:border-amber-900/50">
          <button onClick={() => onDecide(true)} className="rounded-lg bg-accent-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-700">Allow</button>
          <button onClick={() => onDecide(false)} className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800">Deny</button>
          <button onClick={() => onDecide(true, true)} title="Allow this one, and run later commands without asking" className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800">Turn on Turbo</button>
          <span className="ml-auto text-[11px] text-amber-800/80 dark:text-amber-400/80">Runs on your computer with your permissions</span>
        </div>
      </div>
    </div>
  );
}

export function Avatar({ live }) {
  return <Orb size={30} live={live} className="mt-0.5" />;
}

function Reasoning({ text, open: initial = false, live }) {
  const [open, setOpen] = useState(initial);
  const box = useRef(null);
  useEffect(() => setOpen(initial), [initial]);
  useEffect(() => { if (live && box.current) box.current.scrollTop = box.current.scrollHeight; }, [text, live]);
  return (
    <div className="pl-11">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300">
        <ChevronRight size={13} className={`transition ${open ? "rotate-90" : ""}`} /><Brain size={13} /> {live ? "Thinking" : "Thoughts"}
      </button>
      {open && <div ref={box} className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-zinc-200 pl-3 text-[13px] leading-relaxed text-zinc-500 dark:border-zinc-800">{text.length > 40000 ? "…" + text.slice(-40000) : text}</div>}
    </div>
  );
}

const picture = (m) => m.role === "tool" && m._name === "make_image" && /^Saved (images\/[\w.-]+\.png) /.exec(String(m.content))?.[1];
const lookedAt = (m) => m.role === "tool" && m._name === "look_at_picture" && m.pictures?.[0];
function MadePicture({ m, onOpen }) {
  const path = picture(m), [gone, setGone] = useState(false);
  if (gone) return <p className="text-xs text-zinc-500">The picture {path} isn't there any more.</p>;
  return <button type="button" onClick={() => onOpen(path)} title="Open the picture" className="block"><img src={"/api/file?path=" + encodeURIComponent(path)} onError={() => setGone(true)} alt={str(m._args?.prompt) || "Picture"} className="max-h-[480px] max-w-full rounded-xl" /></button>;
}

const str = (v) => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v, null, 1));
function ToolCard({ m, onOpen }) {
  const [open, setOpen] = useState(false);
  const meta = TOOL_META[m._name] || { icon: Wrench, label: m._name || "Tool" }, Icon = meta.icon;
  const ok = m._ok ?? !String(m.content).startsWith("Error"), a = m._args || {};
  const target = (/^github_/.test(m._name || "") ? [a.repo || a.folder, a.path || a.query || (a.number ? `#${a.number}` : a.title)].filter(Boolean).map(str).join(" · ") : "") || str(a.command || a.query || a.path || a.id || a.prompt) || (a.source ? `${str(a.source)} → ${str(a.destination)}` : "");
  const file = ok && ["write_file", "append_file", "edit_file", "read_file", "look_at_picture"].includes(m._name) ? str(a.path) : ok && m._name === "rename_or_move" ? str(a.destination) : "";
  const detail = m._name === "write_file" || m._name === "append_file" ? str(a.content) : m._name === "update_notes" ? str(a.notes) : str(m.content);
  return (
    <div className="pl-11">
      <div className={`overflow-hidden rounded-xl border bg-white text-sm dark:bg-zinc-900 ${ok ? "border-zinc-200 dark:border-zinc-800" : "border-rose-200 dark:border-rose-900/60"}`}>
        <div className="flex items-center hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left">
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${ok ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400" : "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400"}`}><Icon size={14} /></span>
            <span className="shrink-0 font-medium">{ok ? meta.label : meta.fail || "Failed"}</span>
            <span className={`truncate font-mono text-xs text-zinc-500 ${m._change?.undone ? "line-through" : ""}`}>{target}</span>
            {m._change && !m._change.undone && <span className="hidden shrink-0 sm:inline"><Count c={m._change} /></span>}
            <span className="flex-1" />
            {ok ? <Check size={14} className="shrink-0 text-emerald-500" /> : <X size={14} className="shrink-0 text-rose-500" />}
            <ChevronRight size={14} className={`shrink-0 text-zinc-400 transition ${open ? "rotate-90" : ""}`} />
          </button>
          {file && <button onClick={() => onOpen(file)} className="mr-2 shrink-0 rounded-md px-2 py-1 text-xs font-medium text-accent-600 hover:bg-accent-50 dark:text-accent-400 dark:hover:bg-accent-950/50">Open</button>}
        </div>
        {open && (m._change?.diff && !m._change.created ? <Diff text={m._change.diff} /> : m._name === "edit_file" && ok
          ? <pre className="max-h-96 overflow-auto border-t border-zinc-100 bg-zinc-50 py-2 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-950">
              {str(a.old_text).split("\n").map((l, k) => <div key={"a" + k} className="min-w-fit bg-rose-100/70 px-3 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200">- {l}</div>)}
              {str(a.new_text).split("\n").map((l, k) => <div key={"b" + k} className="min-w-fit bg-emerald-100/70 px-3 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">+ {l}</div>)}
            </pre>
          : <pre className="max-h-96 overflow-auto border-t border-zinc-100 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"><Long text={ok ? detail : str(m.content)} max={40000} /></pre>)}
      </div>
      {picture(m) && <div className="mt-2"><MadePicture m={m} onOpen={onOpen} /></div>}
      {lookedAt(m) && <img src={pictureUrl(lookedAt(m))} alt={`What the model saw in ${str(a.path)}`} loading="lazy" onError={(e) => { e.target.hidden = true; }} className="mt-2 max-h-72 max-w-full rounded-xl" />}
    </div>
  );
}
