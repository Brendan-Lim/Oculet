
// Relate WASM. It mirrors frozen/workflow.mjs operation for operation (same Cypher from frozen/browser-inputs.v1.json,
// same order of writes, same fingerprints), so a journey stage is a real WASM computation, not an animation.
// tests/parity.mjs runs every declared variant through `runStepwise` and through the frozen `runCase` in three
// browser engines and compares both with the recorded native outputs.
//
// Display attributes (title, kind, department) are synthetic and stored only on the source graph; the frozen
// predicates and the impact traversal never read them.

export type Scenario = "DEMO-A" | "DEMO-B" | "DEMO-C";
export interface CaseInput {
  id: string; scenario: Scenario; alternative: string;
  available?: string | null; due?: string; capacity?: number; first?: number; requested?: number;
  intervening?: number; replacement?: number; capability?: string | null;
}
export interface Fixture { cypher: Record<string, string>; impact_query: string; evidence_categories: string[] }
type Db = { execute(q: string, p?: string | null): string; free(): void };
type DbCtor = new () => Db;
type State = Record<string, unknown>;

export interface Alternative {
  id: string; operation: { type: string; quantity?: number }; source: string; accepted: boolean;
  comparisonOutcome: boolean | null; payload: string; after: State; round: number;
}

export interface Display { id: string; title: string; kind: string; dept: string }

export class PortableScenario {
  readonly scenario: Scenario;
  readonly root: string;
  readonly graph: [string, string][];
  readonly evidence = new Set(["synthetic_input", "native_or_wasm_graph_computation"]);
  readonly alternatives = new Map<string, Alternative>();
  readonly log: { kind: string; detail: string; revision: number }[] = [];
  private source: Db;
  private completed = new Map<string, string>();
  private round = 0;
  private freed = false;

  constructor(private RelateDb: DbCtor, readonly input: CaseInput, readonly fixture: Fixture) {
    this.scenario = input.scenario;
    this.root = input.scenario === "DEMO-B" ? "budget" : "release";
    this.graph = input.scenario === "DEMO-A"
      ? [["campaign", "release"], ["support", "campaign"], ["contract", "release"]]
      : input.scenario === "DEMO-B" ? [["campaign", "budget"]] : [["contract", "release"]];
    this.source = new RelateDb();
  }

