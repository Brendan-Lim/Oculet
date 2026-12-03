import { useEffect, useMemo, useState } from "react";
import { useAdapter, useResource } from "../adapter/AdapterContext";
import type { Branch, Entity, Finding, Relationship, Result, Simulation } from "../adapter/contract";
import { titleOf } from "../graph/model";
import { fmtDate, fmtDateTime, short } from "../graph/present";
import { Mascot } from "../brand/Mascot";
import { Glyph, Mark, ProvenanceBadge } from "../lib/glyphs";
import { href, query } from "../lib/router";
import { PathChain } from "../lib/viz";
import { AppShell } from "./AppShell";
import { BranchStateGraph, SourceGraph } from "./FutureGraphs";

const OP_WORDS: Record<string, string> = {
  revise_milestone: "Move", revise_commitment: "Move", withdraw_commitment: "Withdraw", reserve_capacity: "Reserve",
  release_capacity: "Release", gmail_draft: "Prepare an unsent Gmail test draft", github_milestone_title: "Retitle the GitHub test milestone",
};
export function opText(op: Record<string, unknown>, entities: Entity[]) {
  const name = (id: unknown) => { const e = entities.find((x) => x.id === id); return e ? titleOf(e) : String(id); };
  const k = String(op.kind);
  if (k === "revise_milestone" || k === "revise_commitment") return `${OP_WORDS[k]} ${name(op.target)} to ${fmtDate(String(op.date))}`;
  if (k === "withdraw_commitment") return `Withdraw ${name(op.target)}`;
  if (k === "reserve_capacity") return `Reserve ${op.quantity} ${String(op.unit ?? "").replace(/_/g, " ")} of ${name(op.target)}`;
  if (k === "gmail_draft" || k === "github_milestone_title") return OP_WORDS[k];
  return `${k.replace(/_/g, " ")} · ${name(op.target)}`;
}
/** Plain-language text for the backend's comparison refusals. The code itself stays visible as a technical line. */
const REFUSALS: [RegExp, string][] = [
  [/proposal_expired/, "One of these options expired. Open Decisions to review the options still available."],
  [/proposal_already_decided/, "One of these options already has a decision. Open Decisions to review the options still available."],
  [/proposal_not_awaiting_review/, "One of these options is no longer waiting for review. Open Decisions to compare the options that are open now."],
  [/proposal_version_unavailable/, "One of these options has a newer version. Open Decisions to compare the current versions."],
  [/simulation_queue_full|simulation_worker_unavailable/, "The isolated comparison worker is busy. Try again in a moment."],
  [/simulation_(time|result|input|branch)_limit/, "This comparison exceeded the local safety limits, so it was stopped before returning partial results."],
  [/simulation_worker_(failed|invalid_result)/, "The isolated comparison stopped without a valid result. Nothing live was changed."],
  [/graph_unavailable/, "The local business graph is not available right now."],
];
export function refusalText(reason: string) {
  const hit = REFUSALS.find(([re]) => re.test(reason));
  return { text: hit ? hit[1] : "The local Oculet API refused this comparison.", code: reason.replace(/^"|"$/g, "") };
}
const hasUncertainty = (u: unknown) => !!u && (Array.isArray(u) ? u.length > 0 : typeof u === "object" && Object.keys(u as object).length > 0);
export const isExternal = (op: Record<string, unknown>) => ["gmail_draft", "github_milestone_title"].includes(String(op.kind));

/** Parallel Futures: every branch comes from the same pinned source; the UI shows exactly the returned branches,
 *  in returned order, and never ranks them (in particular not by conflict count). */
