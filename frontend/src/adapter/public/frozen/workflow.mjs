// Credential-free public workflow contract under test. Every branch owns its Relate store.
export function runCase(RelateDb, input, fixture) {
  const memory = () => new RelateDb();
  const { scenario } = input;
  const root = scenario === "DEMO-B" ? "budget" : "release";
  const source = memory();
  const evidence = new Set(["synthetic_input", "native_or_wasm_graph_computation"]);
  const alternatives = new Map();
  const graph = scenario === "DEMO-A"
    ? [["campaign", "release"], ["support", "campaign"], ["contract", "release"]]
    : scenario === "DEMO-B" ? [["campaign", "budget"]] : [["contract", "release"]];
  const seed = scenario === "DEMO-A" ? {
    available: "2026-12-08T08:00:00Z", due: input.due, status: null, version: 1
  } : scenario === "DEMO-B" ? {
    capacity: input.capacity, balance: input.capacity, held: 0, status: null, version: 1
  } : { capability: null, status: "proposed", lead: "potential", version: 1 };

  function run(db, query, parameters = {}) {
    const output = JSON.parse(db.execute(query, JSON.stringify(parameters)));
    if (output.error) throw new Error(output.error);
    return output.rows;
  }

  function initialize(db, state) {
    const nodes = [...new Set([root, ...graph.flat()])];
    run(db, "UNWIND $nodes AS n CREATE (:Entity {id:n,entity_id:n})", {nodes});
    run(db, `UNWIND $edges AS e MATCH (a:Entity {id:e[0]}),(b:Entity {id:e[1]})
         CREATE (a)-[:DEPENDS_ON {quality:'direct',id:a.id}]->(b)`, {edges: graph});
    run(db, "CREATE (s:ScenarioState {id:'current'}) SET s += $state", {state});
    run(db, "CREATE (:Policy {approval_required:true,permitted:true,id:'fixture-policy'})");
  }

  function get(db) {
    return run(db, "MATCH (s:ScenarioState {id:'current'}) RETURN properties(s) AS data")[0].data;
  }

  function update(db, values) {
    run(db, "MATCH (s:ScenarioState {id:'current'}) SET s += $fields", {fields: values});
  }

  function changed(db, values) {
    update(db, { ...values, version: get(db).version + 1 });
  }

  function fingerprint(db) {
    const state = get(db);
    return JSON.stringify(Object.fromEntries(Object.keys(state).sort().map(key => [key, state[key]])));
  }

  function violation(db, override) {
    const s = get(db);
    if (s.status === "withdrawn") return false;
    if (scenario === "DEMO-A" && (!s.available || !s.due)) return null;
    const [query, parameters] = scenario === "DEMO-A"
      ? ["timeline", { due: s.due, available: s.available }]
      : scenario === "DEMO-B"
        ? ["capacity", { reserved: s.held, requested: override ?? input.requested, capacity: s.capacity }]
        : ["capability", { status: s.capability ?? null }];
    return run(db, fixture.cypher[query], parameters)[0].violated;
  }

  function paths() {
    const queue = [[root]];
    const output = [];
    while (queue.length) {
      const path = queue.shift();
      if (path.length > 4) continue;
      const hits = run(source, fixture.impact_query, { anchor: path.at(-1), limit: 17 });
      if (hits.length > 16) throw new Error("Portable fixture exceeded traversal bound");
      for (const { dependent_id: id } of hits) {
        if (path.includes(id)) continue;
        queue.push([...path, id]);
        output.push([...path, id].join("-"));
      }
    }
    return output.sort();
  }

  function allocate(db, amount) {
    if (violation(db, amount)) return false;
    const s = get(db);
    changed(db, { held: s.held + amount, balance: s.balance - amount });
    return true;
  }

  function mutate(db, operation) {
    if (operation.type === "reserve") return allocate(db, operation.quantity);
    if (operation.type === "reschedule") changed(db, { due: get(db).available });
    if (["withdraw", "withdraw_and_draft"].includes(operation.type)) changed(db, { status: "withdrawn" });
    return true;
  }

  function simulate(id, operation) {
    const comparison = memory();
    try {
      initialize(comparison, get(source));
      evidence.add("hypothetical_change");
      const fingerprintAtStart = fingerprint(source);
      const accepted = mutate(comparison, operation);
      const comparisonOutcome = violation(comparison);
      alternatives.set(id, {
        operation, source: fingerprintAtStart, accepted, comparisonOutcome, payload: JSON.stringify(operation)
      });
    } finally {
      comparison.free();
    }
  }

  function proposeAndApprove(id) {
    const checked = alternatives.get(id);
    if (!checked || checked.source !== fingerprint(source)) return "stale";
    const [{ permitted, required }] = run(source, `MATCH (p:Policy {id:'fixture-policy'})
          RETURN p.permitted AS permitted, p.approval_required AS required`);
    if (!permitted || !required || !checked.accepted || checked.comparisonOutcome === null) return "blocked";
    run(source, "CREATE (:SimulatedApproval {id:$id,payload:$payload,status:'approved'})", {
      id, payload: checked.payload
    });
    if (!mutate(source, checked.operation)) return "blocked";
    if (checked.operation.type.endsWith("draft")) {
      evidence.add("synthetic_provider_effect");
      run(source, "CREATE (:SimulatedEffect {id:$id,status:'unsent',verification:'synthetic'})", {id});
    }
    run(source, "MATCH (a:SimulatedApproval {id:$id}) SET a.status='completed'", {id});
    return "completed";
  }

  try {
    initialize(source, seed);
    if (scenario === "DEMO-A") changed(source, {available: input.available});
    if (scenario === "DEMO-C") changed(source, {capability: input.capability});
    if (scenario === "DEMO-B") allocate(source, input.first);
    const initialResult = violation(source);
    const initial = initialResult === null ? "unknown" : initialResult ? "confirmed" : "clear";
    const output = { initial, paths: paths(), approval: "not_applicable", external: "none", branch_count: 0,
      unchanged_in_simulation: true };
    const baseline = fingerprint(source);
    if (scenario === "DEMO-B") {
      output.intervening_approval = "not_applicable";
      if (initial === "clear") allocate(source, input.requested);
      if (initial === "confirmed") {
        const smaller = Math.max(1, Math.floor(input.replacement / 2));
        simulate("larger", {type:"reserve", quantity:Math.min(get(source).balance, input.replacement + 10)});
        simulate("smaller", {type:"reserve", quantity:smaller});
        output.branch_count = alternatives.size;
        output.unchanged_in_simulation = baseline === fingerprint(source);
        if (input.intervening) {
          allocate(source, input.intervening);
          output.intervening_approval = proposeAndApprove("larger");
        }
        simulate("selected", {type:"reserve", quantity:input.replacement});
        simulate("low", {type:"reserve", quantity:smaller});
        output.approval = proposeAndApprove("selected");
      }
      output.remaining = get(source).balance;
      output.final_state = initial !== "confirmed" ? "clear"
        : violation(source) ? "requires_founder_review" : "resolved_by_state";
    } else if (scenario === "DEMO-A") {
      if (input.alternative !== "none") {
        simulate("reschedule", {type:"reschedule"});
        simulate("withdraw", {type:"withdraw"});
        output.branch_count = alternatives.size;
        output.unchanged_in_simulation = baseline === fingerprint(source);
        output.approval = proposeAndApprove(input.alternative);
      }
      const actual = get(source);
      output.final_status = actual.status ?? null;
      output.final_due = actual.due?.slice(0,10) ?? null;
      output.final_state = initial === "unknown" ? "requires_evidence" : initial === "clear" ? "clear"
        : actual.status === "withdrawn" ? "no_longer_applicable"
        : violation(source) ? "requires_founder_review" : "resolved_by_state";
    } else {
      if (input.alternative !== "none") {
        simulate("draft_only", {type:"draft"});
        simulate("withdraw_and_draft", {type:"withdraw_and_draft"});
        output.branch_count = alternatives.size;
        output.unchanged_in_simulation = baseline === fingerprint(source);
        output.approval = proposeAndApprove(input.alternative);
      }
      const effects = run(source, "MATCH (:SimulatedEffect {status:'unsent',verification:'synthetic'}) RETURN count(*) AS n")[0].n;
      if (effects === 1) output.external = "simulated_unsent_draft";
      output.lead_state = get(source).lead;
      const reassessed = violation(source);
      output.final_state = reassessed === null ? "requires_evidence" : initial === "clear" ? "clear"
        : get(source).status === "withdrawn" ? "no_longer_applicable"
        : reassessed ? "requires_founder_review" : "resolved_by_state";
    }
    return { output, evidence_categories: [...evidence].sort() };
  } finally {
    source.free();
  }
}
