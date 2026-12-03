// Recorded Relate-backed measurements and comparisons used on the landing page. Every value is copied from the frozen

// Relate-backed Oculet implementation: not isolated database benchmarks, not sustained throughput, not provider latency.
export const PERF_SOURCE = "Application benchmark";
export const PERF = [
  { entities: 100, nodes: 656, relationships: 808, blastP50: 11.993, blastN: 24, eventP50: 27.218, eventN: 4 },
  { entities: 500, nodes: 2374, relationships: 2982, blastP50: 12.027, blastN: 24, eventP50: 26.909, eventN: 4 },
  { entities: 1000, nodes: 4526, relationships: 5682, blastP50: 17.409, blastN: 24, eventP50: 52.594, eventN: 4 },
  { entities: 1350, nodes: 6044, relationships: 7589, blastP50: 12.14, blastN: 24, eventP50: 28.119, eventN: 4 },
];
export const CONTEXT_SOURCE = "Connected-context benchmark";
/** Six scripted founder tasks, matched data and record budget; no model trials, no human participants. */
export const CONTEXT = [
  { key: "A_department", label: "Department-only context", recall: 15.278, pathRecall: 0, latencyMs: 0.10617 },
  { key: "C_graph_disabled", label: "Graph traversal disabled", recall: 33.333, pathRecall: 0, latencyMs: 1.48383 },
  { key: "B_flat_shared", label: "Strong flat shared context", recall: 100, pathRecall: 100, latencyMs: 0.19633 },
  { key: "C_relate", label: "Relate-connected context", recall: 100, pathRecall: 100, latencyMs: 8.31517 },
];
/** Metric names, exactly as defined in the comparative evaluation: recall = share of the task's expected relevant records
 *  returned; pathRecall = share of expected dependency paths returned; latencyMs = mean retrieval latency per task. */
export const CONTEXT_METRICS = { recall: "Relevant-record recall", pathRecall: "Dependency-path recall", latencyMs: "Mean retrieval time" };
/** Largest final workload (performance-metrics.json, tier 1350, final_cardinality). Snapshot simulation stopped at the
 *  node limit on the larger tiers (simulation_status: snapshot_node_limit). */
export const LARGEST = { entities: 1354, nodes: 6044, relationships: 7589 };

export const PARITY_SOURCE = "Native and browser parity results";
export const PARITY = { variants: 11, engines: [{ name: "Chromium", version: "158.0.8127.37", matched: 11 }, { name: "WebKit", version: "26.0", matched: 11 }, { name: "Firefox", version: "146.0.1", matched: 11 }] };
/** Oculet's application-level conflict rules (CF-01..CF-08) running on the Relate graph. Not a Relate-only result. */
export const CONFLICT_SOURCE = ["Deterministic conflict rule evaluation", "Reviewed deterministic rule outcomes"];
export const CONFLICT = { cases: 80, frozenMatches: 78, adjudicatedMatches: 80, unknownFindings: 18, caseAbstentionRate: 0.225 };





export const STORE_SOURCE = "Matched database benchmark";
export const STORE_METHOD = "Matched database methodology";
export const STORE_ENGINES = { relate: "Relate 1.2.0", sqlite: "SQLite 3.53.4 (indexed)", ladybug: "LadybugDB 0.23.0" };
export const STORE_ENV = "Apple Silicon (arm64), macOS 26.6.2, Python 3.12.15";
export const STORE = [
  { entities: 100, density: "sparse", nodes: 115, relationships: 116, relate: 7502, sqlite: 36864, ladybug: 1171456 },
  { entities: 100, density: "dense", nodes: 115, relationships: 530, relate: 13034, sqlite: 98304, ladybug: 1171456 },
  { entities: 500, density: "sparse", nodes: 515, relationships: 516, relate: 19577, sqlite: 118784, ladybug: 2318336 },
  { entities: 500, density: "dense", nodes: 515, relationships: 2530, relate: 55252, sqlite: 331776, ladybug: 2318336 },
  { entities: 1000, density: "sparse", nodes: 1015, relationships: 1016, relate: 34583, sqlite: 184320, ladybug: 2600960 },
  { entities: 1000, density: "dense", nodes: 1015, relationships: 5030, relate: 115583, sqlite: 622592, ladybug: 2666496 },
  { entities: 1350, density: "sparse", nodes: 1365, relationships: 1366, relate: 47873, sqlite: 233472, ladybug: 2641920 },
  { entities: 1350, density: "dense", nodes: 1365, relationships: 6780, relate: 156748, sqlite: 823296, ladybug: 2772992 },
];
/** Largest dense matched workload, medians in ms (nearest-rank p95 in the method), from STORE_METHOD. */
export const WARM_LARGEST = { relate: 14.083, sqlite: 1.140, ladybug: 2.553, rssMiB: { relate: 67.30, sqlite: 35.12, ladybug: 344.31 } };
export const STORE_RUN = { cases: 24, samples: 2808, seededRecords: 1350, seededRelationships: 6765, updates: 15 };
export const pctSmaller = (a: number, b: number) => (1 - a / b) * 100;
