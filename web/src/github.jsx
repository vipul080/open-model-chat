import React, { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowLeft, Check, CloudUpload, Copy, ExternalLink, FolderGit2, Github, GitPullRequest, Loader2, Lock, MessageSquare, Search, X } from "lucide-react";
import { S, toast, useStore } from "./store.js";
import { Toasts } from "./ui.jsx";
import { act, folders, look, post, repos, since, useGitHub } from "./github.js";

const btn = "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-40";
const plain = btn + " border border-zinc-200 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const main = btn + " bg-accent-600 font-semibold text-white hover:bg-accent-700";
const field = "w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950";
const Spin = () => <Loader2 size={13} className="animate-spin" />;
const Tag = ({ isPrivate }) => <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${isPrivate ? "bg-zinc-500/10 text-zinc-600 dark:text-zinc-300" : "bg-amber-500/10 text-amber-800 dark:text-amber-300"}`}>{isPrivate && <Lock size={10} />}{isPrivate ? "Private" : "Public"}</span>;

// Exactly what would go to GitHub. Also used in the chat, when the model wants to send something.
export function PlanView({ plan: p }) {
  if (p.kind !== "save") return (
    <div className="text-sm">
      <p className="text-xs text-zinc-600 dark:text-zinc-400">{p.kind === "comment" ? "On" : "In"} <b>{p.repo}</b>{p.number ? ` #${p.number}: ${p.title}` : ""} {!p.private && "· anyone can read it"}</p>
      <div className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">{p.kind === "issue" && <b className="mb-1 block">{p.title}</b>}{p.body}</div>
    </div>
  );
  return (
    <div className="text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
        <span>{p.new_repo ? "New repository" : "To"} <b className="text-zinc-900 dark:text-zinc-100">{p.repo}</b></span><Tag isPrivate={p.private} />
        <span>{p.pull ? `as a pull request, on the branch ${p.branch}` : p.main ? "main branch" : `branch ${p.branch}`}</span>
      </p>
      {!p.private && <p className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">This repository is public: anyone can see these files.</p>}
      {p.pull && <div className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"><b>{p.pull}</b>{p.pull_text && `\n${p.pull_text}`}</div>}
      <p className="mt-2 whitespace-pre-wrap break-words text-xs"><span className="text-zinc-500">Message:</span> {p.message}</p>
      <p className="mt-2 text-xs text-zinc-500">{p.count} {p.count === 1 ? "file" : "files"} <span className="text-emerald-700 dark:text-emerald-400">+{p.added}</span> <span className="text-rose-600 dark:text-rose-400">−{p.removed}</span>{p.earlier > 0 && ` · includes ${p.earlier} earlier saved ${p.earlier === 1 ? "change" : "changes"} not on GitHub yet`}</p>
      <ul className="mt-1.5 max-h-44 overflow-auto rounded-lg border border-zinc-200 bg-white px-3 py-1.5 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-950">
        {p.files.map((f) => <li key={f.path} className="flex gap-3 py-0.5"><span className="min-w-0 flex-1 break-all">{f.path}</span><span className={`shrink-0 font-sans ${f.kind === "deleted" ? "text-rose-600 dark:text-rose-400" : "text-zinc-500"}`}>{f.kind}</span></li>)}
        {p.count > p.files.length && <li className="py-0.5 text-zinc-500">and {p.count - p.files.length} more</li>}
      </ul>
    </div>
  );
}

const WORDS = { save: ["Save this to GitHub?", "Save"], pull: ["Open this pull request?", "Open it"], issue: ["Post this issue?", "Post"], comment: ["Post this comment?", "Post"] };
export function GitHubApproval({ plan, onDecide }) {
  const [title, yes] = WORDS[plan.pull ? "pull" : plan.kind], Icon = plan.pull ? GitPullRequest : plan.kind === "save" ? CloudUpload : MessageSquare;
  return (
    <div className="pl-11">
      <div role="alertdialog" aria-label={title} className="overflow-hidden rounded-xl border border-amber-300 bg-amber-50/60 text-sm shadow-sm dark:border-amber-800/70 dark:bg-amber-950/30">
        <div className="flex items-center gap-2 px-3 pt-3 font-medium text-amber-900 dark:text-amber-200"><Icon size={15} /> {title}</div>
        <div className="px-3 pb-3 pt-2"><PlanView plan={plan} /></div>
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-200/70 px-3 py-2.5 dark:border-amber-900/50">
          <button onClick={() => onDecide(true)} className={main}>{yes}</button>
          <button onClick={() => onDecide(false)} className={plain + " bg-white dark:bg-zinc-900"}>Don't send</button>
          <span className="ml-auto text-[11px] text-amber-800/80 dark:text-amber-400/80">Goes out under your GitHub name</span>
        </div>
      </div>
    </div>
  );
}

function Connect({ state }) {
  const [busy, setBusy] = useState(false);
  const go = async (what) => { setBusy(true); await act(what); setBusy(false); };
  const s = state.signing;
  if (!state.installed) return (
    <div className="mx-auto max-w-md py-10 text-center text-sm">
      <p className="font-medium">GitHub's free tool is needed first</p>
      <p className="mt-2 text-zinc-500">It is called GitHub CLI and keeps your sign-in safe. Install it, then come back here.</p>
      <div className="mt-5 flex justify-center gap-2"><a href="https://cli.github.com" target="_blank" rel="noreferrer" className={main}>Get GitHub CLI <ExternalLink size={12} /></a><button onClick={look} className={plain}>I've installed it</button></div>
    </div>
  );
  if (s) return (
    <div className="mx-auto max-w-md py-10 text-center text-sm">
      <p className="text-zinc-500">Enter this code on GitHub:</p>
      <p className="my-3 font-mono text-3xl font-semibold tracking-widest">{s.code || "…"}</p>
      <div className="flex justify-center gap-2">
        <button onClick={() => navigator.clipboard.writeText(s.code).then(() => toast("Code copied."), () => {})} className={plain}><Copy size={12} /> Copy code</button>
        <a href={s.url} target="_blank" rel="noreferrer" className={main}>Open GitHub <ExternalLink size={12} /></a>
      </div>
      <p className="mt-5 flex items-center justify-center gap-2 text-xs text-zinc-500" role="status"><Spin /> Waiting for you to finish on GitHub</p>
      <button onClick={() => go("cancel")} className="mt-3 text-xs text-zinc-500 hover:underline">Cancel</button>
    </div>
  );
  return (
    <div className="mx-auto max-w-md py-10 text-center text-sm">
      <Github size={34} className="mx-auto text-zinc-400" />
      <p className="mt-4 font-medium">Work on your GitHub projects in the chat</p>
      <p className="mt-2 text-zinc-500">{state.user ? `This computer is already signed in as ${state.user}.` : "You sign in on GitHub's own page. This app never sees your password."} Nothing is sent to GitHub until you've seen it and said yes.</p>
      {state.error && <p role="alert" className="mt-3 text-rose-600 dark:text-rose-400">{state.error}</p>}
      <button onClick={() => go("connect")} disabled={busy} className={main + " mt-5 px-4 py-2 text-sm"}>{busy ? <Spin /> : <Github size={14} />} {state.user ? `Connect as ${state.user}` : "Connect GitHub"}</button>
    </div>
  );
}

function Save({ f, onBack, onDone }) {
  const [form, setForm] = useState({ message: "", new_repo_name: f.folder.replace(/[^\w.-]+/g, "-"), public: false, pull: false });
  const [plan, setPlan] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  const waiting = useRef("");
  useEffect(() => () => { if (waiting.current) post({ do: "drop", id: waiting.current }).catch(() => {}); }, []);
  const set = (p) => setForm((x) => ({ ...x, ...p }));
  const run = async (job) => { setBusy(true); setError(""); try { await job(); } catch (e) { setError(e.message); } setBusy(false); };
  const check = (e) => { e.preventDefault(); run(async () => {
    const message = form.message.trim();
    const d = await post({ do: "plan", folder: f.folder, message, ...(f.repo ? (form.pull ? { pull_request_title: message.split("\n")[0] } : {}) : { new_repo_name: form.new_repo_name, public: form.public }) });
    waiting.current = d.plan.id; setPlan(d.plan);
  }); };
  const back = () => { if (waiting.current) post({ do: "drop", id: waiting.current }).catch(() => {}); waiting.current = ""; setPlan(null); setError(""); };
  const send = () => run(async () => { const id = waiting.current; waiting.current = ""; try { setDone((await post({ do: "send", id })).text); } catch (e) { setPlan(null); throw e; } });
  const link = /https:\/\/github\.com\/[\w./-]+[\w/]/.exec(done)?.[0];
  return (
    <div>
      <button onClick={done ? onDone : onBack} className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"><ArrowLeft size={13} /> Back</button>
      <h3 className="text-sm font-semibold">{f.repo ? `Save ${f.folder} to ${f.repo}` : `Put ${f.folder} on GitHub`}</h3>
      {done ? <div role="status" className="mt-4 flex items-start gap-2 text-sm"><Check size={16} className="mt-0.5 shrink-0 text-emerald-500" /><span className="min-w-0 break-words">{link ? <>{f.repo ? "Saved." : "It's on GitHub."} <a href={link} target="_blank" rel="noreferrer" className="text-accent-600 hover:underline dark:text-accent-400">{link}</a></> : done}</span></div>
        : plan ? (
          <div className="mt-3"><PlanView plan={plan} />
            <div className="mt-4 flex gap-2"><button onClick={send} disabled={busy} className={main}>{busy ? <Spin /> : <CloudUpload size={13} />} {busy ? "Sending" : plan.pull ? "Open pull request" : "Save to GitHub"}</button><button onClick={back} disabled={busy} className={plain}>Change something</button></div>
          </div>
        ) : (
          <form onSubmit={check} className="mt-3 flex flex-col gap-3">
            {!f.repo && <label className="text-xs font-medium">Repository name<input value={form.new_repo_name} onChange={(e) => set({ new_repo_name: e.target.value })} required maxLength={100} className={field + " mt-1 font-normal"} /></label>}
            <label className="text-xs font-medium">What changed?<textarea autoFocus rows={2} value={form.message} onChange={(e) => set({ message: e.target.value })} required maxLength={5000} placeholder={f.repo ? "Fixed the menu on phones" : "First version"} className={field + " mt-1 resize-y font-normal"} /></label>
            {f.repo ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.pull} onChange={(e) => set({ pull: e.target.checked })} /> Open a pull request instead of changing the main branch</label>
              : <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.public} onChange={(e) => set({ public: e.target.checked })} /> Public: anyone can see it</label>}
            <div><button disabled={busy || !form.message.trim()} className={main}>{busy && <Spin />} {busy ? "Checking the files" : "See what will be sent"}</button></div>
          </form>
        )}
      {error && <p role="alert" className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}

function Mine({ onChat }) {
  const [q, setQ] = useState(""), [list, setList] = useState(null), [here, setHere] = useState([]), [error, setError] = useState(""), [busy, setBusy] = useState(""), [save, setSave] = useState(null), [turn, setTurn] = useState(0);
  const again = () => setTurn((n) => n + 1);
  useEffect(() => { folders().then(setHere).catch(() => {}); }, [turn]);
  useEffect(() => {
    let off = false;
    const t = setTimeout(() => repos(q).then((r) => { if (!off) { setList(r); setError(""); } }).catch((e) => { if (!off) { setError(e.message); setList([]); } }), q ? 400 : 0);
    return () => { off = true; clearTimeout(t); };
  }, [q, turn]);
  const doing = async (key, job) => { setBusy(key); try { await job(); } catch (e) { toast(e.message); } setBusy(""); };
  const open = (repo) => doing(repo, async () => { const d = await post({ do: "get", repo }); onChat(d.folder, d.repo); });
  const latest = (f) => doing(f.folder, async () => { toast((await post({ do: "latest", folder: f.folder })).text); again(); });
  if (save) return <Save f={save} onBack={() => setSave(null)} onDone={() => { setSave(null); again(); }} />;
  const linked = here.filter((f) => f.repo), loose = here.filter((f) => !f.repo && !f.problem && f.folder !== "uploads" && f.folder !== "images");
  const have = (repo) => linked.find((f) => f.repo.toLowerCase() === repo.toLowerCase());
  return (
    <>
      {linked.length > 0 && <section className="mb-6"><h3 className="mb-2 text-xs font-medium text-zinc-500">On this computer</h3>
        <ul className="flex flex-col gap-2">{linked.map((f) => (
          <li key={f.folder} className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800">
            <div className="min-w-0 flex-1 basis-48"><div className="truncate text-sm font-medium">{f.repo}</div>
              <div className="text-xs text-zinc-500">{f.problem || [`folder ${f.folder}`, f.branch && f.branch !== "main" && `branch ${f.branch}`, f.changes ? `${f.changes} changed ${f.changes === 1 ? "file" : "files"}` : f.ahead ? "not sent yet" : "nothing new"].filter(Boolean).join(" · ")}</div></div>
            {!f.problem && <><button onClick={() => onChat(f.folder, f.repo)} className={plain}><MessageSquare size={12} /> Chat</button>
              <button onClick={() => latest(f)} disabled={!!busy} title="Bring in newer changes from GitHub" className={plain}>{busy === f.folder ? <Spin /> : <ArrowDownToLine size={12} />} Get latest</button>
              {(f.changes > 0 || f.ahead > 0) && <button onClick={() => setSave(f)} className={main}><CloudUpload size={12} /> Save</button>}</>}
          </li>))}</ul></section>}
      <section className="mb-6"><h3 className="mb-2 text-xs font-medium text-zinc-500">Your repositories</h3>
        <label className="mb-2.5 flex items-center gap-2.5 rounded-xl border border-zinc-200 px-3 focus-within:border-accent-400 dark:border-zinc-700 dark:bg-zinc-950"><Search size={16} className="shrink-0 text-zinc-400" /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your repositories" placeholder="Search, or paste any GitHub link" className="w-full bg-transparent py-2.5 text-sm outline-none" /></label>
        {error ? <p role="alert" className="py-4 text-center text-sm text-zinc-500">{error} <button onClick={again} className="font-medium text-accent-600 hover:underline dark:text-accent-400">Try again</button></p>
          : !list ? <p className="flex items-center justify-center gap-2 py-6 text-sm text-zinc-500"><Spin /> Getting your repositories</p>
            : !list.length ? <p className="py-6 text-center text-sm text-zinc-500">{q ? "No repository of yours matches that." : "You don't have any repositories yet."}</p>
              : <ul className="flex flex-col gap-2">{list.map((r) => (
                <li key={r.repo} className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800">
                  <div className="min-w-0 flex-1 basis-48"><div className="flex items-center gap-2"><a href={r.url} target="_blank" rel="noreferrer" className="truncate text-sm font-medium hover:underline">{r.repo}</a><Tag isPrivate={r.private} /></div>
                    <div className="truncate text-xs text-zinc-500">{[r.about, r.language, r.pushed && `changed ${since(r.pushed)}`].filter(Boolean).join(" · ")}</div></div>
                  <button onClick={() => open(r.repo)} disabled={!!busy} className={have(r.repo) ? plain : main}>{busy === r.repo ? <><Spin /> Getting it</> : "Open in chat"}</button>
                </li>))}</ul>}</section>
      {loose.length > 0 && <section><h3 className="mb-2 text-xs font-medium text-zinc-500">Folders that aren't on GitHub</h3>
        <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 px-3.5 dark:divide-zinc-800/70 dark:border-zinc-800">{loose.map((f) => <li key={f.folder} className="flex items-center gap-2 py-2 text-sm"><FolderGit2 size={14} className="shrink-0 text-zinc-400" /><span className="min-w-0 flex-1 truncate">{f.folder}</span><button onClick={() => setSave(f)} className={plain}>Put on GitHub</button></li>)}</ul></section>}
    </>
  );
}

export function GitHubBox({ onClose, onChat }) {
  const box = useRef(null), state = useGitHub();
  useStore();
  useEffect(() => { box.current.showModal(); look(); }, []);
  return (
    <dialog ref={box} aria-label="GitHub" onClose={onClose} onMouseDown={(e) => { if (e.target === box.current) onClose(); }}
      className="m-auto h-[86vh] w-[min(720px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
      <Toasts list={S.toasts} />
      <div className="flex h-full flex-col">
        <div className="flex items-start border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex-1"><h2 className="font-display text-lg font-semibold">GitHub</h2><p className="text-xs text-zinc-500">{!state ? "Checking…" : state.connected ? <>Connected as {state.user} · <button onClick={() => act("disconnect")} title="Stops this app from using GitHub. You stay signed in on this computer." className="hover:underline">Disconnect</button></> : "Not connected"}</p></div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X size={17} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{state && (state.connected ? <Mine onChat={onChat} /> : <Connect state={state} />)}</div>
      </div>
    </dialog>
  );
}
