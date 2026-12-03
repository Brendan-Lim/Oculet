import { NAMES } from "../../content/presentation";
// Public synthetic display export "oculet-public-synthetic" v1 (DEMO-REC-01): allowlisted, synthetic-only display data
// for the three required scenarios. It carries titles, kinds, departments and narrative copy. Every computed value
// (state, paths, findings, branches, approval, remaining capacity) comes from the Relate WASM engine at run time.

import inputs from "./frozen/browser-inputs.v1.json";
import type { CaseInput, Display, Fixture, Scenario } from "./engine";

export const EXPORT_VERSION = "oculet-public-synthetic v1";
export const FIXTURE = inputs as unknown as Fixture & { cases: (CaseInput & { native: Record<string, unknown> })[] };
export const CASES = FIXTURE.cases;

export interface ScenarioDef {
  key: "launch" | "budget" | "prospect"; id: Scenario; title: string; short: string; detector: string; detectorName: string;
  display: Display[]; extra: { id: string; title: string; kind: string; dept: string; rel?: [string, string, string] }[];
  agents: { role: string; dept: string; runtime: string; belief: string }[];
  event: { who: string; text: (i: CaseInput) => string };
  observation: { tool: string; request: (i: CaseInput) => Record<string, unknown>; channel: string };
  findingEntities: string[];
  branchText: Record<string, string>;
}

export const SCENARIOS: ScenarioDef[] = [
  {
    key: "launch", id: "DEMO-A", title: "The broken product launch", short: "Broken launch", detector: "CF-01", detectorName: "Timeline",
    display: [
      { id: "release", title: "Release 2.0 ship date", kind: "Milestone", dept: "engineering" },
      { id: "campaign", title: "Launch campaign", kind: "Task", dept: "marketing" },
      { id: "support", title: "Help-centre launch article", kind: "Task", dept: "support" },
      { id: "contract", title: NAMES.onboarding, kind: "Commitment", dept: "sales" },
    ],
    extra: [],
    agents: [
      { role: "Engineering agent", dept: "engineering", runtime: "synthetic coding agent", belief: "Release 2.0 is on track" },
      { role: "Marketing agent", dept: "marketing", runtime: "synthetic marketing agent", belief: "Campaign follows the release" },
      { role: "Sales agent", dept: "sales", runtime: "synthetic sales agent", belief: "Onboarding promised to a customer" },
    ],
    event: { who: "Engineering agent", text: (i) => `QA found a blocker. Release 2.0 now becomes available ${fmt(i.available)}.` },
    observation: { tool: "update_milestone", channel: "MCP (synthetic replay of the recorded tool contract)", request: (i) => ({ entity_id: "release", available_at: i.available ?? null, source: "synthetic" }) },
    findingEntities: ["contract", "release"],
    branchText: { reschedule: "Move the onboarding commitment to the new release date", withdraw: "Withdraw the onboarding commitment" },
  },
  {
    key: "budget", id: "DEMO-B", title: "The double-spent budget", short: "Double-spent budget", detector: "CF-02", detectorName: "Budget",
    display: [
      { id: "budget", title: "Growth test budget", kind: "Resource", dept: "finance" },
      { id: "campaign", title: "Campaign ads", kind: "Task", dept: "marketing" },
    ],
    extra: [],
    agents: [
      { role: "Marketing agent", dept: "marketing", runtime: "synthetic marketing agent", belief: "Reserves test credits for ads" },
      { role: "Sales agent", dept: "sales", runtime: "synthetic sales agent", belief: "Reserves test credits for an event" },
    ],
    event: { who: "Marketing agent", text: (i) => `Requests ${i.first} of ${i.capacity} test credits. A second agent then asks for ${i.requested}.` },
    observation: { tool: "reserve_budget", channel: "MCP controlled reservation path (synthetic replay)", request: (i) => ({ resource: "budget", quantity: i.first, then_requested: i.requested, unit: "test_credits" }) },
    findingEntities: ["budget", "campaign"],
    branchText: { larger: "Reserve the larger amount", smaller: "Reserve a smaller amount", selected: "Reserve the reduced amount", low: "Reserve a low amount" },
  },
  {
    key: "prospect", id: "DEMO-C", title: "The prospect that became a customer risk", short: "Prospect risk", detector: "CF-05", detectorName: "Commitment",
    display: [
      { id: "release", title: "Audit log export capability", kind: "Decision", dept: "engineering" },
      { id: "contract", title: "Pilot promise: audit log export", kind: "Commitment", dept: "sales" },
    ],
    extra: [{ id: "lead", title: NAMES.pilotProspect, kind: "Lead", dept: "sales", rel: ["contract", "AFFECTS", "lead"] }],
    agents: [
      { role: "Marketing agent", dept: "marketing", runtime: "synthetic outreach agent", belief: "Sent a cold email" },
      { role: "Sales agent", dept: "sales", runtime: "synthetic sales agent", belief: "Proposes a pilot promise" },
      { role: "Engineering agent", dept: "engineering", runtime: "synthetic coding agent", belief: "Owns the export capability" },
    ],
    event: { who: "Synthetic test inbox", text: () => "A prospect replies: “Can the pilot include audit log export?” The sales agent proposes to promise it." },
    observation: { tool: "provider read (synthetic Gmail-shaped reply)", channel: "Simulated provider observation · no mailbox was read", request: (i) => ({ capability_status: i.capability ?? null, lead_state: "potential" }) },
    findingEntities: ["contract", "release"],
    branchText: { draft_only: "Prepare an unsent clarification draft only", withdraw_and_draft: "Withdraw the proposed promise and prepare an unsent draft" },
  },
];

export function fmt(iso?: string | null) {
  if (!iso) return "with no recorded date";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export const STAGES = [
  "Independent agents", "Triggering event", "Observation", "Relate graph update", "Business Blast Radius",
  "Conflict detection", "Parallel Futures", "Founder approval", "Execution", "Resolution",
];
