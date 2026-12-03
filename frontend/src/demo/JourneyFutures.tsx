
// snapshot: the shared source is the computed state at this stage and each branch is an isolated alternative's
// computed `after` state and comparison outcome. Branch count and order are exactly as computed; nothing is ranked.
import type { Snapshot } from "../adapter/public/journey";
import { fmt } from "../adapter/public/scenarios";
import { toDependencyPath } from "../adapter/public/journey";
import { BranchGraph, type BEdge, type BNode } from "../lib/BranchGraph";
import { Glyph, type MarkKind } from "../lib/glyphs";
import { OWNERSHIP_KINDS, titleOf } from "../graph/model";

type State = Record<string, unknown>;
type Alt = NonNullable<Snapshot["branches"]>[number];

function valueOf(snap: Snapshot, id: string, s: State): string | null {
  const d = snap.def.id;
  if (d === "DEMO-A") { if (id === "release") return s.available ? `available ${fmt(s.available as string)}` : "date not recorded"; if (id === "contract") return s.status === "withdrawn" ? "withdrawn" : s.due ? `due ${fmt(s.due as string)}` : "date not recorded"; }
  if (d === "DEMO-B" && id === "budget") return `${s.held} held · ${s.balance} left of ${s.capacity}`;
  if (d === "DEMO-C") { if (id === "release") return `capability ${String(s.capability ?? "not recorded")}`; if (id === "contract") return String(s.status ?? "not recorded"); if (id === "lead") return `${String(s.lead)} lead`; }
  return null;
}

function scope(snap: Snapshot) {
  const ids = new Set<string>(snap.def.findingEntities);
  for (const p of snap.paths ?? []) p.forEach((x) => ids.add(x));
  const ents = snap.projection.entities.filter((e) => ids.has(e.id) && e.kind !== "BusinessFunction" && e.kind !== "Policy");
  const keep = new Set(ents.map((e) => e.id));
  const conflictRels = new Set<string>();
  for (const p of snap.paths ?? []) if (snap.def.findingEntities.every((x) => p.includes(x))) toDependencyPath(p).relationship_ids.forEach((r) => conflictRels.add(r));
  const rels = snap.projection.relationships.filter((r) => keep.has(r.subject_id) && keep.has(r.object_id) && !OWNERSHIP_KINDS.has(r.kind));
  // the record a conflict lets down: the finding entity that depends on another finding entity
  const fe = snap.def.findingEntities.filter((x) => keep.has(x));
  const anchor = fe.find((x) => rels.some((r) => r.subject_id === x && fe.includes(r.object_id))) ?? fe[0];
  return { ents, rels, conflictRels, anchor };
}

const edges = (rels: Snapshot["projection"]["relationships"], hot: Set<string> | null): BEdge[] =>
  rels.map((r) => ({ id: r.id, from: r.subject_id, to: r.object_id, kind: r.kind, conflict: !!hot?.has(r.id) }));

export function JourneyFutures({ snap, chosen }: { snap: Snapshot; chosen: string | null }) {
  const sc = scope(snap);
  const detector = snap.finding?.detector ?? "Conflict";
  const sourceNodes: BNode[] = sc.ents.map((e) => ({
    id: e.id, title: titleOf(e), kind: e.kind, value: valueOf(snap, e.id, snap.state),
    marks: e.id === sc.anchor && snap.initial === "confirmed" ? [{ kind: "confirmed", text: `${detector} confirmed` }] : undefined,
  }));
  const rounds: [string, Alt[]][] = snap.branches2
    ? [["Compared first · now stale", snap.branches ?? []], ["Fresh comparison", snap.branches2]]
    : [["", snap.branches ?? []]];
  return (
    <div className="jf" aria-label={`Parallel Futures: ${(snap.branches2 ?? snap.branches ?? []).length} outcomes computed from revision ${snap.revision}`}>
      <div className="jf-src">
        <span className="fut-k jf-k"><Glyph name="pin" /> Shared starting point · revision {snap.revision}</span>
        <BranchGraph tone="source" label={`Shared starting point at revision ${snap.revision}`} nodes={sourceNodes} edges={edges(sc.rels, snap.initial === "confirmed" ? sc.conflictRels : null)} />
      </div>
      {rounds.map(([title, list], ri) => (
        <div key={ri} className={`jf-round${snap.branches2 && ri === 0 ? " is-stale" : ""}`}>
          <svg className="fut-lines jf-lines" viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">
            {list.map((_, i) => { const n = list.length; const x = n === 1 ? 150 : 40 + (220 * i) / (n - 1); return <path key={i} d={`M150 2 C150 22 ${x} 18 ${x} 38`} fill="none" stroke="var(--hypo)" strokeWidth="1.6" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />; })}
          </svg>
          {title && <p className="jf-round-h">{snap.branches2 && ri === 0 ? <><Glyph name="stale" /> {title}: another reservation landed while comparing, so these can't be approved.</> : title}</p>}
          <div className="jf-bs">
            {list.map((b, k) => {
              const after = b.after as State;
              const nodes: BNode[] = sc.ents.map((e) => {
                const before = valueOf(snap, e.id, snap.state), now = valueOf(snap, e.id, after);
                const withdrawn = e.id === "contract" && after.status === "withdrawn" && snap.state.status !== "withdrawn";
                const marks: BNode["marks"] = [];
                if (e.id === sc.anchor) {
                  if (!b.accepted) marks.push({ kind: "blocked" as MarkKind, text: "refused by the limit" });
                  marks.push(b.comparisonOutcome === false ? { kind: "clear", text: `${detector} cleared` } : b.comparisonOutcome ? { kind: "confirmed", text: `${detector} remains` } : { kind: "unknown", text: "outcome unknown" });
                }
                return { id: e.id, title: titleOf(e), kind: e.kind, value: now, was: now !== before ? before : null, changed: now !== before, struck: withdrawn, marks };
              });
              const on = !!chosen && chosen === b.id && !(snap.branches2 && ri === 0);
              return (
                <article key={b.id + b.round} className={`jf-b${on ? " is-chosen" : ""}`} aria-label={`Outcome ${k + 1}: ${snap.def.branchText[b.id] ?? b.id}`}>
                  <span className="fut-k"><Glyph name="hypo" /> Outcome {k + 1}{b.round === 2 ? " · fresh" : ""}{on ? " · your choice" : ""}</span>
                  <b className="jf-t">{snap.def.branchText[b.id] ?? b.id}</b>
                  <BranchGraph tone="branch" label={`State after outcome ${k + 1}`} nodes={nodes} edges={edges(sc.rels, b.comparisonOutcome ? sc.conflictRels : null)} />
                </article>
              );
            })}
          </div>
        </div>
      ))}
      <p className="small jf-foot">Not ranked. Each outcome ran in its own isolated copy of the graph in this browser; the shared starting point was not changed.</p>
    </div>
  );
}
