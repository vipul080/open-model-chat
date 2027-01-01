import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { closeToast } from "./store.js";

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const keyName = (k, shift) => (MAC ? `${shift ? "⇧" : ""}⌘${k}` : `Ctrl+${shift ? "Shift+" : ""}${k}`);
export const modKey = (e) => (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

// A button that opens a small menu. `children` gets a close function.
export function Menu({ label, title, button, className, children, up, align = "left", width = "w-64", disabled }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} disabled={disabled} aria-expanded={open} aria-label={label} title={title} className={className}>{button}</button>
      {open && <div className={`absolute z-30 ${up ? "bottom-full mb-1.5" : "top-full mt-1.5"} ${align === "right" ? "right-0" : "left-0"} ${width} max-h-[60vh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
export function MenuItem({ icon: Icon, title, hint, on, danger, onClick, disabled }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={on}
      className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800 ${on ? "bg-zinc-100 dark:bg-zinc-800" : ""} ${danger ? "text-rose-600 dark:text-rose-400" : ""}`}>
      {Icon && <Icon size={14} className="mt-0.5 shrink-0" />}
      <span className="min-w-0"><span className="block break-words text-xs font-medium">{title}</span>{hint && <span className="block text-[11px] text-zinc-500">{hint}</span>}</span>
    </button>
  );
}
export function Toasts({ list }) {
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-4 z-50 flex flex-col items-center gap-2 px-4">
      {list.map((t) => (
        <div key={t.id} className="pointer-events-auto flex max-w-lg items-center gap-3 rounded-xl bg-zinc-900 px-4 py-2.5 text-sm text-white shadow-xl dark:bg-zinc-100 dark:text-zinc-900">
          <span className="min-w-0 break-words">{t.text}</span>
          {t.action && <button onClick={() => { t.action.run(); closeToast(t.id); }} className="shrink-0 font-semibold text-accent-300 hover:underline dark:text-accent-600">{t.action.label}</button>}
          <button onClick={() => closeToast(t.id)} aria-label="Close" className="shrink-0 opacity-60 hover:opacity-100"><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}
