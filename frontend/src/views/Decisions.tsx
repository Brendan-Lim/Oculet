import { useEffect, useMemo, useState } from "react";
import { useAdapter, useResource } from "../adapter/AdapterContext";
import type { Finding, GraphProjection, ProposalSummary } from "../adapter/contract";
import { DEPT_LABEL, deriveMembership } from "../graph/model";
import { FindingVisual } from "./FindingVisual";
import { findingSentence, fmtDateTime, short } from "../graph/present";
import { Glyph, Mark } from "../lib/glyphs";
import { href, query } from "../lib/router";
import { Empty, StateNote } from "../lib/ui";
import { AppShell } from "./AppShell";

const STATES = ["awaiting_review", "approved", "completed", "blocked", "stale", "expired", "partial", "failed", "unknown", "rejected", "deferred", "revoked"];
export const stateMark = (s: string) => {
  const k = s === "completed" ? "verified" : ["blocked", "rejected", "revoked"].includes(s) ? "blocked" : ["stale", "expired"].includes(s) ? "stale" : ["partial", "unknown", "failed"].includes(s) ? "partial" : s === "awaiting_review" ? "potential" : "clear";
  return <Mark kind={k as never}>{s.replace(/_/g, " ")}</Mark>;
};

/** Founder inbox: follows next_cursor even when a page has no visible proposals. */
function usePagedProposals(state: string | undefined) {
  const { adapter, tick } = useAdapter();
  const [items, setItems] = useState<ProposalSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<{ status: string; reason: string } | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const load = async (after: string | null, reset = false) => {
    setLoading(true);
    let next = after, guard = 0, acc: ProposalSummary[] = [];
    // keep following the cursor across empty pages (bounded) so filtered-out pages never hide later proposals
    do {
      const r = await adapter.proposals(next, state);
      if (!r.ok) { setError({ status: r.status, reason: r.reason }); setLoading(false); return; }
      acc = acc.concat(r.data.proposals); next = r.data.next_cursor; guard++;
    } while (next && acc.length === 0 && guard < 20);
    setError(null);
    setItems((cur) => (reset ? acc : cur.concat(acc))); setCursor(next); setDone(!next); setLoading(false);
  };
  useEffect(() => { load(null, true); }, [state, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const next = Math.min(...items.filter((p) => p.state === "awaiting_review")
      .map((p) => Date.parse(p.expires_at)).filter((time) => time > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [items, now]);
  const visible = items.map((p) => p.state === "awaiting_review" && Date.parse(p.expires_at) <= now
    ? { ...p, state: "expired" } : p).filter((p) => !state || p.state === state);
  return { items: visible, more: () => load(cursor), done, error, loading };
}

export default function Decisions({ path }: { path: string }) {
  const q = query();
  const [state, setState] = useState<string | undefined>(q.get("state") ?? "awaiting_review");
  const focusConflict = q.get("conflict");
  const inbox = usePagedProposals(state);
  const conf = useResource((a) => a.conflicts());
  const graph = useResource((a) => a.graph(100));
  const findings = conf.last?.data.findings ?? [];
  const groups = useMemo(() => {
    const g = new Map<string, ProposalSummary[]>();
    for (const p of inbox.items) for (const c of p.conflicts.length ? p.conflicts : ["none"]) { if (!g.has(c)) g.set(c, []); g.get(c)!.push(p); }
    return [...g.entries()].sort(([a], [b]) => (a === focusConflict ? -1 : b === focusConflict ? 1 : 0));
  }, [inbox.items, focusConflict]);
  return (
    <AppShell path={path} title="Decisions" crumbs={<><span>Founder</span><span aria-hidden="true">/</span><b>Decisions</b></>}>
      <div className="page inbox-page">
        <div>
          <h1 className="page-h">{inbox.items.length ? <>{groups.length} decision{groups.length === 1 ? "" : "s"} <span className="serif">need you.</span></> : "Decisions"}</h1>
          <p className="page-lead">Nothing runs until you approve one exact option.</p>
        </div>
        <label className="row small">Show
          <select value={state ?? ""} onChange={(e) => setState(e.target.value || undefined)}>
            <option value="awaiting_review">Waiting for you</option><option value="">All</option>
            {STATES.slice(1).map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
          </select>
        </label>
        {inbox.error && <StateNote result={{ ok: false, status: inbox.error.status as "unavailable", reason: inbox.error.reason }} what="Founder inbox" />}
        {!inbox.error && !inbox.loading && inbox.items.length === 0 && (
          <Empty title={state ? `No proposals in “${state.replace(/_/g, " ")}”` : "No proposals"} mascot="blink">This is the complete result for this filter: the backend returned an empty page with no further cursor.</Empty>
        )}
        {groups.map(([cid, items]) => <ConflictGroup key={cid} cid={cid} items={items} finding={findings.find((f) => f.id === cid)} projection={graph.last?.data ?? null} focus={cid === focusConflict} />)}
        {!inbox.done && <button type="button" className="btn btn--outline" onClick={inbox.more} disabled={inbox.loading}>{inbox.loading ? "Loading…" : "Load more proposals"}</button>}
      </div>
    </AppShell>
  );
}

function ConflictGroup({ cid, items, finding, projection, focus }: { cid: string; items: ProposalSummary[]; finding?: Finding; projection: GraphProjection | null; focus: boolean }) {
  const entities = projection?.entities ?? [];
  const comparable = items.filter((p) => p.state === "awaiting_review");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(comparable.slice(0, 3).map((p) => p.id)));
  const selected = comparable.filter((p) => picked.has(p.id));
  const refs = selected.map((p) => `${p.id}:${p.version}`).join(",");
  const depts = useMemo(() => {
    if (!projection || !finding) return [];
    const m = deriveMembership(projection);
    return [...new Set(finding.entity_ids.map((id) => m.get(id)?.dept ?? "unassigned"))];
  }, [projection, finding]);
  return (
    <section className={`dec${focus ? " is-focus" : ""}`} aria-label={finding ? `${finding.detector} decision` : "Decision"}>
      <div className="dec-main">
        <div className="row">
          {finding ? <Mark kind={finding.classification === "confirmed" ? "confirmed" : finding.classification === "potential" ? "potential" : "unknown"}>{finding.classification === "confirmed" ? "Conflict" : finding.classification === "potential" ? "Possible conflict" : "Unknown"}</Mark> : <Mark kind="unknown">Not in the current read</Mark>}
          {depts.map((d) => <span key={d} className={`dep dep-${d}`} style={{ cursor: "default" }}><span className="dep-dot" />{DEPT_LABEL[d]}</span>)}
        </div>
        <p className="dec-h">{finding ? findingSentence(finding, entities) : "This finding is not in the current conflict read. It may be resolved."}</p>
        {finding && <FindingVisual f={finding} entities={entities} />}
      </div>
      <div className="dec-opts">
        <div className="label">{items.length} option{items.length === 1 ? "" : "s"}</div>
        <ul>
          {items.map((p) => (
            <li key={p.id}>
              {p.state === "awaiting_review" && (
                <input type="checkbox" aria-label={`Include “${p.title}” in the comparison`} checked={picked.has(p.id)}
                  onChange={(e) => setPicked((s) => {
                    const n = new Set(comparable.filter((option) => s.has(option.id)).map((option) => option.id));
                    if (e.target.checked && n.size < 3) n.add(p.id);
                    else n.delete(p.id);
                    return n;
                  })} />
              )}
              <a href={href(`/app/review/${p.id}`)}>{p.title}</a>
              {p.state !== "awaiting_review" && stateMark(p.state)}
              {p.state === "awaiting_review" && <small>Expires {fmtDateTime(p.expires_at)}</small>}
            </li>
          ))}
        </ul>
        {comparable.length > 0 && (
          <a className={`btn btn--primary${selected.length ? "" : " is-disabled"}`} aria-disabled={!selected.length} href={selected.length ? href(`/app/futures?conflict=${cid}&p=${refs}`) : undefined}>
            <Glyph name="hypo" /> Compare {selected.length} in Parallel Futures
          </a>
        )}
        <details className="dec-d"><summary>Details</summary>
          <ul className="mono small">{items.map((p) => <li key={p.id}>{short(p.id)} · v{p.version} · source r{p.graph_revision} · {p.state} · {fmtDateTime(p.updated_at)}</li>)}</ul>
          {finding && <p className="mono small">{finding.detector} · rule v{finding.rule_version} · severity {finding.severity} · finding {short(finding.id, 12)}</p>}
        </details>
      </div>
    </section>
  );
}