export function FutureCards({ sim, titles, entities, relationships, findings, reviewHref, disabledReason, sourceProvenance, currentRevision }: {
  sim: Simulation; titles: Map<string, string>; entities: Entity[]; relationships?: Relationship[]; findings: Finding[];
  reviewHref?: (b: Branch) => string | null; disabledReason?: string | null; sourceProvenance?: string; currentRevision?: number;
}) {
  // The comparison result does not carry the pinned source records. Graphs are drawn from the current projection, so
  // they are shown only while the workspace is still at the pinned revision; otherwise the limitation is stated.
  const pinned = !!relationships && currentRevision === sim.source_graph_revision;
  const name = (id: string) => { const e = entities.find((x) => x.id === id); return e ? titleOf(e) : id; };
  const byRelationship = new Map(relationships?.map((r) => [r.id, r]));
  const fname = (f: Finding) => `${f.detector} ${f.classification}`;
  const n = sim.branches.length;
  const originalIds = new Set(sim.branches.flatMap((b) => b.original_conflicts));
  const fromBranches = sim.branches.flatMap((b) => [...b.remaining, ...b.resolved_or_no_longer_applicable]).filter((f) => originalIds.has(f.id));
  const original = [...new Map([...fromBranches, ...findings.filter((f) => originalIds.has(f.id))].map((f) => [f.id, f])).values()];
  return (
    <div className="fut-band" aria-label={`${n} hypothetical futures from revision ${sim.source_graph_revision}`}>
      <div className="fut-src fut-src--graph">
        <div className="row" style={{ justifyContent: "space-between" }}><b><Glyph name="pin" /> Shared starting point · revision {sim.source_graph_revision}</b>{pinned && sourceProvenance && <ProvenanceBadge p={sourceProvenance} />}</div>
        {pinned && <SourceGraph sim={sim} entities={entities} relationships={relationships!} original={original} />}
        {relationships && !pinned && currentRevision !== undefined && (
          <p className="note fut-unpinned"><Glyph name="stale" /> Graph view unavailable: the workspace is now at r{currentRevision}. The comparison does not keep the r{sim.source_graph_revision} records, so Oculet will not draw today's records as the starting point. The returned outcomes below are unchanged.</p>
        )}
        <details className="dec-d">
          <summary>Source fingerprint and measurements</summary>
          <div className="digest">fingerprint {short(sim.source_state_fingerprint, 16)}… · evaluated {fmtDateTime(sim.evaluated_at)}</div>
          <div className="digest">{Object.entries(sim.measurements).filter(([k]) => /nodes|relationships|total_ms|snapshot_ms/.test(k)).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(" · ")}</div>
        </details>
      </div>
      <svg className="fut-lines" viewBox="0 0 300 56" preserveAspectRatio="none" aria-hidden="true">
        {sim.branches.map((_, i) => { const x = n === 1 ? 150 : 30 + (240 * i) / (n - 1); return <path key={i} d={`M150 2 C150 30 ${x} 26 ${x} 54`} fill="none" stroke="var(--hypo)" strokeWidth="1.6" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />; })}
        <circle cx="150" cy="3" r="3" fill="var(--ink)" />
      </svg>
      <div className="fut-cards">
        {sim.branches.map((b, i) => {
          const ext = (b.operations as Record<string, unknown>[]).filter(isExternal);
          const link = reviewHref?.(b);
          return (
            <article key={b.id} className="fut" aria-labelledby={`fut-${b.id}`}>
              <span className="fut-k"><Glyph name="hypo" /> Hypothetical {i + 1}</span>
              <h3 id={`fut-${b.id}`}>{titles.get(b.proposal_id) ?? "Proposal " + short(b.proposal_id)}</h3>
              {pinned && <BranchStateGraph sim={sim} branch={b} entities={entities} relationships={relationships} />}
              <div className={`fut-elig ${b.eligible_for_approval ? "is-ok" : "is-no"}`}><Glyph name={b.eligible_for_approval ? "clear" : "blocked"} /> {b.eligible_for_approval ? "Eligible for founder approval" : "Not eligible for approval"}</div>
              <div className="row">
                {b.resolved_or_no_longer_applicable.map((f) => <Mark key={f.id} kind="clear">{f.detector} {f.state === "no_longer_applicable" ? "no longer applicable" : "cleared"}</Mark>)}
                {b.remaining.map((f) => <Mark key={f.id} kind={f.classification === "confirmed" ? "confirmed" : "potential"}>{fname(f)} remains</Mark>)}
                {b.new_or_worsened.map((f) => <Mark key={f.id} kind="confirmed">New: {fname(f)}</Mark>)}
              </div>
              <ul className="fut-ops" aria-label="What changes">{(b.operations as Record<string, unknown>[]).map((op, j) => <li key={j}>{opText(op, entities)}{isExternal(op) ? " · external" : ""}</li>)}</ul>
              <p className="consequence">
                {b.affected_commitments.length ? `Changes ${b.affected_commitments.map(name).join(", ")}. ` : "No commitment changes. "}
                {b.new_or_worsened.length ? `${b.new_or_worsened.length} new conflict${b.new_or_worsened.length === 1 ? "" : "s"}.`
                  : (b.coverage as { complete?: boolean }).complete ? "No new conflicts in the evaluated rules." : "No new conflicts found in the bounded scope evaluated."}
              </p>
              {ext.length > 0 && <div className="note note--sim"><Glyph name="lock" /> Requires {ext.length} external write{ext.length === 1 ? "" : "s"} ({ext.map((o) => String(o.kind).replace(/_/g, " ")).join(", ")}). Runs only if this workspace holds a write permit.</div>}
              {hasUncertainty(b.uncertainty) && <div className="note"><Glyph name="unknown" /> Uncertainty: {JSON.stringify(b.uncertainty)}</div>}
              <details className="dec-d">
                <summary>Details</summary>
                <dl className="facts">
                  <dt>Departments</dt><dd>{b.affected_departments.join(", ") || "none recorded"}</dd>
                  <dt>Policy</dt><dd>{(b.policy_outcomes as { decision: string; operation: string }[]).map((p) => `${p.operation.replace(/_/g, " ")}: ${p.decision}`).join(" · ") || "—"}</dd>
                  <dt>Coverage</dt><dd>{(b.coverage as { complete?: boolean }).complete ? "complete" : "bounded or incomplete"} · {(b.coverage as { path_count?: number }).path_count ?? "?"} paths</dd>
                  <dt>Needs</dt><dd>{b.necessary_decisions.map((d) => d.replace(/_/g, " ")).join(", ")}</dd>
                </dl>
                {Object.values(b.dependency_paths).flat().map((p, index) =>
                  <PathChain key={index} path={p} relationships={byRelationship} name={name} />)}
                <div className="digest">branch {b.id}</div>
                <div className="digest">operation digest {b.operation_digest}</div>
                <div className="digest">proposal {b.proposal_id} v{b.proposal_version} · source r{b.source_graph_revision} · {short(b.source_state_fingerprint, 16)}</div>
                <div className="digest">runtime {b.runtime_ms} ms · external effects during comparison: {b.external_effects}</div>
              </details>
              {!b.eligible_for_approval && <p className="note"><Glyph name="blocked" /> Not eligible for approval{b.failure ? `: ${JSON.stringify(b.failure)}` : ""}.</p>}
              {link ? <a className="btn btn--primary" href={link}>Review this exact future</a>
                : <button type="button" className="btn btn--primary" disabled title={disabledReason ?? "Not eligible"}>Review this exact future</button>}
            </article>
          );
        })}
      </div>
      <p className="small fut-foot">Not ranked. Each outcome ran in its own copy of r{sim.source_graph_revision}; nothing live was touched.</p>
    </div>
  );
}

