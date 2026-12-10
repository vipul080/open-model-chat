import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp, Square, Plus, FolderOpen, FolderPlus, FilePlus2, FilePen, FileText,
  MoveRight, ListTree, ChevronRight, Check, X, Sparkles, Brain, Cpu, AlertTriangle, Wrench, ChevronDown,
} from "lucide-react";

const STORE = "omc-chat-v1";
const PREFS = "omc-prefs-v1";
function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS) || "{}"); } catch { return {}; } }
const TOOL_META = {
  list_folder: { icon: ListTree, label: "Listed folder" },
  read_file: { icon: FileText, label: "Read file" },
  create_folder: { icon: FolderPlus, label: "Created folder" },
  write_file: { icon: FilePlus2, label: "Wrote file" },
  edit_file: { icon: FilePen, label: "Edited file" },
  rename_or_move: { icon: MoveRight, label: "Moved" },
};
const SUGGESTIONS = [
  "Create a folder called notes with a todo.md listing 3 tasks",
  "What's in my workspace?",
  "Write a Python script hello.py that prints the date",
  "Explain how mixture-of-experts models work, briefly",
];

function splitThink(c = "") {
  const m = c.match(/^\s*<think>([\s\S]*?)(<\/think>\s*|$)/);
  return m ? [m[1].trim(), c.slice(m[0].length)] : ["", c];
}
const apiOnly = (msgs) =>
  msgs.filter((m) => m.role !== "error").map(({ _reasoning, _name, _args, _ok, _usage, ...m }) => m);

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(STORE) || "[]"); } catch { return []; }
}

export default function App() {
  const [msgs, setMsgs] = useState(loadHistory);
  const [live, setLive] = useState(null); // {reasoning, content} while streaming
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const prefs0 = loadPrefs();
  const [effort, setEffort] = useState(prefs0.effort || "default");
  const [model, setModel] = useState(prefs0.model || "");
  const [tools, setTools] = useState(prefs0.tools ?? true);
  const [info, setInfo] = useState({ workspace: "", models: [], model_ready: null });
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef(null);
  const endRef = useRef(null);
  const taRef = useRef(null);

  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(msgs)); } catch {} }, [msgs]);
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify({ effort, model, tools })); } catch {} }, [effort, model, tools]);
  useEffect(() => {
    if (info.models?.length && !info.models.includes(model)) setModel(info.default_model || info.models[0]);
  }, [info]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs, live]);
  useEffect(() => {
    let t;
    const poll = async () => {
      try {
        const j = await (await fetch("/api/info")).json();
        setInfo(j);
        if (!j.model_ready) t = setTimeout(poll, 3000);
      } catch { setInfo((i) => ({ ...i, model_ready: null })); t = setTimeout(poll, 3000); }
    };
    poll();
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!busy) return;
    const s = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.round((Date.now() - s) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    const next = [...msgs, { role: "user", content: text }];
    setMsgs(next); setInput(""); setBusy(true); setLive({ reasoning: "", content: "" });
    const ctrl = new AbortController(); abortRef.current = ctrl;
    let acc = next;
    const push = (m) => { acc = [...acc, m]; setMsgs(acc); };
    try {
      const r = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiOnly(next), effort, model, tools }), signal: ctrl.signal,
      });
      const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i).replace(/^data: /, ""); buf = buf.slice(i + 2);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "step") setLive({ reasoning: "", content: "" });
          else if (ev.type === "status") setLive((l) => ({ ...l, status: ev.text }));
          else if (ev.type === "reasoning") setLive((l) => ({ ...l, reasoning: (l?.reasoning || "") + ev.text }));
          else if (ev.type === "content") setLive((l) => ({ ...l, status: "", content: (l?.content || "") + ev.text }));
          else if (ev.type === "message") { setLive(null); push({ ...ev.message, _reasoning: ev.reasoning, _usage: ev.usage }); }
          else if (ev.type === "tool") push({ ...ev.message, _name: ev.name, _args: ev.args, _ok: ev.ok });
          else if (ev.type === "error") push({ role: "error", content: ev.text });
        }
      }
    } catch (e) {
      if (e.name !== "AbortError") push({ role: "error", content: "Request failed: " + e.message });
      // drop a trailing tool request whose results never arrived, so history stays valid
      const last = acc[acc.length - 1];
      if (last?.role === "assistant" && last.tool_calls?.length) { acc = acc.slice(0, -1); setMsgs(acc); }
    } finally {
      setLive(null); setBusy(false); abortRef.current = null; taRef.current?.focus();
    }
  }

  const empty = msgs.length === 0 && !live;

  return (
    <div className="flex h-full flex-col text-zinc-900 dark:text-zinc-100">
      <Header info={info} effort={effort} setEffort={setEffort} busy={busy}
        model={model} setModel={setModel} tools={tools} setTools={setTools}
        onNew={() => { if (!busy) setMsgs([]); }} />

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-8">
          {empty ? (
            <Empty onPick={(s) => send(s)} workspace={info.workspace} tools={tools} info={info} />
          ) : (
            <div className="flex flex-col gap-5">
              {msgs.map((m, i) => <Message key={i} m={m} />)}
              {live && <LiveTurn live={live} elapsed={elapsed} />}
            </div>
          )}
          <div ref={endRef} className="h-4" />
        </div>
      </main>

      <Composer taRef={taRef} input={input} setInput={setInput} busy={busy} model={model} tools={tools}
        onSend={() => send(input)} onStop={() => abortRef.current?.abort()} />
    </div>
  );
}

