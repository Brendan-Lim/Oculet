// Oculet adapter contract. One component tree, two adapters:
//   local  → the loopback Oculet API (types follow Local API contract and the

//   public → Relate WASM on a versioned synthetic export (src/adapter/public)
// The UI never computes paths, conflict classifications, metrics, simulations or execution state. It renders what
// an adapter returns and says when a capability is unavailable.

export type Mode = "local" | "public";

/** Provenance kept separately from verification level (DEMO-REC-01). Every rendered value carries one. */
export type Provenance =
  | "actual_local_state"          // read from the local Relate store through the API
  | "synthetic_input"             // a synthetic value entered into a graph (public demo, or an edited parameter)
  | "recorded_historical"         // a historical capture shown as display evidence
  | "computed_wasm"               // computed now by Relate WASM in this browser from synthetic input
  | "hypothetical"                // an isolated branch; never live state
  | "simulated_external"          // a provider effect that did not happen (public demo)
  | "verified_provider";          // an actual provider operation with independent readback

export type Verification = "observed_fact" | "agent_claim" | "ai_interpretation" | "founder_confirmed" | string;

export interface Revision {
  id: string; event_key: string; source_namespace: string; source_scope: string; source_record_id: string;
  source_revision: number; verification: Verification; effective_at: string | null; occurred_at: string | null;
  observed_at: string | null; ingested_at: string | null; correlation_id: string | null; causation_id: string | null;
  evidence_ids: string[];
  fields: { title?: string | null; status?: string | null; due_at?: string | null; available_at?: string | null; details?: string | null; [k: string]: unknown };
}

export interface Entity {
  id: string; kind: string; state: string; current: Revision | null;
  candidates?: string[]; candidates_truncated?: boolean;
  capacity?: number | null; available?: number | null; unit?: string | null;
}

export interface Relationship {
  id: string; subject_id: string; object_id: string; kind: string; quality: string;
  revision_id?: string; verification: Verification; evidence_ids: string[];
}

export interface GraphProjection {
  graph_revision: number; entities: Entity[]; relationships: Relationship[]; truncated: boolean;
  limit: number; provenance: Provenance;
}

export interface DependencyPath { entity_ids: string[]; relationship_ids: string[]; evidence_ids: string[]; uncertain: boolean }

export interface BlastRadius {
  contract_version: number; graph_revision: number; root: Entity;
  affected: { entity: Entity; paths: DependencyPath[] }[];
  business_context?: unknown; completeness: string | Record<string, unknown>;
  provenance: Provenance; query?: string;
}

export interface Finding {
  id: string; detector: string; classification: "confirmed" | "potential" | "unknown" | string;
  completeness: string; constraint: string; dependency_paths: DependencyPath[]; entity_ids: string[];
  evidence_ids: string[]; explanation: string; fact_categories: string[]; founder_review: boolean;
  inputs: Record<string, unknown>; next_step?: string; rule_version: number; severity: string; state: string;
  graph_revision: number; trigger_event_key?: string; updated_at?: string;
}

export interface Conflicts { graph_revision: number; completeness: string; findings: Finding[]; provenance: Provenance }

export interface Metric {
  name: string; value: number | null; definition: string; source_records: string[];
  graph_revision: number; computed_at: string; completeness: string;
}
export interface Metrics {
  graph_revision: number; computed_at: string; metrics: Metric[];
  resources?: unknown[]; resource_completeness?: string; integrations?: unknown[]; integration_completeness?: string;
  provenance: Provenance;
}

export interface ActivityItem {
  event_key: string; event_id: string; event_kind: string; actor_id: string | null; agent_id: string | null;
  runtime_id: string | null; session_id: string | null; status: string; summary: string | null;
  verification: Verification; occurred_at: string | null; observed_at: string | null; ingested_at: string | null;
  evidence_ids: string[];
}
export interface Activity { graph_revision: number; activity: ActivityItem[]; truncated: boolean; provenance: Provenance }

export interface Principal {
  principal_id: string; runtime: string; session: string; agent_id: string | null; state: string;
  permission: string; last_authenticated_at: string | null; last_event_key: string | null; activity_coverage: string[];
}
export interface Integrations {
  transport: string; graph_revision: number; principals: Principal[];
  providers: { provider: string; state: string; reason?: string }[]; provenance: Provenance;
  direct_providers?: DirectProviderStatus[];
}
export interface DirectProviderStatus {
  provider: string; adapter_available: boolean; configuration: string; authorization: string;
  credential_expires_at: string | null; last_authorized_read_at: string | null;
  last_recorded_receipt: { recorded_at: string; graph_revision: number } | null;
  scheduled_sync_available: boolean;
}