/** The public demo has no founder inbox: Parallel Futures runs inside each guided scenario (stage 7). */
const GUIDED_FUTURES: [string, string][] = [["Broken launch", "/demo/launch/7"], ["Double-spent budget", "/demo/budget/7"], ["Prospect risk", "/demo/prospect/7"]];
function GuidedFuturesLinks() {
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 10 }}>
      {GUIDED_FUTURES.map(([label, to]) => <a key={to} className="btn btn--outline btn--sm" href={href(to)}>{label}</a>)}
    </div>
  );
}

export default function ParallelFutures({ path }: { path: string }) {
  const q = query();
  const { adapter, caps } = useAdapter();
  const refs = (q.get("p") ?? "").split(",").filter(Boolean).map((s) => { const [id, v] = s.split(":"); return { id, version: Number(v) }; });
  const conflict = q.get("conflict");
  const [sim, setSim] = useState<Result<Simulation> | null>(null);
  const [nonce, setNonce] = useState(0);
  // A link to another comparison changes only the query, so the page stays mounted: reload on navigation.
  // (The page's own replaceState below does not fire hashchange.)
  const [nav, setNav] = useState(0);
  useEffect(() => {
    const on = () => setNav((n) => n + 1);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const graph = useResource((a) => a.graph(100));
  const conf = useResource((a) => a.conflicts());
  const inbox = useResource((a) => a.proposals(null));
  const titles = useMemo(() => new Map((inbox.last?.data.proposals ?? []).map((p) => [p.id, p.title])), [inbox.last]);

  const existingSim = q.get("sim");
  const selected = refs.length > 0 || !!existingSim;
  const publicDemo = __OCULET_MODE__ === "public";

  useEffect(() => {
    let live = true;
    const existing = q.get("sim");
    setSim(null);
    if (!refs.length && !existing) return; // nothing selected: there is no comparison to load
    (existing && (nonce === 0 || !refs.length) ? adapter.simulation(existing) : adapter.simulate(refs)).then((r) => {
      if (!live) return;
      setSim(r);
      if (r.ok && !existing) history.replaceState(null, "", location.href.split("#")[0] + "#" + path + "?" + new URLSearchParams({ ...Object.fromEntries(q), sim: r.data.id }).toString());
    });
    return () => { live = false; };
  }, [nonce, nav]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = sim?.ok ? sim.data : null;
  const expired = (refs.length && inbox.last) ? (inbox.last.data.proposals.filter((p) => refs.some((r) => r.id === p.id)).some((p) => p.state !== "awaiting_review")) : false;
  const stale = s ? s.state !== "evaluated" || (graph.last ? graph.last.data.graph_revision !== s.source_graph_revision : false) : false;
  const finding = conf.last?.data.findings.find((f) => f.id === conflict);
  return (
    <AppShell path={path} title="Parallel Futures" crumbs={<>
      {publicDemo ? <span>Workspace</span> : <a href={href("/app/decisions")}>Decisions</a>}
      <span aria-hidden="true">/</span>
      {finding && <><span>{finding.detector}</span><span aria-hidden="true">/</span></>}
      <b>Parallel Futures</b>
    </>}>
      <div className="page">
        <div className="row" style={{ alignItems: "flex-end", justifyContent: "space-between" }}>
          <div>
            <div className="label">Parallel Futures{finding ? ` · ${finding.detector}` : ""}</div>
            <h1 className="page-h">{s ? (s.branches.length === 1 ? "One future" : s.branches.length === 2 ? "Two futures" : s.branches.length === 3 ? "Three futures" : `${s.branches.length} futures`) : "Futures"} <span className="hypo">from the same moment.</span></h1>

          </div>
          <Mascot state="futures" scale={3} label="Oculet, the cyclops, looking across the futures" />
        </div>
        {!selected && caps && (
          <div className="state-note" role="status"><Glyph name="unknown" size={14} /><div>
            <b>No comparison selected</b>
            {publicDemo
              ? <><p>In the public demo, Parallel Futures runs inside each guided scenario. Open one to compare its outcomes in your browser.</p><GuidedFuturesLinks /></>
              : <p>Choose the proposals to compare in <a href={href("/app/decisions")}>Decisions</a>.</p>}
          </div></div>
        )}
        {sim && !sim.ok && publicDemo && (
          <div className="state-note" role="status"><Glyph name="unknown" size={14} /><div>
            <b>This comparison link opens in the local application</b>
            <p>Comparisons of founder proposals need the local founder inbox, which the public demo does not have. Each guided scenario runs Parallel Futures in your browser.</p>
            <GuidedFuturesLinks />
          </div></div>
        )}
        {sim && !sim.ok && !publicDemo && sim.status === "not_found" && (
          <div className="state-note is-not_found" role="alert"><Glyph name="unknown" size={14} /><div>
            <b>Comparison not found</b>
            <p>This link does not match a comparison in this workspace. Open <a href={href("/app/decisions")}>Decisions</a> to run a new comparison.</p>
            <div className="digest">technical reason: {refusalText(sim.reason).code}</div>
          </div></div>
        )}
        {sim && !sim.ok && !publicDemo && sim.status !== "not_found" && (
          <div className="state-note" role="alert"><Glyph name="stale" size={14} /><div>
            <b>{sim.status === "unavailable" ? "This comparison is no longer available" : "The comparison could not run"}</b>
            <p>{sim.reason.includes("simulation_evicted") ? "This comparison aged out of local retention. Run it again to compare current records."
              : sim.status === "unavailable" ? "Open Decisions to run a new comparison for this workspace." : refusalText(sim.reason).text}</p>
            {sim.status !== "unavailable" && <div className="digest">technical reason: {refusalText(sim.reason).code}</div>}
            {refs.length > 0 && <button type="button" className="btn btn--outline btn--sm" onClick={() => setNonce((n) => n + 1)}>Compare again</button>}
          </div></div>
        )}
        {!sim && selected && <div className="state-note" role="status"><span className="spinner" aria-hidden="true" />Comparing in isolated stores…</div>}
        {s && (stale || expired) && (
          <div className="note" role="alert" style={{ background: "var(--potential-tint)", color: "var(--potential)" }}>
            <Glyph name="stale" /> <b>{stale ? "Stale" : "Expired"}:</b> {stale ? `the business state moved from r${s.source_graph_revision}${graph.last ? ` to r${graph.last.data.graph_revision}` : ""}.` : "an option is no longer waiting for review."} Kept for reference; it can't be approved. <button type="button" className="btn btn--outline btn--sm" onClick={() => setNonce((n) => n + 1)} disabled={!refs.length}>Run a fresh comparison</button>
          </div>
        )}
        {s && (
          <FutureCards sim={s} titles={titles} sourceProvenance={graph.last?.data.provenance} entities={graph.last?.data.entities ?? []} relationships={graph.last?.data.relationships} currentRevision={graph.last?.data.graph_revision} findings={conf.last?.data.findings ?? []}
            disabledReason={stale || expired ? "This comparison is stale; run a fresh comparison" : null}
            reviewHref={(b) => (stale || expired || !b.eligible_for_approval ? null : href(`/app/review/${b.proposal_id}?sim=${s.id}&branch=${b.id}&digest=${b.operation_digest}&v=${b.proposal_version}`))} />
        )}
      </div>
    </AppShell>
  );
}