  private memory() { return new this.RelateDb(); }
  /** Every statement executed on Relate WASM, with its measured execution time (db.execute only). */
  readonly trace: { query: string; ms: number; rows: number; phase: string }[] = [];
  phase = "seed";
  run(db: Db, query: string, parameters: Record<string, unknown> = {}) {
    const t = typeof performance !== "undefined" ? performance.now() : Date.now();
    const raw = db.execute(query, JSON.stringify(parameters));
    const ms = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t;
    const output = JSON.parse(raw);
    if (output.error) throw new Error(output.error);
    this.trace.push({ query, ms, rows: (output.rows ?? []).length, phase: this.phase });
    return output.rows as Record<string, any>[];
  }
  private seedState(): State {
    const i = this.input;
    return this.scenario === "DEMO-A" ? { available: "2026-12-08T08:00:00Z", due: i.due, status: null, version: 1 }
      : this.scenario === "DEMO-B" ? { capacity: i.capacity, balance: i.capacity, held: 0, status: null, version: 1 }
      : { capability: null, status: "proposed", lead: "potential", version: 1 };
  }
  private initialize(db: Db, state: State) {
    const nodes = [...new Set([this.root, ...this.graph.flat()])];
    this.run(db, "UNWIND $nodes AS n CREATE (:Entity {id:n,entity_id:n})", { nodes });
    this.run(db, `UNWIND $edges AS e MATCH (a:Entity {id:e[0]}),(b:Entity {id:e[1]})
         CREATE (a)-[:DEPENDS_ON {quality:'direct',id:a.id}]->(b)`, { edges: this.graph });
    this.run(db, "CREATE (s:ScenarioState {id:'current'}) SET s += $state", { state });
    this.run(db, "CREATE (:Policy {approval_required:true,permitted:true,id:'fixture-policy'})");
  }
  get(db: Db = this.source): State { return this.run(db, "MATCH (s:ScenarioState {id:'current'}) RETURN properties(s) AS data")[0].data; }
  private update(db: Db, values: State) { this.run(db, "MATCH (s:ScenarioState {id:'current'}) SET s += $fields", { fields: values }); }
  private changed(db: Db, values: State) { this.update(db, { ...values, version: (this.get(db).version as number) + 1 }); }
  fingerprint(db: Db = this.source) {
    const state = this.get(db);
    return JSON.stringify(Object.fromEntries(Object.keys(state).sort().map((k) => [k, state[k]])));
  }
  violation(db: Db = this.source, override?: number): boolean | null {
    const s = this.get(db);
    if (s.status === "withdrawn") return false;
    if (this.scenario === "DEMO-A" && (!s.available || !s.due)) return null;
    const [query, parameters] = this.scenario === "DEMO-A" ? ["timeline", { due: s.due, available: s.available }]
      : this.scenario === "DEMO-B" ? ["capacity", { reserved: s.held, requested: override ?? this.input.requested, capacity: s.capacity }]
      : ["capability", { status: s.capability ?? null }];
    return this.run(db, this.fixture.cypher[query as string], parameters as Record<string, unknown>)[0].violated;
  }
  /** Bounded breadth-first impact traversal, identical to the frozen contract (depth ≤ 4, limit 17 per hop). */
  pathLists(): string[][] {
    const queue = [[this.root]]; const out: string[][] = [];
    while (queue.length) {
      const path = queue.shift()!;
      if (path.length > 4) continue;
      const hits = this.run(this.source, this.fixture.impact_query, { anchor: path.at(-1), limit: 17 });
      if (hits.length > 16) throw new Error("Portable fixture exceeded traversal bound");
      for (const { dependent_id: id } of hits) {
        if (path.includes(id)) continue;
        queue.push([...path, id]); out.push([...path, id]);
      }
    }
    return out.sort((a, b) => a.join("-").localeCompare(b.join("-")));
  }
  paths() { return this.pathLists().map((p) => p.join("-")).sort(); }
  private allocate(db: Db, amount: number) {
    if (!Number.isSafeInteger(amount) || amount <= 0 || this.violation(db, amount)) return false;
    const s = this.get(db);
    this.changed(db, { held: (s.held as number) + amount, balance: (s.balance as number) - amount });
    return true;
  }
  private mutate(db: Db, operation: { type: string; quantity?: number }) {
    if (operation.type === "reserve") return this.allocate(db, operation.quantity!);
    if (operation.type === "reschedule") this.changed(db, { due: this.get(db).available });
    if (["withdraw", "withdraw_and_draft"].includes(operation.type)) this.changed(db, { status: "withdrawn" });
    return true;
  }
  simulate(id: string, operation: { type: string; quantity?: number }) {
    const comparison = this.memory();
    try {
      this.initialize(comparison, this.get(this.source));
      this.evidence.add("hypothetical_change");
      const fingerprintAtStart = this.fingerprint(this.source);
      const accepted = this.mutate(comparison, operation);
      const comparisonOutcome = this.violation(comparison);
      this.alternatives.set(id, { id, operation, source: fingerprintAtStart, accepted, comparisonOutcome,
        payload: JSON.stringify(operation), after: this.get(comparison), round: this.round });
    } finally { comparison.free(); }
  }
  proposeAndApprove(id: string): "completed" | "stale" | "blocked" {
    const checked = this.alternatives.get(id);
    if (checked && this.completed.get(id) === checked.payload) return "completed";
    if (this.completed.has(id)) return "stale";
    if (!checked || checked.source !== this.fingerprint(this.source)) { this.note("approval", `${id}: stale`); return "stale"; }
    const [{ permitted, required }] = this.run(this.source, `MATCH (p:Policy {id:'fixture-policy'})
          RETURN p.permitted AS permitted, p.approval_required AS required`);
    if (!permitted || !required || !checked.accepted || checked.comparisonOutcome === null) { this.note("approval", `${id}: blocked`); return "blocked"; }
    this.run(this.source, "CREATE (:SimulatedApproval {id:$id,payload:$payload,status:'approved'})", { id, payload: checked.payload });
    if (!this.mutate(this.source, checked.operation)) { this.note("approval", `${id}: blocked`); return "blocked"; }
    if (checked.operation.type.endsWith("draft")) {
      this.evidence.add("synthetic_provider_effect");
      this.run(this.source, "CREATE (:SimulatedEffect {id:$id,status:'unsent',verification:'synthetic'})", { id });
    }
    this.run(this.source, "MATCH (a:SimulatedApproval {id:$id}) SET a.status='completed'", { id });
    this.completed.set(id, checked.payload);
    this.note("approval", `${id}: completed`);
    return "completed";
  }
  private note(kind: string, detail: string) { this.log.push({ kind, detail, revision: this.get().version as number }); }

