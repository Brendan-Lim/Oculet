import { useMemo, useState } from "react";
import { useResource } from "../adapter/AdapterContext";
import type { BlastRadius as BR, DependencyPath, Entity, Finding, GraphProjection, Relationship } from "../adapter/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import { GraphLegend } from "../graph/GraphLegend";
import { layoutIslands } from "../graph/layout";
import { titleOf } from "../graph/model";
import { pathHops, relationshipWords } from "../graph/path";
import { findingSentence, keyFact, marksFromFindings, short } from "../graph/present";
import { Glyph, Mark, Verif } from "../lib/glyphs";
import { href } from "../lib/router";
import { useSequence } from "../lib/sequence";
import { ReadStamp, StateNote } from "../lib/ui";
import { AppShell } from "./AppShell";

export interface PathView { n: number; end: Entity; path: DependencyPath; finding: Finding | null; state: "confirmed" | "potential" | "unknown" | "incomplete" | "clear" }

/** Associate each returned path with the returned findings that name both its root and its end record. Presentation
 *  join only: classifications come from the backend findings; nothing is evaluated here. */
export function pathViews(br: Pick<BR, "affected" | "completeness" | "root">, findings: Finding[]): PathView[] {
  const out: PathView[] = [];
  const evaluated = typeof br.completeness === "string" ? br.completeness === "evaluated" : false;
  for (const a of br.affected) for (const p of a.paths) {
    const end = p.entity_ids[p.entity_ids.length - 1];
    const f = findings.find((x) => x.entity_ids.includes(end) && x.entity_ids.includes(br.root.id) && !["resolved_by_state", "no_longer_applicable"].includes(x.state)) ?? null;
    const state = p.uncertain ? "incomplete" : f ? (f.classification === "confirmed" ? "confirmed" : f.classification === "potential" ? "potential" : "unknown") : evaluated ? "clear" : "unknown";
    out.push({ n: out.length + 1, end: a.entity, path: p, finding: f, state });
  }
  return out;
}

const STATE_MARK: Record<PathView["state"], JSX.Element> = {
  confirmed: <Mark kind="confirmed">Confirmed finding</Mark>,
  potential: <Mark kind="potential">Potential finding</Mark>,
  unknown: <Mark kind="unknown">Unknown</Mark>,
  incomplete: <Mark kind="partial">Incomplete path</Mark>,
  clear: <Mark kind="clear">No rule violated</Mark>,
};

export function PathCard({ v, root, rels, entities, stage, conflictText }: { v: PathView; root: Entity; rels: Map<string, Relationship>; entities: Entity[]; stage: "pending" | "active" | "done"; conflictText?: string }) {
  const name = (id: string) => { const e = entities.find((x) => x.id === id); return e ? titleOf(e) : id; };
  return (
    <li className={`pc${v.state === "confirmed" ? " is-conflict" : ""}${stage === "active" ? " is-active" : ""}${stage === "pending" ? " is-pending" : ""}`} aria-current={stage === "active" ? "step" : undefined}>
      <div className="pc-h"><span>{v.n}. {titleOf(v.end)}</span>{v.finding ? <Mark kind={v.state === "confirmed" ? "confirmed" : v.state === "potential" ? "potential" : "unknown"}>{v.state === "confirmed" ? "Conflict" : v.state === "potential" ? "Possible" : "Unknown"}</Mark> : STATE_MARK[v.state]}</div>
      <ol className="pc-s">
        <li><span className="pc-n">1</span><span><b>{name(v.path.entity_ids[0] ?? root.id)}</b> changed</span></li>
        {pathHops(v.path, rels).map(({ to, relation }, index) => (
          <li key={index}><span className="pc-n">{index + 2}</span><span>
            <b>{name(to)}</b> is reached. {relation
              ? `${name(relation.subject_id)} ${relationshipWords(relation.kind)} ${name(relation.object_id)}.`
              : "Relationship details unavailable."}
          </span></li>
        ))}
      </ol>
      {v.finding && <p className="pc-why">{conflictText}</p>}
      {v.state === "incomplete" && <p className="pc-why muted">Part of this path is uncertain.</p>}
      <details className="dec-d"><summary>Evidence</summary>
        {/* evidence_ids is the path's combined evidence set, not one entry per relationship: listed separately */}
        <div className="mono small">{v.path.relationship_ids.map((rid) => { const r = rels.get(rid); return <div key={rid}>{r ? `${r.subject_id} ${r.kind} ${r.object_id} · ${r.quality}` : `relationship ${short(rid)}`}</div>; })}</div>
        <div className="mono small">evidence for this path: {v.path.evidence_ids.map((e) => short(e)).join(", ") || "none returned"}</div>
        {root.current && <div className="mono small">change: {root.current.source_namespace} rev {root.current.source_revision}</div>}
      </details>
    </li>
  );
}

