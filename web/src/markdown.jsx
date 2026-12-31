import React, { memo, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Download, Image as ImageIcon, Play, WrapText } from "lucide-react";
import { download } from "./transfer.js";
import "katex/dist/katex.min.css";

const EXT = { python: "py", javascript: "js", typescript: "ts", jsx: "jsx", tsx: "tsx", html: "html", css: "css", json: "json", bash: "sh", sh: "sh", shell: "sh",
  zsh: "sh", markdown: "md", yaml: "yml", sql: "sql", rust: "rs", go: "go", java: "java", c: "c", cpp: "cpp", csharp: "cs", swift: "swift", kotlin: "kt", ruby: "rb", php: "php", svg: "svg", xml: "xml" };
const textOf = (n) => (n == null || n === false ? "" : typeof n === "string" ? n : Array.isArray(n) ? n.map(textOf).join("") : textOf(n.props?.children));

// Models write maths as \( \), \[ \] or $ $. Turn those into $$, outside code, and leave prices like $5 alone.
export function fixMath(text) {
  if (!/\\[([]|\$/.test(text)) return text;
  return text.split(/(^ {0,3}(?:```|~~~)[\s\S]*?(?:^ {0,3}(?:```|~~~)[^\S\n]*$|(?![\s\S]))|`[^`\n]*`)/m).map((part, i) => i % 2 ? part : part
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => "\n$$\n" + m.trim() + "\n$$\n")
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => "$$" + m.trim() + "$$")
    .replace(/(^|[^\\$\w])\$(?!\s|\$)([^$\n]{1,300}?)(?<![\s\\])\$(?![\d$])/g, (all, a, m) => (/[\\^_=]/.test(m) || /^[A-Za-z]$/.test(m) ? a + "$$" + m + "$$" : all))
  ).join("");
}

export function CopyText({ text, label = "Copy", className = "" }) {
  const [state, setState] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); } catch { setState("failed"); }
    setTimeout(() => setState(""), 2000);
  };
  return (
    <button type="button" onClick={copy} className={className} title={label}>
      {state === "done" ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
      <span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Couldn't copy" : label}</span>
    </button>
  );
}

function CodeBlock({ children, onPreview }) {
  const [wrap, setWrap] = useState(false);
  const lang = /language-([\w+#-]+)/.exec(children?.props?.className || "")?.[1] || "";
  const code = textOf(children).replace(/\n$/, "");
  const kind = lang === "html" || (!lang && /^\s*<!doctype html|^\s*<html/i.test(code)) ? "html" : lang === "svg" || (lang === "xml" && /^\s*<svg/.test(code)) ? "svg" : "";
  const btn = "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 hover:bg-zinc-700/60 hover:text-zinc-100";
  return (
    <div className="code-block">
      <div className="flex items-center gap-0.5 border-b border-zinc-700/50 py-1 pl-4 pr-1.5 text-[11px] text-zinc-400">
        <span className="mr-auto min-w-0 truncate font-mono">{lang || "text"}</span>
        {kind && onPreview && <button type="button" onClick={() => onPreview({ kind, code })} className={btn}><Play size={12} /> Preview</button>}
        <button type="button" onClick={() => setWrap(!wrap)} aria-pressed={wrap} title="Wrap long lines" aria-label="Wrap long lines" className={btn}><WrapText size={13} /></button>
        <button type="button" onClick={() => download(`code.${EXT[lang] || "txt"}`, code + "\n", "text/plain")} title="Save as a file" aria-label="Save as a file" className={btn}><Download size={13} /></button>
        <CopyText text={code} className={btn} />
      </div>
      <pre className={wrap ? "whitespace-pre-wrap break-words" : ""}>{children}</pre>
    </div>
  );
}

// Pictures from the internet load only on a click: just loading one can tell its server about this chat.
function Picture({ src = "", alt }) {
  const [show, setShow] = useState(false);
  const web = /^https?:/i.test(src);
  if (!src || (web && !show)) return (
    <button type="button" onClick={() => setShow(true)} disabled={!src} title={src}
      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800">
      <ImageIcon size={13} className="shrink-0" /> <span className="truncate">Load image{alt ? `: ${alt}` : ""}</span>
    </button>);
  return <img src={web || src.startsWith("data:") ? src : "/api/file?path=" + encodeURIComponent(decode(src))} alt={alt || ""} loading="lazy" className="max-h-[480px] max-w-full rounded-xl" />;
}
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const REMARK = [remarkGfm, [remarkMath, { singleDollarTextMath: false }]];
const REHYPE = [[rehypeKatex, { throwOnError: false, strict: false }], [rehypeHighlight, { detect: false }]];

export const Markdown = memo(function Markdown({ text, onPreview }) {
  const parts = useMemo(() => ({
    pre: ({ children }) => <CodeBlock onPreview={onPreview}>{children}</CodeBlock>,
    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
    img: ({ src, alt }) => <Picture src={src} alt={alt} />,
    table: ({ children }) => <div className="overflow-x-auto"><table>{children}</table></div>,
  }), [onPreview]);
  return <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={REHYPE} components={parts}>{fixMath(text)}</ReactMarkdown>;
});

// While a long answer is being written, only its last part is drawn again.
export function splitStable(text) {
  if (text.length < 3000) return ["", text];
  let fence = "", at = 0, pos = 0, prevBlank = false;
  for (const line of text.split("\n")) {
    const f = /^ {0,3}(```+|~~~+)/.exec(line)?.[1];
    if (!fence && prevBlank && /^[^\s\-*+>|\d$\\]/.test(line)) at = pos; // a new paragraph, heading or code block
    if (f) { if (!fence) fence = f; else if (f[0] === fence[0] && f.length >= fence.length && line.trim() === f) fence = ""; }
    prevBlank = !fence && !line.trim();
    pos += line.length + 1;
  }
  return [text.slice(0, at), text.slice(at)];
}
export function LiveMarkdown({ text, onPreview }) {
  const [head, tail] = splitStable(text);
  return <>{head && <Markdown text={head} onPreview={onPreview} />}<Markdown text={tail} onPreview={onPreview} /></>;
}