  /* ── stepwise API used by the guided journey (same operations, same order as runCase) ── */
  seed(display: Display[] = [], extra: (Display & { rel?: [string, string, string] })[] = []) {
    this.initialize(this.source, this.seedState());
    for (const d of display) this.run(this.source, "MATCH (e:Entity {id:$id}) SET e.title=$title, e.kind=$kind, e.dept=$dept", { ...d });
    // display-only records: no DEPENDS_ON edge, so the frozen impact traversal and predicates never see them
    for (const d of extra) {
      this.run(this.source, "CREATE (:Entity {id:$id,entity_id:$id,title:$title,kind:$kind,dept:$dept,display_only:true})", { id: d.id, title: d.title, kind: d.kind, dept: d.dept });
      if (d.rel) this.run(this.source, "MATCH (a:Entity {id:$a}),(b:Entity {id:$b}) CREATE (a)-[:AFFECTS {quality:'direct',id:$rid,display_only:true}]->(b)", { a: d.rel[0], b: d.rel[2], rid: d.rel.join(":") });
    }
    // display-only ownership, mirroring how the backend expresses departments (BusinessFunction -RESPONSIBLE_FOR->)
    for (const dept of [...new Set([...display, ...extra].map((d) => d.dept))]) {
      const fn = "fn-" + dept;
      this.run(this.source, "CREATE (:Entity {id:$id,entity_id:$id,title:$title,kind:'BusinessFunction',dept:$dept,display_only:true})", { id: fn, title: dept[0].toUpperCase() + dept.slice(1), dept });
      this.run(this.source, "MATCH (f:Entity {id:$fn}),(e:Entity) WHERE e.dept = $dept AND e.kind <> 'BusinessFunction' CREATE (f)-[:RESPONSIBLE_FOR {quality:'direct',display_only:true}]->(e)", { fn, dept });
    }
    this.note("seed", "synthetic seed");
  }
  trigger() {
    const i = this.input;
    if (this.scenario === "DEMO-A") this.changed(this.source, { available: i.available });
    if (this.scenario === "DEMO-C") this.changed(this.source, { capability: i.capability });
    if (this.scenario === "DEMO-B") this.allocate(this.source, i.first!);
    this.note("trigger", "synthetic input applied");
  }
  initial(): "confirmed" | "clear" | "unknown" { const r = this.violation(); return r === null ? "unknown" : r ? "confirmed" : "clear"; }
  recordFittingBudgetRequest() {
    if (this.scenario === "DEMO-B") this.allocate(this.source, this.input.requested!);
  }
  /** First comparison round. Returns the ids of the alternatives created (exactly as the contract declares). */
  compare(): string[] {
    this.round = 1;
    const i = this.input;
    if (this.scenario === "DEMO-A") { this.simulate("reschedule", { type: "reschedule" }); this.simulate("withdraw", { type: "withdraw" }); return ["reschedule", "withdraw"]; }
    if (this.scenario === "DEMO-C") { this.simulate("draft_only", { type: "draft" }); this.simulate("withdraw_and_draft", { type: "withdraw_and_draft" }); return ["draft_only", "withdraw_and_draft"]; }
    const smaller = Math.max(1, Math.floor(i.replacement! / 2));
    this.simulate("larger", { type: "reserve", quantity: Math.min(this.get().balance as number, i.replacement! + 10) });
    this.simulate("smaller", { type: "reserve", quantity: smaller });
    return ["larger", "smaller"];
  }
  /** DEMO-B only: an intervening allocation lands, then approving the earlier comparison is refused as stale. */
  intervene(): "stale" | "completed" | "blocked" | "not_applicable" {
    if (this.scenario !== "DEMO-B" || !this.input.intervening) return "not_applicable";
    if (!this.allocate(this.source, this.input.intervening)) {
      this.note("intervening", "allocation refused");
      return "blocked";
    }
    this.note("intervening", `allocation ${this.input.intervening}`);
    return this.proposeAndApprove("larger");
  }
  /** DEMO-B second comparison round (after an intervening change), as in the contract. */
  compareAgain(): string[] {
    if (this.scenario !== "DEMO-B") return [];
    this.round = 2;
    const smaller = Math.max(1, Math.floor(this.input.replacement! / 2));
    this.simulate("selected", { type: "reserve", quantity: this.input.replacement! });
    this.simulate("low", { type: "reserve", quantity: smaller });
    return ["selected", "low"];
  }
  simulatedEffects() { return this.run(this.source, "MATCH (:SimulatedEffect {status:'unsent',verification:'synthetic'}) RETURN count(*) AS n")[0].n as number; }
  /** Display projection read back from the source graph (synthetic titles, real stored structure). */
  projection() {
    const nodes = this.run(this.source, "MATCH (e:Entity) RETURN e.id AS id, e.title AS title, e.kind AS kind, e.dept AS dept ORDER BY id");
    const edges = this.run(this.source, "MATCH (a:Entity)-[r]->(b:Entity) RETURN a.id AS subject, b.id AS object, type(r) AS kind, r.quality AS quality ORDER BY subject, object");
    return { nodes, edges };
  }
  free() { if (!this.freed) { this.source.free(); this.freed = true; } }
}

