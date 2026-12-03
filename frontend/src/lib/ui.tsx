import { useEffect, useRef, type ReactNode } from "react";
import type { Result } from "../adapter/contract";
import { Mascot } from "../brand/Mascot";
import { Glyph } from "./glyphs";
import { fmtDateTime } from "../graph/present";

/** Display loading, unavailable, and error states explicitly. */
export function StateNote({ result, what }: { result: Result<unknown> | null; what: string }) {
  if (!result) return <div className="state-note" role="status"><span className="spinner" aria-hidden="true" />Loading {what}…</div>;
  if (result.ok) return null;
  const title = result.status === "unauthorized" ? `${what}: not authorised`
    : result.status === "unavailable" ? `${what}: unavailable`
    : result.status === "not_found" ? `${what}: not found` : `${what}: the request failed`;
  return (
    <div className={`state-note is-${result.status}`} role="alert">
      <Glyph name={result.status === "unavailable" ? "blocked" : "unknown"} size={14} />
      <div><b>{title}</b><p>{result.reason}{result.httpStatus ? ` (HTTP ${result.httpStatus})` : ""}</p></div>
    </div>
  );
}

export function Empty({ title, children, mascot = "idle" }: { title: string; children?: ReactNode; mascot?: "idle" | "blink" }) {
  return (
    <div className="oc-empty" role="status">
      <Mascot state={mascot} scale={3} />
      <b>{title}</b>
      {children && <div>{children}</div>}
    </div>
  );
}

export function ReadStamp({ revision, readAt, loading }: { revision?: number | null; readAt?: string | null; loading?: boolean }) {
  return (
    <span className="chip" title={readAt ? "Read " + fmtDateTime(readAt) : undefined}>
      {revision != null ? `r${revision}` : "r—"} · {loading ? "reading…" : readAt ? "read " + new Date(readAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "not read"}
    </span>
  );
}

/** Accessible modal dialog with focus trap and focus restoration. */
export function Dialog({ open, title, onClose, children, labelledBy = "dlg-title" }: { open: boolean; title: string; onClose: () => void; children: ReactNode; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const el = ref.current!;
    const first = el.querySelector<HTMLElement>("button, [href], input, select, textarea, [tabindex='0']");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      if (e.key !== "Tab") return;
      const f = [...el.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input, select, textarea, [tabindex='0']")];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    el.addEventListener("keydown", onKey);
    return () => { el.removeEventListener("keydown", onKey); (opener.current as HTMLElement | null)?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="dlg-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="dlg panel" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        <div className="dlg-h"><h2 id={labelledBy}>{title}</h2><button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Close dialog"><Glyph name="close" /></button></div>
        {children}
      </div>
    </div>
  );
}