export default function BlastRadius({ path }: { path: string }) {
  const id = decodeURIComponent(path.split("/")[3] ?? "");
  const br = useResource((a) => a.blastRadius(id), [id]);
  const graph = useResource((a) => a.graph(100));
  const conf = useResource((a) => a.conflicts());
  const [tab, setTab] = useState<"paths" | "evidence" | "query">("paths");
  const narrow = typeof window !== "undefined" && window.matchMedia("(max-width: 700px)").matches;
  const [showGraph, setShowGraph] = useState(!narrow);

  const data = br.last?.data;
  const proj: GraphProjection | undefined = graph.last?.data;
  const findings = conf.last?.data.findings ?? [];
  const views = useMemo(() => (data ? pathViews(data, findings) : []), [data, findings]);
  const rels = useMemo(() => new Map((proj?.relationships ?? []).map((r) => [r.id, r])), [proj]);
  const layout = useMemo(() => (proj ? layoutIslands(proj, { targetAspect: 2.4 }) : null), [proj]);
  const marks = useMemo(() => marksFromFindings(findings), [findings]);
  const final = views.length + 2;            // 1 change · 2..n+1 paths · n+2 result
  const seq = useSequence(final, (s) => (s === 1 ? 1300 : 1500), { autoplay: true, resetKey: id + ":" + views.length });

  const revealed = views.filter((v) => v.n <= seq.stage - 1);
  const current = views.find((v) => v.n === seq.stage - 1);
  const highlight = useMemo(() => {
    if (!data) return undefined;
    const reached = new Set<string>(), hit = new Set<string>(), hot = new Set<string>(), conflictEdges = new Set<string>();
    for (const v of revealed) {
      v.path.entity_ids.forEach((x) => reached.add(x));
      v.path.relationship_ids.forEach((r) => (v.state === "confirmed" ? conflictEdges : hot).add(r));
      if (v.state === "confirmed" && v.finding) v.finding.entity_ids.forEach((x) => hit.add(x));
    }
    const root = data.root;
    const changed = seq.stage >= 1 ? new Map([[root.id, { now: keyFact(root) || "changed" }]]) : undefined;
    return { reached, hit, hotEdges: hot, conflictEdges, changed, focus: seq.stage >= 1 ? new Set([root.id, ...reached]) : undefined,
      impact: current ? { edgeIds: new Set(current.path.relationship_ids), play: seq.stage, runs: 1 } : undefined };
  }, [data, seq.stage, revealed.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Count distinct records with a confirmed finding (several paths can reach the same record).
  const confirmedEnds = [...new Map(views.filter((v) => v.state === "confirmed").map((v) => [v.end.id, v.end])).values()];
  const confirmedCount = confirmedEnds.length;
  const allCommitments = confirmedEnds.every((e) => e.kind === "Commitment");
  
  const completeness = data ? (typeof data.completeness === "string" ? data.completeness : JSON.stringify(data.completeness)) : "";
  const anyUncertain = views.some((v) => v.path.uncertain);
  const atLimit = data ? data.affected.length >= 40 : false;
  const bounded = !!data && (completeness !== "evaluated" || anyUncertain || atLimit);
  const boundedWhy = [completeness !== "evaluated" ? `coverage ${completeness}` : "", anyUncertain ? "some paths are uncertain" : "", atLimit ? "the result reached its 40-record limit" : ""].filter(Boolean).join(", ");
  const root = data?.root;
  const ents = proj?.entities ?? [];
  const steps = ["Change", ...views.map((v) => `Path ${v.n}`), "Result"];
  const involved = root ? [root.id, ...views.flatMap((v) => v.path.entity_ids)] : null;

  return (
    <AppShell path={path} title="Business Blast Radius" wide
      stamp={<ReadStamp revision={data?.graph_revision} readAt={br.last?.readAt} loading={br.loading} />}
      crumbs={<><a href={href("/app/graph")}>Company graph</a><span aria-hidden="true">/</span><b>Impact of {root ? titleOf(root) : id}</b></>}>
      {(!br.last || (br.result && !br.result.ok)) && <StateNote result={br.result} what="Blast Radius" />}
      {data && root && (
        <div className="br-layout">
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <section className="story" style={{ alignItems: "flex-start" }}>
              <div className="story-s">
                <div className="label">Business Blast Radius · from {titleOf(root)}</div>
                <h1 className="story-h" aria-live="polite">
                  Changing <b>{titleOf(root)}</b> reaches {data.affected.length} record{data.affected.length === 1 ? "" : "s"}
                  {confirmedCount ? <> and <span className="serif">{allCommitments ? "breaks" : "conflicts with"} {confirmedCount === 1 ? "one" : confirmedCount} recorded {allCommitments ? "commitment" : "record"}{confirmedCount === 1 ? "" : "s"}.</span></> : "."}
                </h1>
                <div className="row small" style={{ marginTop: 8 }}>
                  {root.current && <Verif v={root.current.verification} />}<span className="muted">{keyFact(root)}</span>
                </div>
              </div>
            </section>
            <div className="tools">
              <div className="br-controls">
                <button type="button" className="btn btn--primary" onClick={seq.stage >= final ? seq.replay : seq.run}>{seq.stage >= final ? "Replay" : seq.running ? "Running…" : "Run impact"}</button>
                <button type="button" className="btn btn--outline" onClick={seq.step} disabled={seq.stage >= final}>Step</button>
                <button type="button" className="btn btn--ghost" onClick={seq.skip} disabled={seq.stage >= final}>Skip to result</button>
              </div>
              <div className="br-steps" role="group" aria-label="Propagation stages">
                {steps.map((s, i) => <button key={s} type="button" aria-current={seq.stage === i + 1 ? "step" : undefined} onClick={() => seq.jump(i + 1)}>{i + 1} {s}</button>)}
              </div>
              {narrow && <button type="button" className="btn btn--outline btn--sm" aria-pressed={showGraph} onClick={() => setShowGraph((v) => !v)}>{showGraph ? "Hide graph" : "Show graph (zoom and pan)"}</button>}
            </div>
            {showGraph && proj && layout && (
              <div className="br-stage" style={{ flex: 1 }}>
                <GraphCanvas projection={proj} layout={layout} marks={seq.stage >= final ? marks : new Map([...marks].filter(([k]) => highlight?.hit.has(k)))}
                  view="story" selected={null} onSelect={() => {}} highlight={highlight} frame={involved} frameKey={id}
                  label={`Blast Radius of ${titleOf(root)}. Stage ${seq.stage} of ${final}.`} />
                <GraphLegend />
                {bounded && <div className="br-bound" role="note"><Glyph name="partial" size={12} /> Bounded: {boundedWhy}. More dependencies may exist beyond what is shown.</div>}
              </div>
            )}
          </div>
          <aside className="br-side" aria-label="Paths and evidence">
            <div className="tabs" role="tablist">
              {(["paths", "evidence", "query"] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
            </div>
            <p className="small muted" style={{ margin: "12px 0" }}>{views.length} path{views.length === 1 ? "" : "s"}, in the order the traversal returned them{bounded ? " · bounded" : ""}.</p>
            {tab === "paths" && (
              <>
                {views.length === 0 && <p className="muted">The backend returned no dependent records for this record.</p>}
                <ol className="paths" style={{ marginTop: 10 }}>
                  {views.map((v) => (
                    <PathCard key={v.n} v={v} root={root} rels={rels} entities={ents}
                      stage={seq.stage >= final ? "done" : v.n === seq.stage - 1 ? "active" : v.n < seq.stage - 1 ? "done" : "pending"}
                      conflictText={v.finding ? findingSentence(v.finding, ents) : undefined} />
                  ))}
                </ol>
                {bounded && <div className="pc pc--bound"><Glyph name="partial" size={12} /> <b>Beyond this point:</b> the result is bounded ({boundedWhy}); further records may not be listed.</div>}
                {seq.stage >= final && confirmedCount > 0 && views.find((v) => v.finding) && (
                  <a className="btn btn--primary" style={{ marginTop: 14 }} href={href(`/app/decisions?conflict=${views.find((v) => v.finding)!.finding!.id}`)}>Compare resolutions</a>
                )}
              </>
            )}
            {tab === "evidence" && (
              <div className="ev">
                {views.map((v) => (
                  <div className="ev-r" key={v.n}><b>Path {v.n} · {titleOf(v.end)}</b>
                    {v.path.relationship_ids.map((rid, i) => <span className="mono" key={rid}>hop {i + 1}: relationship {short(rid, 20)}</span>)}
                    <span className="mono">evidence (combined for the path): {v.path.evidence_ids.map((e) => short(e, 20)).join(", ") || "none returned"}</span></div>
                ))}
                {(data.business_context as { business_entity: Entity; relationship: Relationship }[] | undefined)?.map((c) => (
                  <div className="ev-r" key={c.relationship.id}><b>Business context · {titleOf(c.business_entity)}</b><span className="mono">{c.relationship.subject_id} {c.relationship.kind} {c.relationship.object_id}</span></div>
                ))}
              </div>
            )}
            {tab === "query" && (
              <div className="ev">
                <div className="ev-r"><b>{data.provenance === "computed_wasm" ? "Relate WASM query (this browser)" : "Native bounded traversal"}</b>
                  <span className="mono">{data.provenance === "computed_wasm" ? "executed in this browser" : `GET /v3/entities/${root.id}/blast-radius`}</span>
                  {data.query && <pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 11, margin: 0 }}>{data.query}</pre>}
                </div>
                <div className="ev-r"><b>Completeness</b><span className="mono">{JSON.stringify(data.completeness)}</span></div>
                <div className="ev-r"><b>Graph revision</b><span className="mono">r{data.graph_revision} · contract v{data.contract_version}</span></div>
                <p className="small muted">Paths and their order are exactly as returned. The arrow on each relationship keeps its stored direction; the impact travels from the changed record to the records that depend on, require, rely on or consume it.</p>
              </div>
            )}
          </aside>
        </div>
      )}
    </AppShell>
  );
}