/** The full contract run through the stepwise API. Must equal the frozen runCase output for every declared case. */
export function runStepwise(RelateDb: DbCtor, input: CaseInput, fixture: Fixture) {
  const s = new PortableScenario(RelateDb, input, fixture);
  try {
    s.seed();
    s.trigger();
    const initial = s.initial();
    const output: Record<string, unknown> = { initial, paths: s.paths(), approval: "not_applicable", external: "none", branch_count: 0, unchanged_in_simulation: true };
    const baseline = s.fingerprint();
    if (input.scenario === "DEMO-B") {
      output.intervening_approval = "not_applicable";
      if (initial === "clear") s.recordFittingBudgetRequest();
      if (initial === "confirmed") {
        s.compare();
        output.branch_count = s.alternatives.size;
        output.unchanged_in_simulation = baseline === s.fingerprint();
        if (input.intervening) output.intervening_approval = s.intervene();
        s.compareAgain();
        output.approval = s.proposeAndApprove("selected");
      }
      output.remaining = s.get().balance;
      output.final_state = initial !== "confirmed" ? "clear" : s.violation() ? "requires_founder_review" : "resolved_by_state";
    } else if (input.scenario === "DEMO-A") {
      if (input.alternative !== "none") {
        s.compare();
        output.branch_count = s.alternatives.size;
        output.unchanged_in_simulation = baseline === s.fingerprint();
        output.approval = s.proposeAndApprove(input.alternative);
      }
      const actual = s.get();
      output.final_status = actual.status ?? null;
      output.final_due = (actual.due as string | undefined)?.slice(0, 10) ?? null;
      output.final_state = initial === "unknown" ? "requires_evidence" : initial === "clear" ? "clear"
        : actual.status === "withdrawn" ? "no_longer_applicable" : s.violation() ? "requires_founder_review" : "resolved_by_state";
    } else {
      if (input.alternative !== "none") {
        s.compare();
        output.branch_count = s.alternatives.size;
        output.unchanged_in_simulation = baseline === s.fingerprint();
        output.approval = s.proposeAndApprove(input.alternative);
      }
      if (s.simulatedEffects() === 1) output.external = "simulated_unsent_draft";
      output.lead_state = s.get().lead;
      const reassessed = s.violation();
      output.final_state = reassessed === null ? "requires_evidence" : initial === "clear" ? "clear"
        : s.get().status === "withdrawn" ? "no_longer_applicable" : reassessed ? "requires_founder_review" : "resolved_by_state";
    }
    return { output, evidence_categories: [...s.evidence].sort() };
  } finally { s.free(); }
}
