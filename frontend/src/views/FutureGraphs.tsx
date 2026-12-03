
// branch from the adapter's actual simulation result plus the current graph projection. Nothing here decides an
// outcome: node changes come from each branch's returned operations, and marks come from each branch's returned
// remaining / resolved / new-or-worsened findings. Branch count and order are exactly as returned; nothing is ranked.
import type { Branch, Entity, Finding, Relationship, Simulation } from "../adapter/contract";
import { BranchGraph, type BEdge, type BNode } from "../lib/BranchGraph";
import type { MarkKind } from "../lib/glyphs";
import { titleOf } from "../graph/model";
import { fmtDate } from "../graph/present";

type Op = Record<string, unknown>;
const DATE_OPS = new Set(["revise_milestone", "revise_commitment"]);

function dateOf(e: Entity): string | null {
  const f = e.current?.fields ?? {};
  const v = (f.due_at ?? f.available_at) as string | null | undefined;
  return v ? fmtDate(v) : null;
}
const valueLine = (e: Entity, d: string | null) => (d ? `${e.kind === "Milestone" ? "available" : "due"} ${d}` : null);

/** The records a comparison is about: everything the branches' findings, paths and operations reference. */
export function sceneIds(sim: Simulation, entities: Entity[]) {
  const known = new Set(entities.filter((e) => e.kind !== "Policy").map((e) => e.id));
  const ids = new Set<string>();
  const add = (id: unknown) => { if (typeof id === "string" && known.has(id)) ids.add(id); };
  for (const b of sim.branches) {
    for (const f of [...b.remaining, ...b.resolved_or_no_longer_applicable, ...b.new_or_worsened]) {
      f.entity_ids.forEach(add); f.dependency_paths.forEach((p) => p.entity_ids.forEach(add));
    }
    Object.values(b.dependency_paths).flat().forEach((p) => p.entity_ids.forEach(add));
    b.affected_commitments.forEach(add);
    (b.operations as Op[]).forEach((op) => add(op.target));
  }
  return [...ids];
}

function edgesFor(ids: string[], relationships: Relationship[], hot: Finding[]): BEdge[] {
  const inScope = new Set(ids);
  const hotPairs = new Set(hot.flatMap((f) => f.dependency_paths.flatMap((p) => p.relationship_ids)));
  return relationships
    .filter((r) => inScope.has(r.subject_id) && inScope.has(r.object_id))
    .map((r) => ({ id: r.id, from: r.subject_id, to: r.object_id, kind: r.kind, conflict: hotPairs.has(r.id) }));
}

/** One mark per finding, placed on the first in-scope dependent record it names (the record that would be let down). */
function anchor(f: Finding, ids: Set<string>, rels: Relationship[]) {
  const named = f.entity_ids.filter((id) => ids.has(id));
  const dependent = named.find((id) => rels.some((r) => r.subject_id === id && named.includes(r.object_id)));
  return dependent ?? named[0];
}

function marksFor(groups: [Finding[], (f: Finding) => { kind: MarkKind; text: string }][], ids: Set<string>, rels: Relationship[]) {
  const m = new Map<string, { kind: MarkKind; text: string }[]>();
  for (const [list, fn] of groups) for (const f of list) {
    const at = anchor(f, ids, rels); if (!at) continue;
    if (!m.has(at)) m.set(at, []);
    m.get(at)!.push(fn(f));
  }
  return m;
}
const tone = (f: Finding): MarkKind => (f.classification === "confirmed" ? "confirmed" : "potential");

export function SourceGraph({ sim, entities, relationships, original }: {
  sim: Simulation; entities: Entity[]; relationships: Relationship[]; original: Finding[];
}) {
  const ids = sceneIds(sim, entities);
  const set = new Set(ids);
  const marks = marksFor([[original, (f) => ({ kind: tone(f), text: `${f.detector} ${f.classification}` })]], set, relationships);
  const nodes: BNode[] = ids.map((id) => {
    const e = entities.find((x) => x.id === id)!;
    return { id, title: titleOf(e), kind: e.kind, value: valueLine(e, dateOf(e)), marks: marks.get(id) };
  });
  return <BranchGraph tone="source" label={`Shared source state at revision ${sim.source_graph_revision}: ${nodes.length} records`}
    nodes={nodes} edges={edgesFor(ids, relationships, original)} />;
}

export function BranchStateGraph({ sim, branch, entities, relationships }: {
  sim: Simulation; branch: Branch; entities: Entity[]; relationships: Relationship[];
}) {
  const ids = sceneIds(sim, entities);
  const set = new Set(ids);
  const ops = branch.operations as Op[];
  const marks = marksFor([
    [branch.resolved_or_no_longer_applicable, (f) => ({ kind: "clear", text: `${f.detector} ${f.state === "no_longer_applicable" ? "no longer applies" : "cleared"}` })],
    [branch.remaining, (f) => ({ kind: tone(f), text: `${f.detector} remains` })],
    [branch.new_or_worsened, (f) => ({ kind: tone(f), text: `New ${f.detector} ${f.classification}` })],
  ], set, relationships);
  const nodes: BNode[] = ids.map((id) => {
    const e = entities.find((x) => x.id === id)!;
    const before = dateOf(e);
    const moved = ops.find((o) => DATE_OPS.has(String(o.kind)) && o.target === id);
    const withdrawn = ops.some((o) => o.kind === "withdraw_commitment" && o.target === id);
    const after = moved ? fmtDate(String(moved.date)) : before;
    return {
      id, title: titleOf(e), kind: e.kind,
      value: withdrawn ? "withdrawn in this future" : valueLine(e, after),
      was: moved && before && before !== after ? before : null,
      changed: !!moved || withdrawn, struck: withdrawn, marks: marks.get(id),
    };
  });
  const hot = [...branch.remaining, ...branch.new_or_worsened];
  return <BranchGraph tone="branch" label={`Hypothetical state after: ${ops.length} operation${ops.length === 1 ? "" : "s"}; ${nodes.filter((n) => n.changed).length} record${nodes.filter((n) => n.changed).length === 1 ? "" : "s"} changed`}
    nodes={nodes} edges={edgesFor(ids, relationships, hot)} />;
}