function Header({ info, effort, setEffort, busy, onNew, model, setModel, tools, setTools }) {
  const status = info.model_ready === true ? ["Model ready", "bg-emerald-500"]
    : info.model_ready === false ? ["Model server not reachable", "bg-amber-500 animate-pulse"] : ["App offline", "bg-rose-500"];
  return (
    <header className="sticky top-0 z-10 border-b border-zinc-200/70 bg-white/80 backdrop-blur-xl dark:border-zinc-800/70 dark:bg-zinc-950/80">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-500/30">
            <Sparkles size={16} />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-tight">Open Model Chat</div>
            <div className="flex items-center gap-1.5 text-xs text-zinc-500" title={info.error || info.backend}>
              <span className={`h-1.5 w-1.5 rounded-full ${status[1]}`} />{status[0]}
            </div>
          </div>
        </div>
        <label className="relative flex items-center" title={`Models served by ${info.backend || "the backend"}`}>
          <Cpu size={13} className="pointer-events-none absolute left-2.5 text-zinc-500" />
          <select value={model} disabled={busy || !info.models?.length} onChange={(e) => setModel(e.target.value)}
            className="max-w-[240px] appearance-none truncate rounded-lg border border-zinc-200 bg-white py-1.5 pl-7 pr-7 text-xs font-medium outline-none hover:bg-zinc-50 focus:border-indigo-400 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800">
            {info.models?.length ? info.models.map((m) => <option key={m} value={m}>{m}</option>) : <option>No models found</option>}
          </select>
          <ChevronDown size={13} className="pointer-events-none absolute right-2 text-zinc-500" />
        </label>
        <div className="flex-1" />
        {info.workspace && (
          <div title="All file actions stay inside this folder"
            className="hidden max-w-xs items-center gap-1.5 truncate rounded-full border border-zinc-200 px-3 py-1 text-xs text-zinc-600 sm:flex dark:border-zinc-800 dark:text-zinc-400">
            <FolderOpen size={12} className="shrink-0" />
            <span className="truncate">{info.workspace.replace(/^\/Users\/[^/]+/, "~")}</span>
          </div>
        )}
        <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 text-xs dark:bg-zinc-900" title="How much the model thinks before answering">
          <Brain size={12} className="mx-1.5 text-zinc-500" />
          {[["default", "Default"], ["off", "Fast"], ["low", "Balanced"], ["high", "Deep"]].map(([v, l]) => (
            <button key={v} disabled={busy} onClick={() => setEffort(v)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${effort === v
                ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"}`}>{l}</button>
          ))}
        </div>
        <button onClick={() => setTools(!tools)} disabled={busy} title="Let the model create, edit and move files in the workspace"
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${tools
            ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
            : "border-zinc-200 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"}`}>
          <Wrench size={13} /> File tools {tools ? "on" : "off"}
        </button>
        <button onClick={onNew} disabled={busy}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900">
          <Plus size={14} /> New chat
        </button>
      </div>
    </header>
  );
}

function Empty({ onPick, workspace, tools, info }) {
  return (
    <div className="flex flex-col items-center pt-[12vh] text-center">
      <div className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/25">
        <Sparkles size={26} />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">What can I help with?</h1>
      <p className="mt-2 max-w-md text-sm text-zinc-500">
        Running on your own computer.{" "}
        {tools ? <>Ask me to create or edit files and folders and I'll do it inside{" "}
          <span className="font-mono text-zinc-700 dark:text-zinc-300">{(workspace || "the workspace").replace(/^\/Users\/[^/]+/, "~")}</span>.</>
          : "File tools are off."}
        {info.model_ready === false && (
          <span className="mt-3 block rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            Can't reach a model server at <span className="font-mono">{info.backend}</span>. Start Ollama, LM Studio, llama.cpp or another OpenAI-compatible server, or pass <span className="font-mono">--backend</span>.
          </span>)}
      </p>
      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => onPick(s)}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-left text-sm text-zinc-700 transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-indigo-700">
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function Message({ m }) {
  if (m.role === "user")
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-[15px] text-white shadow-sm">
          {m.content}
        </div>
      </div>
    );
  if (m.role === "tool") return <ToolCard m={m} />;
  if (m.role === "error")
    return (
      <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {m.content}
      </div>
    );
  const [thinkTag, body] = splitThink(m.content || "");
  const reasoning = m._reasoning || thinkTag;
  if (!body.trim() && !reasoning) return null;
  return (
    <div className="flex flex-col gap-2">
      {reasoning && <Reasoning text={reasoning} />}
      {body.trim() && <Assistant text={body.trim()} />}
    </div>
  );
}

function LiveTurn({ live, elapsed }) {
  const [thinkTag, body] = splitThink(live.content || "");
  const reasoning = live.reasoning || thinkTag;
  const writing = body.trim().length > 0;
  return (
    <div className="flex flex-col gap-2">
      {reasoning && <Reasoning text={reasoning} open={!writing} live={!writing} />}
      {writing ? <Assistant text={body} streaming /> : (
        <div className="flex items-center gap-2.5 pl-11 text-sm text-zinc-500">
          <span className="flex gap-1">
            {[0, 150, 300].map((d) => (
              <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-500" style={{ animationDelay: `${d}ms` }} />
            ))}
          </span>
          {live.status || (reasoning ? "Thinking" : "Reading your message")} · {elapsed}s
        </div>
      )}
    </div>
  );
}

function Avatar() {
  return (
    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white">
      <Sparkles size={15} />
    </div>
  );
}

function Assistant({ text, streaming }) {
  return (
    <div className="flex gap-3">
      <Avatar />
      <div className={`prose-chat min-w-0 flex-1 pt-1 text-[15px] ${streaming ? "cursor-blink" : ""}`}>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
      </div>
    </div>
  );
}

function Reasoning({ text, open: initial = false, live }) {
  const [open, setOpen] = useState(initial);
  useEffect(() => setOpen(initial), [initial]);
  return (
    <div className="pl-11">
      <button onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300">
        <ChevronRight size={13} className={`transition ${open ? "rotate-90" : ""}`} />
        <Brain size={13} /> {live ? "Thinking…" : "Reasoning"}
      </button>
      {open && (
        <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap border-l-2 border-zinc-200 pl-3 text-[13px] leading-relaxed text-zinc-500 dark:border-zinc-800">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolCard({ m }) {
  const [open, setOpen] = useState(false);
  const meta = TOOL_META[m._name] || { icon: FileText, label: m._name || "Tool" };
  const Icon = meta.icon;
  const ok = m._ok ?? !String(m.content).startsWith("Error");
  const a = m._args || {};
  const target = a.path || (a.source && `${a.source} → ${a.destination}`) || "";
  const detail = m._name === "write_file" ? a.content : m._name === "edit_file" ? `- ${a.old_text}\n+ ${a.new_text}` : m.content;
  return (
    <div className="pl-11">
      <div className={`overflow-hidden rounded-xl border bg-white text-sm dark:bg-zinc-900 ${ok
        ? "border-zinc-200 dark:border-zinc-800" : "border-rose-200 dark:border-rose-900/60"}`}>
        <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
          <span className={`grid h-6 w-6 place-items-center rounded-md ${ok
            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400"
            : "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400"}`}><Icon size={14} /></span>
          <span className="font-medium">{ok ? meta.label : "Couldn't " + meta.label.toLowerCase()}</span>
          <span className="truncate font-mono text-xs text-zinc-500">{target}</span>
          <span className="flex-1" />
          {ok ? <Check size={14} className="text-emerald-500" /> : <X size={14} className="text-rose-500" />}
          <ChevronRight size={14} className={`text-zinc-400 transition ${open ? "rotate-90" : ""}`} />
        </button>
        {open && (
          <pre className="max-h-72 overflow-auto border-t border-zinc-100 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {ok ? detail : m.content}
          </pre>
        )}
      </div>
    </div>
  );
}

function Composer({ taRef, input, setInput, busy, onSend, onStop, model, tools }) {
  useEffect(() => {
    const t = taRef.current; if (!t) return;
    t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 220) + "px";
  }, [input]);
  return (
    <div className="border-t border-zinc-200/70 bg-gradient-to-t from-zinc-50 via-zinc-50 to-transparent px-4 pb-5 pt-3 dark:border-zinc-800/70 dark:from-zinc-950 dark:via-zinc-950">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-end gap-2 rounded-2xl border border-zinc-200 bg-white p-2 shadow-sm transition focus-within:border-indigo-400 focus-within:shadow-md focus-within:shadow-indigo-500/10 dark:border-zinc-800 dark:bg-zinc-900">
          <textarea ref={taRef} rows={1} value={input} autoFocus
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); } }}
            placeholder={model ? `Message ${model}…` : "Message…"}
            className="max-h-56 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-zinc-400" />
          {busy ? (
            <button onClick={onStop} title="Stop"
              className="grid h-9 w-9 place-items-center rounded-xl bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900">
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button onClick={onSend} disabled={!input.trim()} title="Send"
              className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-500 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800">
              <ArrowUp size={17} />
            </button>
          )}
        </div>
        <p className="mt-2 text-center text-[11px] text-zinc-400">
          {tools ? "Runs locally · can create, edit and move files in the workspace · cannot delete anything" : "Runs locally · file tools off"}
        </p>
      </div>
    </div>
  );
}
