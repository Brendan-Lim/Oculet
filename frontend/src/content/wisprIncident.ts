
// Allowlisted, sanitized display values only. No provider IDs, event keys, hashes, note text, meeting titles, private


// the public demo's own results are always computed live by Relate WASM.
export const INCIDENT_SOURCE = "Recorded Wispr read and native graph readback";
export const INCIDENT_RECORDED = "2026-12-02";

/** Display aliases. The reopened Relate titles were "Customer onboarding" and "Engineering release"; the business
 *  function is Operations. The provider's own meeting title was blank; the note is described, never quoted. */
export const INCIDENT = {
  provider: {
    product: "Wispr Flow",
    authenticatedTools: 20,
    readTool: "get_meeting",
    transcriptRequested: false,
    retainedSummaryCharacters: 614,
    reopenVerified: true,
    repeat: { recorderAbsentBefore: true, recorderAbsentAfter: true, receipt: "duplicate", graphRevisionUnchanged: true },
    providerWrite: false,
    scheduledSync: false,
  },
  commitment: { title: "Customer onboarding", owner: "Operations", due: "2026-12-11T16:00:00+08:00", verification: "founder_confirmed" },
  release: { title: "Engineering release", original: "2026-12-09T16:00:00+08:00", reported: "2026-12-14T16:00:00+08:00", reportedVia: "update_milestone", reporter: "synthetic local MCP client" },
  relationship: { kind: "REQUIRES", from: "Customer onboarding", to: "Engineering release", verification: "founder_confirmed" },
  finding: { detector: "CF-01", name: "Timeline", potentialAtRevision: 9, confirmedAtRevision: 10 },
  futures: {
    isolatedRevision: 10,
    branches: [
      { option: "expedite_release", label: "Restore the release to 9 Dec", change: { kind: "revise_milestone", target: "Engineering release", to: "2026-12-09T16:00:00+08:00" },
        resolved: ["CF-01"], newOrWorsened: [{ detector: "CF-08", name: "Contradictory information", classification: "potential" }], eligible: false },
      { option: "reschedule_onboarding", label: "Move onboarding to 15 Dec", change: { kind: "revise_commitment", target: "Customer onboarding", to: "2026-12-15T16:00:00+08:00" },
        resolved: ["CF-01"], newOrWorsened: [] as { detector: string; name: string; classification: string }[], eligible: true },
    ],
  },
  approved: "reschedule_onboarding",
  execution: {
    outcome: "verified_success", basis: "durable_local_transaction", revalidation: "passed", graphRevision: 11, providerAttempts: 0,
    reopened: { release: "2026-12-14T16:00:00+08:00", onboarding: "2026-12-15T16:00:00+08:00", finding: "resolved_by_state" },
    providerSourceSurvived: true,
  },
} as const;

/** Format an ISO time in Singapore time, the timezone the workflow was recorded in. */
export const sgt = (iso: string, withTime = true) => new Date(iso).toLocaleString("en-GB", {
  day: "numeric", month: "short", timeZone: "Asia/Singapore", ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
}).replace(",", "") + (withTime ? " SGT" : "");
