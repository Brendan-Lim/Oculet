import { useEffect, useState, type ReactNode } from "react";
import { useAdapter, useResource } from "../adapter/AdapterContext";
import { Lockup, Mascot } from "../brand/Mascot";
import { BRAND, pageTitle } from "../brand/brand";
import { Glyph } from "../lib/glyphs";
import { href } from "../lib/router";
import { ProviderTile } from "../providers/ProviderIcon";
import { principalConnection } from "../providers/connection";
import { providerForRuntime } from "../providers/registry";

const NAV: { path: string; label: string; icon: ReactNode; key?: "inbox" | "findings" }[] = [
  { path: "/app/graph", label: "Company graph", icon: <Glyph name="islands" size={15} /> },
  { path: "/app/decisions", label: "Decisions", icon: <Glyph name="list" size={15} />, key: "inbox" },
  { path: "/app/conflicts", label: "Conflicts", icon: <Glyph name="confirmed" size={14} />, key: "findings" },
  { path: "/app/activity", label: "Activity", icon: <Glyph name="replay" size={15} /> },
  { path: "/app/metrics", label: "Metrics", icon: <Glyph name="partial" size={15} /> },
  { path: "/app/execution", label: "Execution", icon: <Glyph name="verified" size={15} /> },
  { path: "/app/workforce", label: "Workforce", icon: <Glyph name="observed" size={15} /> },
  { path: "/app/history", label: "Recorded history", icon: <Glyph name="pin" size={15} /> },
  { path: "/app/setup", label: "Settings", icon: <Glyph name="lock" size={15} /> },
];

export function AppShell({ path, crumbs, title, children, inspector, onToggleInspector, inspectorOpen = true, wide, search, stamp }: {
  path: string; crumbs: ReactNode; title: string; children: ReactNode; inspector?: ReactNode; search?: ReactNode; stamp?: ReactNode;
  onToggleInspector?: () => void; inspectorOpen?: boolean; wide?: boolean;
}) {
  const { caps } = useAdapter();
  const integ = useResource((a) => a.integrations());
  const conf = useResource((a) => a.conflicts());
  const inbox = useResource((a) => a.proposals(null, "awaiting_review"));
  const rev = useResource((a) => a.revision());
  useEffect(() => { document.title = pageTitle(title); }, [title]);
  const [navOpen, setNavOpen] = useState(false);
  const counts = {
    inbox: inbox.result?.ok ? inbox.result.data.proposals.length : null,
    findings: conf.result?.ok ? conf.result.data.findings.filter((f) => f.classification === "confirmed" && !["resolved_by_state", "no_longer_applicable"].includes(f.state)).length : null,
  };
  const principals = integ.result?.ok ? integ.result.data.principals.filter((p) => p.permission === "agent") : [];
  const providers = integ.result?.ok ? integ.result.data.providers : [];
  return (
    <div className="app-root">
      <a className="skip" href="#main">Skip to content</a>
      <div className={`shell${inspector ? "" : " no-insp"}${inspector && !inspectorOpen ? " is-collapsed" : ""}${wide ? " is-wide" : ""}`}>
        <nav className={`nav${navOpen ? " is-open" : ""}`} aria-label="Oculet">
          <a className="nav-brand" href={href(caps?.mode === "public" ? "/" : "/app/graph")}><Lockup size={28} /></a>
          <div className="nav-ws">
            <span className="nav-ws-n">{caps?.mode === "public" ? "Public demo workspace" : "Local workspace"}</span>
            <span className="nav-ws-s mono">{caps?.mode === "public" ? "synthetic · in-browser" : "native store · loopback"}</span>
          </div>
          <button type="button" className="nav-menu btn btn--ghost btn--sm" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)}>Menu</button>
          <div className="nav-g">
            {NAV.map((n) => (
              <a key={n.path} href={href(n.path)} aria-current={path.startsWith(n.path) ? "page" : undefined} title={n.label}>
                {n.icon}<span className="nav-t">{n.label}</span>
                {n.key && counts[n.key] != null && counts[n.key]! > 0 && <span className={`nav-n${n.key === "findings" ? " is-conf" : ""}`}>{counts[n.key]}</span>}
              </a>
            ))}
          </div>
          <div className="nav-l">Agents</div>
          <div className="nav-agents">
            {principals.length === 0 && <span className="nav-agent muted">{integ.result && !integ.result.ok ? "Unavailable" : "None configured"}</span>}
            {principals.map((p) => {
              const pv = providerForRuntime(p.runtime);
              const connection = principalConnection(p);
              return (
                <div key={p.principal_id} className="nav-agent">
                  <ProviderTile id={pv?.id ?? ""} />
                  <span>{pv?.product ?? p.runtime}<small><span className={`dot ${connection.ready ? "dot--ok" : "dot--off"}`} />{connection.label.toLowerCase()}</small></span>
                </div>
              );
            })}
          </div>
          {providers.length > 0 && <a className="nav-health" href={href("/app/workforce")}>
            <span><b>{providers.filter((p) => p.state === "ready").length}</b> of {providers.length} connections ready</span><span aria-hidden="true">→</span>
          </a>}
          <div className="nav-foot mono">{caps?.mode === "public" ? "Runs in your browser · no sign-in" : "127.0.0.1 · loopback only"}</div>
        </nav>
        <main className="main" id="main" tabIndex={0} aria-label="Page content">
          <header className="top">
            <div className="crumbs">{crumbs}</div>
            {search}
            <div className="top-r">
              {stamp ?? <span className="chip">r{rev.result?.ok ? rev.result.data.graph_revision : "—"}</span>}
              <span className="chip chip--ink" data-mode={caps?.mode}>{caps?.label ?? "Connecting…"}</span>
            </div>
          </header>
          {caps && caps.notes.length > 0 && <div className="mode-note" role="note">{caps.notes.map((n, i) => <p key={i}>{n}</p>)}</div>}
          {children}
        </main>
        {inspector && (
          <aside className="insp" aria-label="Inspector">
            {onToggleInspector && <button type="button" className="insp-tog" aria-expanded={inspectorOpen} aria-label={inspectorOpen ? "Collapse inspector" : "Expand inspector"} onClick={onToggleInspector}><Glyph name="arrow" /></button>}
            <div className="insp-b">{inspector}</div>
          </aside>
        )}
      </div>
    </div>
  );
}

export function EmptyInspector() {
  return (
    <div className="ins-empty">
      <Mascot state="blink" scale={3} />
      <h2>Select a record</h2>
      <p>Facts, evidence and relationships for any record in the returned projection appear here.</p>
      <div className="ins-hint">
        <div><kbd>Tab</kbd>enter the graph (one stop)</div>
        <div><kbd>← →</kbd>move between records</div>
        <div><kbd>Enter</kbd>select · <kbd>Esc</kbd> clear</div>
        <div><kbd>+ −</kbd>zoom · <kbd>0</kbd> fit</div>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>{BRAND.product} renders the records the backend returned. It does not compute findings or paths itself.</p>
    </div>
  );
}
