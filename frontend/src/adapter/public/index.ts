// Public adapter. Serves the shared operational screens in the public build from a Relate WASM
// snapshot of the selected synthetic scenario at stage 6 (conflict detected, before any founder decision).
// No credentials, no network calls, no provider runtime. Founder decisions in public mode run inside the guided
// journey, where the portable contract defines them; here those routes report "unavailable" honestly.
import type { Adapter, BlastRadius, Capabilities, Result } from "../contract";
import { initWasm, snapshot, toDependencyPath, type Snapshot } from "./journey";
import { CASES, SCENARIOS } from "./scenarios";

const now = () => new Date().toISOString();
const ok = <T,>(data: T): Result<T> => ({ ok: true, data, readAt: now() });
const unavailable = (reason: string): Result<never> => ({ ok: false, status: "unavailable", reason });
const DECISIONS = "In the public demo, founder decisions run inside the guided journey (Open the guided demo). The portable browser contract has no founder inbox.";

function current(): Snapshot {
  const key = new URLSearchParams(location.hash.split("?")[1] ?? "").get("s") ?? "launch";
  const def = SCENARIOS.find((s) => s.key === key) ?? SCENARIOS[0];
  const c = CASES.find((x) => x.scenario === def.id)!;
  const { native: _n, ...input } = c as typeof c & { native?: unknown };
  return snapshot(def, input, 6, null);
}

export const publicAdapter: Adapter = {
  async capabilities(): Promise<Capabilities> {
    const ms = await initWasm();
    return { mode: "public", label: "Public demo · Relate WASM · synthetic", founderDecisions: false, liveProviders: false,
      notes: [`Synthetic scenario computed in your browser (Relate WASM ready in ${Math.round(ms)} ms). Founder decisions and simulated effects run in the guided demo.`] };
  },
  async revision() { await initWasm(); return ok({ graph_revision: current().revision }); },
  async graph() { await initWasm(); return ok(current().projection); },
  async entity(id) { await initWasm(); const e = current().projection.entities.find((x) => x.id === id); return e ? ok(e) : { ok: false, status: "not_found", reason: id }; },
  async history() { return unavailable("The public synthetic graph keeps one current revision per record; history is available in the local application."); },
  async context(id) {
    await initWasm(); const s = current(); const e = s.projection.entities.find((x) => x.id === id);
    if (!e) return { ok: false, status: "not_found", reason: id };
    return ok({ graph_revision: s.revision, entity: e, relationships: s.projection.relationships.filter((r) => r.subject_id === id || r.object_id === id), truncated: false });
  },
  async blastRadius(id) {
    await initWasm(); const s = current();
    const root = s.projection.entities.find((x) => x.id === id);
    const rootId = s.def.id === "DEMO-B" ? "budget" : "release";
    if (!root) return { ok: false, status: "not_found", reason: id };
    if (id !== rootId) return unavailable(`The portable contract traverses from the changed record (${rootId}) only.`);
    const paths = (s.paths ?? []).map(toDependencyPath);
    const affected = s.projection.entities.filter((e) => paths.some((p) => p.entity_ids.at(-1) === e.id))
      .map((e) => ({ entity: e, paths: paths.filter((p) => p.entity_ids.at(-1) === e.id) }));
    const br: BlastRadius = { contract_version: 5, graph_revision: s.revision, root, affected, completeness: "evaluated", provenance: "computed_wasm", query: s.queries[0].cypher };
    return ok(br);
  },
  async conflicts() {
    await initWasm(); const s = current();
    const findings = s.finding && s.finding.classification !== "clear"
      ? [{ ...s.finding, dependency_paths: (s.paths ?? []).filter((p) => s.def.findingEntities.every((x) => p.includes(x))).map(toDependencyPath) }] : [];
    return ok({ graph_revision: s.revision, completeness: "evaluated", findings, provenance: "computed_wasm" as const });
  },
  async conflictHistory() { return unavailable("Finding history is recorded by the local backend only."); },
  async metrics() {
    await initWasm(); const s = current(); const t = now();
    const m = [{ name: "open_conflicts", value: s.finding?.classification === "confirmed" ? 1 : 0, definition: "Confirmed findings in the synthetic scenario (portable rule predicate)", source_records: s.def.findingEntities, graph_revision: s.revision, computed_at: t, completeness: "recorded_scope" }];
    if (s.def.id === "DEMO-B") m.push({ name: "remaining_test_credits", value: s.state.balance as number, definition: "Synthetic budget balance after recorded reservations", source_records: ["budget"], graph_revision: s.revision, computed_at: t, completeness: "recorded_scope" });
    return ok({ graph_revision: s.revision, computed_at: t, metrics: m, provenance: "computed_wasm" as const });
  },
  async activity() { return unavailable("The public demo has no activity history: it starts from a synthetic seed. Recorded agent activity is in the local application."); },
  async integrations() { return unavailable("The public demo connects to nothing: no agents, no Gmail, no GitHub, no model providers."); },
  async coverage() { await initWasm(); return ok({ graph_revision: current().revision, truncated: false, bounded_events: [] }); },
  async proposals() { return unavailable(DECISIONS); },
  async proposal() { return unavailable(DECISIONS); },
  async simulate() { return unavailable(DECISIONS); },
  async simulation() { return unavailable(DECISIONS); },
  async review() { return unavailable(DECISIONS); },
  async reconcile() { return unavailable(DECISIONS); },
};
