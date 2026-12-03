import { useState } from "react";
import type { Entity, Finding, GraphProjection } from "../adapter/contract";
import { useResource } from "../adapter/AdapterContext";
import { DEPT_LABEL, isAliased, storedTitle, titleOf, type Membership, type MembershipEvidence } from "../graph/model";
import { StructuredFields } from "./StructuredFields";
import { relationshipWords } from "../graph/path";
import { findingSentence, fmtDateTime, keyFact, short } from "../graph/present";
import { KindIcon, Mark, Verif } from "../lib/glyphs";
import { href } from "../lib/router";
import { StateNote } from "../lib/ui";
import { FindingVisual } from "./FindingVisual";

function membershipBasis(m?: MembershipEvidence) {
  if (!m || m.basis === "none") return "no owner recorded";
  if (m.basis === "agent_performs") return "derived from the agent that performs it";
  if (m.basis === "founder_kind") return "derived from the record type";
  return m.quality === "inferred" ? "derived from a responsibility link" : "from a recorded responsibility link";
}

/** Selected record: Summary · Relationships · Sources and history. Technical identifiers live in the last tab. */
export function Inspector({ entity, membership, findings, projection }: { entity: Entity; membership?: Membership; findings: Finding[]; projection: Pick<GraphProjection, "entities" | "relationships"> }) {
  const [tab, setTab] = useState<"summary" | "relationships" | "sources">("summary");
  const ctx = useResource((a) => a.context(entity.id), [entity.id]);
  const hist = useResource((a) => (tab === "sources" ? a.history(entity.id) : Promise.resolve({ ok: false, status: "unavailable", reason: "not requested" } as const)), [entity.id, tab]);
  const mine = findings.filter((f) => f.entity_ids.includes(entity.id) && !["resolved_by_state", "no_longer_applicable"].includes(f.state) && f.classification !== "clear");
  const cur = entity.current;
  const dept = membership?.dept ?? "unassigned";
  const name = (id: string) => { const e = projection.entities.find((x) => x.id === id); return e ? titleOf(e) : id; };
  const tabs = [["summary", "Summary"], ["relationships", "Relationships"], ["sources", "Sources and history"]] as const;
  const rels = ctx.result?.ok ? ctx.result.data.relationships : [];
  return (
    <div className="ins">
      <div className="ins-k">
        <span className={`gn-ic dep-${dept}`} style={{ width: 28, height: 28, borderRadius: 8, display: "grid", placeItems: "center", background: "var(--c-bg)", color: "var(--c-ink)" }}><KindIcon kind={entity.kind} /></span>
        <span className="label">{entity.kind} · {DEPT_LABEL[dept]}</span>
      </div>
      <h2 className="ins-t">{titleOf(entity)}</h2>
      {keyFact(entity) && <div className="ins-sub">{keyFact(entity)}</div>}
      {isAliased(entity) && <div className="ins-alias small">Display name. Stored title: <span className="mono">{storedTitle(entity)}</span></div>}
      <div className="tabs ins-tabs" role="tablist" aria-label="Record details">
        {tabs.map(([k, l]) => <button key={k} type="button" role="tab" id={`tab-${k}`} aria-controls={`pane-${k}`} aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="ins-pane" role="tabpanel" id={`pane-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "summary" && (<>
          {mine.map((f) => (
            <div key={f.id} className={`ins-find is-${f.classification}`}>
              <Mark kind={f.classification === "confirmed" ? "confirmed" : f.classification === "potential" ? "potential" : "unknown"}>{f.classification === "confirmed" ? "Conflict" : f.classification === "potential" ? "Possible conflict" : "Unknown"}</Mark>
              <p>{findingSentence(f, projection.entities)}</p>
              <FindingVisual f={f} entities={projection.entities} />
            </div>
          ))}
          {mine.length === 0 && <p className="muted small">No open conflict involves this record.</p>}
          <div className="ins-act">
            <a className="btn btn--primary btn--sm" href={href(`/app/blast/${encodeURIComponent(entity.id)}`)}>See what it affects</a>
            {mine.some((f) => f.founder_review) && <a className="btn btn--outline btn--sm" href={href(`/app/decisions?conflict=${mine[0].id}`)}>Review decisions</a>}
          </div>
          <dl className="facts">
            <StructuredFields fields={(cur?.fields ?? {}) as Record<string, unknown>} entities={projection.entities} />
            {entity.capacity != null && <><dt>Capacity</dt><dd>{entity.available} of {entity.capacity} {entity.unit} available</dd></>}
            <dt>Department</dt><dd>{DEPT_LABEL[dept]} <span className="muted">({membershipBasis(membership)})</span>
              {membership?.verification && <Verif v={membership.verification} />}
              {membership?.alternatives?.length ? <ul>{membership.alternatives.map((m, i) =>
                <li key={i}>{DEPT_LABEL[m.dept]} · {membershipBasis(m)}{m.verification && <Verif v={m.verification} />}</li>)}</ul> : null}
            </dd>
            <dt>Recorded as</dt><dd>{cur ? <Verif v={cur.verification} /> : "—"}</dd>
          </dl>
        </>)}
        {tab === "relationships" && (
          <div className="rel2">
            {(!ctx.last || (ctx.result && !ctx.result.ok)) && <StateNote result={ctx.result} what="Relationships" />}
            {ctx.result?.ok && rels.length === 0 && <p className="muted">No relationships recorded for this record.</p>}
            {rels.map((r) => {
              const out = r.subject_id === entity.id;
              return (
                <div key={r.id} className="rel2-r">
                  <span className={`rel2-n${out ? " is-me" : ""}`}>{name(r.subject_id)}</span>
                  <span className="rel2-k">{relationshipWords(r.kind)} →</span>
                  <span className={`rel2-n${!out ? " is-me" : ""}`}>{name(r.object_id)}</span>
                  {r.quality !== "direct" && <span className="chip">{r.quality}</span>}
                </div>
              );
            })}
            {ctx.result?.ok && ctx.result.data.truncated && <Mark kind="partial">More relationships exist than were returned</Mark>}
          </div>
        )}
        {tab === "sources" && (
          <div className="ev">
            <dl className="facts">
              <dt>Record</dt><dd className="mono">{entity.id}</dd>
              <dt>Stored title</dt><dd>{storedTitle(entity)}{isAliased(entity) && <span className="muted"> · shown as “{titleOf(entity)}”</span>}</dd>
              <dt>Source</dt><dd className="mono">{cur ? `${cur.source_namespace} · rev ${cur.source_revision}` : "—"}</dd>
              <dt>Revision</dt><dd className="mono">{short(cur?.id, 12)}</dd>
              <dt>Effective</dt><dd className="mono">{fmtDateTime(cur?.effective_at)}</dd>
              <dt>Ingested</dt><dd className="mono">{fmtDateTime(cur?.ingested_at)}</dd>
              <dt>Evidence</dt><dd className="mono">{(cur?.evidence_ids ?? []).map((e) => short(e, 12)).join(", ") || "none returned"}</dd>
            </dl>
            <details className="sf-tech" style={{ marginTop: 10 }}><summary>Current fields as returned</summary><pre className="sf-pre">{JSON.stringify(cur?.fields ?? null, null, 2)}</pre></details>
            {hist.result?.ok && <h3 className="label" style={{ marginTop: 14 }}>History</h3>}
            {hist.result?.ok && hist.result.data.revisions.map((r) => (
              <div key={r.id} className="ev-r">
                <b>{String(r.fields.title ?? entity.id)}</b>
                <span className="small">{fmtDateTime(r.effective_at)} · <Verif v={r.verification} /></span>
                <span className="mono">{Object.entries(r.fields).filter(([k, v]) => v != null && k !== "title" && typeof v !== "object").map(([k, v]) => `${k.replace(/_at$/, "")} ${/_at$/.test(k) ? String(v).slice(0, 10) : v}`).join(" · ")}{Object.values(r.fields).some((v) => v && typeof v === "object") ? " · structured fields above" : ""}</span>
              </div>
            ))}
            {hist.result && !hist.result.ok && hist.result.reason !== "not requested" && <StateNote result={hist.result} what="History" />}
            {rels.flatMap((r) => r.evidence_ids.map((ev) => <div key={r.id + ev} className="mono small muted">{name(r.subject_id)} {r.kind} {name(r.object_id)} · ev {short(ev, 10)}</div>))}
          </div>
        )}
      </div>
    </div>
  );
}
