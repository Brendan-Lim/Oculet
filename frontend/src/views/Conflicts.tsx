import { useMemo, useState } from "react";
import { useResource } from "../adapter/AdapterContext";
import type { Entity, Finding, GraphProjection } from "../adapter/contract";
import { DEPT_LABEL, deriveMembership, titleOf } from "../graph/model";
import { findingSentence, fmtDateTime, short } from "../graph/present";
import { Mark } from "../lib/glyphs";
import { href } from "../lib/router";
import { Empty, ReadStamp, StateNote } from "../lib/ui";
import { PathChain } from "../lib/viz";
import { AppShell } from "./AppShell";
import { stateMark } from "./Decisions";
import { FindingVisual } from "./FindingVisual";

const CLASSES: Record<string, string> = {
  "CF-01": "Timeline", "CF-02": "Budget", "CF-03": "Resource", "CF-04": "Policy",
  "CF-05": "Commitment", "CF-06": "Stale assumption", "CF-07": "Duplicate work", "CF-08": "Contradictory information",
};
const GROUPS = [["confirmed", "Conflicts"], ["potential", "Possible conflicts · need review"], ["unknown", "Unknown · evidence missing"], ["clear", "Resolved or satisfied"]] as const;

export default function Conflicts({ path }: { path: string }) {
  const conf = useResource((a) => a.conflicts());
  const cov = useResource((a) => a.coverage());
  const graph = useResource((a) => a.graph(100));
  const findings = conf.last?.data.findings ?? [];
  const proj = graph.last?.data ?? null;
  const open = findings.filter((f) => f.classification !== "clear").length;
  const bounded = cov.last ? (cov.last.data.bounded_events as unknown[]).length : 0;
  return (
    <AppShell path={path} title="Conflicts" stamp={<ReadStamp revision={conf.last?.data.graph_revision} readAt={conf.last?.readAt} loading={conf.loading} />}
      crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Conflicts</b></>}>
      <div className="page">
        <div>
          <h1 className="page-h">{open ? <>{open} open <span className="serif">conflict{open === 1 ? "" : "s"}.</span></> : "No open conflicts."}</h1>
          {(conf.last?.data.completeness !== "evaluated" || bounded > 0 || cov.last?.data.truncated) && conf.last && (
            <p className="note"><Mark kind="partial">Partial check</Mark> Evaluation {conf.last.data.completeness}{bounded ? ` · ${bounded} events checked only within bounds` : ""}{cov.last?.data.truncated ? " · coverage list truncated" : ""}.</p>
          )}
        </div>
        {(!conf.last || (conf.result && !conf.result.ok)) && <StateNote result={conf.result} what="Conflicts" />}
        {conf.last && findings.length === 0 && <Empty title="No conflicts in the checked scope" />}
        {GROUPS.map(([k, label]) => {
          const list = findings.filter((f) => (k === "unknown" ? !["confirmed", "potential", "clear"].includes(f.classification) : f.classification === k));
          if (!list.length) return null;
          return (
            <section key={k} aria-label={label}>
              <h2 className="label" style={{ margin: "4px 0 10px" }}>{label} · {list.length}</h2>
              <div style={{ display: "grid", gap: 12 }}>{list.map((f) => <ConflictCard key={f.id} f={f} proj={proj} />)}</div>
            </section>
          );
        })}
      </div>
    </AppShell>
  );
}

function ConflictCard({ f, proj }: { f: Finding; proj: GraphProjection | null }) {
  const [open, setOpen] = useState(false);
  const hist = useResource((a) => (open ? a.conflictHistory(f.id) : Promise.resolve({ ok: false as const, status: "unavailable" as const, reason: "closed" })), [open, f.id]);
  const ents: Entity[] = proj?.entities ?? [];
  const relationships = useMemo(() => new Map(proj?.relationships.map((r) => [r.id, r])), [proj]);
  const name = (id: string) => { const e = ents.find((x) => x.id === id); return e ? titleOf(e) : id; };
  const depts = useMemo(() => { if (!proj) return []; const m = deriveMembership(proj); return [...new Set(f.entity_ids.map((id) => m.get(id)?.dept ?? "unassigned"))]; }, [proj, f]);
  const tone = f.classification === "confirmed" ? "confirmed" : f.classification === "potential" ? "potential" : f.classification === "clear" ? "clear" : "unknown";
  return (
    <article className={`cfc cfc--${tone}`}>
      <div className="cfc-main">
        <div className="row">
          <Mark kind={tone as "confirmed"}>{CLASSES[f.detector] ?? f.detector} · {tone === "clear" ? "resolved" : f.classification}</Mark>
          {stateMark(f.state)}
          {depts.map((d) => <span key={d} className={`dep dep-${d}`} style={{ cursor: "default" }}><span className="dep-dot" />{DEPT_LABEL[d]}</span>)}
        </div>
        <p className="dec-h">{findingSentence(f, ents)}</p>
        <FindingVisual f={f} entities={ents} />
        {f.dependency_paths.map((p, i) => <PathChain key={i} path={p} name={name} relationships={relationships} conflictEnd={tone === "confirmed"} />)}
        {f.dependency_paths.some((p) => p.uncertain) && <Mark kind="partial">Part of this path is uncertain</Mark>}
      </div>
      <div className="row cfc-act">
        <a className="btn btn--outline btn--sm" href={href(`/app/blast/${encodeURIComponent(f.entity_ids[f.entity_ids.length - 1])}`)}>Investigate impact</a>
        {f.founder_review && tone !== "clear" && <a className="btn btn--primary btn--sm" href={href(`/app/decisions?conflict=${f.id}`)}>Compare solutions</a>}
        <button type="button" className="btn btn--ghost btn--sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide details" : "Details"}</button>
      </div>
      {open && (
        <div className="cfc-d">
          <dl className="kv">
            <dt>Rule</dt><dd>{f.detector} {CLASSES[f.detector]} · v{f.rule_version} · {f.constraint} · {f.explanation}</dd>
            <dt>Confidence</dt><dd>{f.classification} · {f.completeness} · based on {f.fact_categories.map((c) => c.replace(/_/g, " ")).join(", ")}</dd>
            <dt>Severity</dt><dd>{f.severity}</dd>
            {f.next_step && <><dt>Next step</dt><dd>{f.next_step}</dd></>}
            <dt>Evidence</dt><dd className="mono">{f.evidence_ids.map((e) => short(e, 10)).join(", ")}</dd>
            <dt>Updated</dt><dd className="mono">r{f.graph_revision} · {fmtDateTime(f.updated_at)}</dd>
          </dl>
          {hist.result && !hist.result.ok && hist.result.reason !== "closed" && <StateNote result={hist.result} what="Finding history" />}
          {hist.result?.ok && <pre className="mono small" style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto", background: "var(--canvas)", padding: 10, borderRadius: 10 }}>{JSON.stringify(hist.result.data, (_k, v) => (typeof v === "string" && v.length > 40 && /^[a-f0-9]+$/.test(v) ? short(v, 12) + "…" : v), 2)}</pre>}
        </div>
      )}
    </article>
  );
}
