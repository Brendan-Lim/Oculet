// Deterministic journey snapshots. Every stage is rebuilt from a fresh synthetic seed by replaying the contract's
// operations up to that stage, so stage jumps, backward navigation, rapid input and reset always equal a fresh load.
import init, { RelateDb } from "@relate/relate-wasm";
import type { Entity, Finding, GraphProjection, Relationship, DependencyPath } from "../contract";
import { PortableScenario, type Alternative, type CaseInput } from "./engine";
import { FIXTURE, type ScenarioDef } from "./scenarios";

let ready: Promise<number> | null = null;
/** Initialise Relate WASM once; resolves with the measured initialisation time in ms. */
export function initWasm() {
  if (!ready) { const t = performance.now(); ready = init().then(() => performance.now() - t); }
  return ready;
}

export interface Snapshot {
  stage: number; def: ScenarioDef; input: CaseInput; computeMs: number;
  projection: GraphProjection; state: Record<string, unknown>; revision: number;
  paths: string[][] | null; initial: "confirmed" | "clear" | "unknown" | null;
  branches: Alternative[] | null; staleAttempt: string | null; branches2: Alternative[] | null;
  choice: string | null; approval: string | null; effects: number; finalState: string | null;
  evidence: string[]; finding: Finding | null; queries: { name: string; cypher: string }[];
  trace: { query: string; ms: number; rows: number; phase: string }[];
}

const EVIDENCE_LABEL = "synthetic";
function entity(n: Record<string, any>, state: Record<string, unknown>, def: ScenarioDef): Entity {
  const fields: Record<string, unknown> = { title: n.title ?? n.id };
  if (def.id === "DEMO-A") { if (n.id === "release") fields.available_at = state.available ?? null; if (n.id === "contract") { fields.due_at = state.due ?? null; fields.status = state.status ?? null; } }
  if (def.id === "DEMO-C") { if (n.id === "release") fields.status = state.capability ?? "unknown"; if (n.id === "contract") fields.status = state.status ?? null; if (n.id === "lead") fields.status = state.lead ?? null; }
  const e: Entity = { id: n.id, kind: n.kind ?? "Task", state: "current", current: {
    id: `${n.id}@v${state.version}`, event_key: `${n.id}@v${state.version}`, source_namespace: "synthetic", source_scope: "public-demo",
    source_record_id: n.id, source_revision: state.version as number, verification: "synthetic_fixture", effective_at: null, occurred_at: null,
    observed_at: null, ingested_at: null, correlation_id: null, causation_id: null, evidence_ids: [EVIDENCE_LABEL + ":" + n.id], fields } };
  if (def.id === "DEMO-B" && n.id === "budget") { e.capacity = state.capacity as number; e.available = state.balance as number; e.unit = "test credits"; }
  return e;
}

export function snapshot(def: ScenarioDef, input: CaseInput, stage: number, choice: string | null, recordedChoice = true): Snapshot {
  const t = performance.now();
  const s = new PortableScenario(RelateDb as never, input, FIXTURE);
  try {
    s.seed(def.display, def.extra);
    s.phase = "update"; if (stage >= 4) s.trigger();
    s.phase = "blast"; const paths = stage >= 5 ? s.pathLists() : null;
    s.phase = "rule"; const initial = stage >= 6 ? s.initial() : null;
    s.phase = "futures";
    let branches: Alternative[] | null = null, branches2: Alternative[] | null = null, staleAttempt: string | null = null, approval: string | null = null, chosen: string | null = null;
    const conflicted = initial === "confirmed";
    if (stage >= 6 && initial === "clear") s.recordFittingBudgetRequest();
    if (stage >= 7 && conflicted) {
      branches = s.compare().map((id) => s.alternatives.get(id)!);
      if (def.id === "DEMO-B") {
        staleAttempt = s.intervene();
        branches2 = s.compareAgain().map((id) => s.alternatives.get(id)!);
      }
    }
    s.phase = "approve";
    if (stage >= 8 && conflicted) {
      const pool = branches2 ?? branches ?? [];
      const startingChoice = def.id === "DEMO-B" ? "selected" : input.alternative;
      chosen = choice && pool.some((b) => b.id === choice) ? choice
        : (stage === 8 || recordedChoice) && pool.some((b) => b.id === startingChoice) ? startingChoice
        : stage === 8 ? pool[0]?.id ?? null : null;
      if (chosen && stage >= 9) approval = s.proposeAndApprove(chosen);
    }
    s.phase = "read";
    const state = s.get();
    let finalState: string | null = null;
    if (stage >= 10 || (stage >= 6 && !conflicted)) {
      const v = s.violation();
      finalState = initial === "unknown" ? "requires_evidence" : initial === "clear" ? "clear"
        : state.status === "withdrawn" ? "no_longer_applicable" : v === null ? "requires_evidence" : v ? "requires_founder_review" : "resolved_by_state";
    }
    const { nodes, edges } = s.projection();
    const entities = nodes.map((n) => entity(n, state, def));
    const relationships: Relationship[] = edges.map((e) => ({ id: `${e.subject}->${e.object}`, subject_id: e.subject, object_id: e.object, kind: e.kind,
      quality: e.quality ?? "direct", verification: "synthetic_fixture", evidence_ids: [EVIDENCE_LABEL + ":" + e.subject] }));
    // after execution the finding reflects the current graph (re-evaluated by the same predicate), not the initial read
    const current = initial && stage >= 9 && approval === "completed" ? s.violation() : null;
    const cls = stage >= 9 && approval === "completed" ? (current ? "confirmed" : current === null ? "unknown" : "clear") : initial;
    const finding: Finding | null = initial ? {
      id: `${def.detector}:${input.id}`, detector: def.detector, classification: cls === "confirmed" ? "confirmed" : cls === "unknown" ? "unknown" : "clear",
      completeness: initial === "unknown" ? "missing_evidence" : "evaluated", constraint: initial === "confirmed" ? "violated" : initial === "clear" ? "satisfied" : "unknown",
      dependency_paths: [], entity_ids: def.findingEntities, evidence_ids: [], explanation: FIXTURE.cypher[def.id === "DEMO-A" ? "timeline" : def.id === "DEMO-B" ? "capacity" : "capability"].trim(),
      fact_categories: ["synthetic_input"], founder_review: initial === "confirmed", inputs: {}, rule_version: 1, severity: "high",
      state: finalState === "resolved_by_state" || finalState === "no_longer_applicable" ? finalState : initial === "confirmed" ? "requires_founder_review" : initial,
      graph_revision: state.version as number } : null;
    return {
      stage, def, input, computeMs: performance.now() - t, revision: state.version as number, state,
      projection: { graph_revision: state.version as number, entities, relationships, truncated: false, limit: 100, provenance: "computed_wasm" },
      paths, initial, branches, branches2, staleAttempt, choice: chosen, approval, effects: s.simulatedEffects(), finalState,
      evidence: [...s.evidence].sort(), finding, trace: [...s.trace],
      queries: [{ name: "impact traversal (per hop)", cypher: FIXTURE.impact_query.trim() }, { name: "rule predicate", cypher: (finding?.explanation ?? "") }],
    };
  } finally { s.free(); }
}

export function toDependencyPath(p: string[]): DependencyPath {
  return { entity_ids: p, relationship_ids: p.slice(1).map((id, i) => `${id}->${p[i]}`), evidence_ids: p.slice(1).map((id) => "synthetic:" + id), uncertain: false };
}