export interface ProposalSummary {
  id: string; version: number; state: string; title: string; conflicts: string[]; graph_revision: number; updated_at: string; expires_at: string;
}
export interface ProposalPage { contract_version: 5; proposals: ProposalSummary[]; next_cursor: string | null }

export interface Operation { kind: string; target: string; [k: string]: unknown }
export interface ProposalDetail {
  proposal: {
    id: string; version: number; state: string; graph_revision: number; operation_digest: string;
    input: { title: string; conflicts: string[]; operations: Operation[]; expires_at: string; expected_benefit: string; uncertainty: string[] };
    integrations: string[]; required_authority: string[]; subjects: string[]; target_revisions: Record<string, string>;
    proposer: string; proposer_role: string; created_at: string; updated_at: string; evidence_ids: string[];
  };
  approval: Record<string, unknown> | null;
  execution: Record<string, unknown> | null;
  history: { actor: string; at: string; id: string; sequence: number; state: string; version: number }[];
}

export interface Branch {
  id: string; proposal_id: string; proposal_version: number; operation_digest: string; operations: Operation[];
  proposed_benefit: string; eligible_for_approval: boolean; failure: unknown;
  original_conflicts: string[]; remaining: Finding[]; resolved_or_no_longer_applicable: Finding[]; new_or_worsened: Finding[];
  affected_entities: string[]; affected_departments: string[]; affected_commitments: string[];
  dependency_paths: Record<string, DependencyPath[]>; coverage: Record<string, unknown>;
  resource_impact: unknown; policy_outcomes: unknown[]; external_effects: string; required_external_operations: unknown[];
  necessary_decisions: string[]; uncertainty: unknown; runtime_ms: number;
  source_graph_revision: number; source_state_fingerprint: string; approval_state_fingerprint?: string;
}
export interface Simulation {
  id: string; state: string; source_graph_revision: number; source_state_fingerprint: string; evaluated_at: string;
  branches: Branch[]; measurements: Record<string, unknown>; provenance: Provenance;
}

export interface ReviewInput {
  proposal: { id: string; version: number }; decision: "approve" | "reject" | "defer" | "revoke";
  simulation_id?: string; branch_id?: string; operation_digest?: string; expires_at?: string;
}

/** Explicit result wrapper: the UI must render unavailable / error states, never invent data. */
export type Result<T> =
  | { ok: true; data: T; readAt: string }
  | { ok: false; status: "unavailable" | "unauthorized" | "error" | "not_found"; reason: string; httpStatus?: number };

export interface Capabilities {
  mode: Mode;
  label: string;                      // e.g. "Local · native Relate" or "Public demo · Relate WASM · synthetic"
  founderDecisions: boolean;          // founder inbox, simulation and review routes available
  liveProviders: false;               // the frontend never dispatches provider operations itself
  notes: string[];
}

export interface Adapter {
  capabilities(): Promise<Capabilities>;
  revision(): Promise<Result<{ graph_revision: number }>>;
  graph(limit?: number): Promise<Result<GraphProjection>>;
  entity(id: string): Promise<Result<Entity>>;
  history(id: string): Promise<Result<{ graph_revision: number; revisions: Revision[]; truncated: boolean }>>;
  context(id: string): Promise<Result<{ graph_revision: number; entity: Entity; relationships: Relationship[]; truncated: boolean }>>;
  blastRadius(id: string): Promise<Result<BlastRadius>>;
  conflicts(): Promise<Result<Conflicts>>;
  conflictHistory(id: string): Promise<Result<{ history?: unknown[]; versions?: unknown[]; [k: string]: unknown }>>;
  metrics(): Promise<Result<Metrics>>;
  activity(limit?: number): Promise<Result<Activity>>;
  integrations(): Promise<Result<Integrations>>;
  coverage(): Promise<Result<{ graph_revision: number; truncated: boolean; bounded_events: unknown[] }>>;
  proposals(after?: string | null, state?: string): Promise<Result<ProposalPage>>;
  proposal(id: string): Promise<Result<ProposalDetail>>;
  simulate(refs: { id: string; version: number }[]): Promise<Result<Simulation>>;
  simulation(id: string): Promise<Result<Simulation>>;
  review(input: ReviewInput): Promise<Result<ProposalDetail | Record<string, unknown>>>;
  reconcile(ref: { id: string; version: number }): Promise<Result<Record<string, unknown>>>;
}
