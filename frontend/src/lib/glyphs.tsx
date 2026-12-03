
// Each state has a distinct shape, so colour is never the only cue (criterion: glyph + word + colour).
import type { ReactNode } from "react";

const C = "currentColor";
const G: Record<string, ReactNode> = {
  confirmed: <path d="M6 1 L11 6 L6 11 L1 6 Z" fill={C} />,
  potential: <path d="M6 1.6 L10.4 6 L6 10.4 L1.6 6 Z" fill="none" stroke={C} strokeWidth="1.5" />,
  unknown: <><rect x="1.5" y="1.5" width="9" height="9" fill="none" stroke={C} strokeWidth="1.3" strokeDasharray="2 1.5" /><path d="M4.6 4.7a1.5 1.5 0 1 1 2.1 1.4c-.5.2-.7.5-.7 1" fill="none" stroke={C} strokeWidth="1.2" /><circle cx="6" cy="8.6" r=".7" fill={C} /></>,
  clear: <circle cx="6" cy="6" r="4.3" fill="none" stroke={C} strokeWidth="1.4" />,
  verified: <path d="M2 6.3 L4.8 9 L10 3.2" fill="none" stroke={C} strokeWidth="1.8" strokeLinecap="square" />,
  hypo: <><circle cx="3" cy="3" r="1.6" fill={C} /><circle cx="3" cy="9.5" r="1.6" fill={C} /><circle cx="9.2" cy="5" r="1.6" fill={C} /><path d="M3 4.4 V8 M3 6.8 C3 5.3 6 5 7.8 5" fill="none" stroke={C} strokeWidth="1.2" /></>,
  sim: <circle cx="6" cy="6" r="4.3" fill="none" stroke={C} strokeWidth="1.4" strokeDasharray="1.6 1.6" />,
  claim: <path d="M2 3h8v5H5.5L3 10V8H2z" fill="none" stroke={C} strokeWidth="1.3" strokeLinejoin="round" />,
  founder: <path d="M6 1.3 L7.4 4.4 L10.7 4.6 L8.1 6.8 L9 10.1 L6 8.3 L3 10.1 L3.9 6.8 L1.3 4.6 L4.6 4.4 Z" fill={C} />,
  observed: <><circle cx="6" cy="6" r="4.4" fill="none" stroke={C} strokeWidth="1.3" /><circle cx="6" cy="6" r="1.8" fill={C} /></>,
  interp: <path d="M1.5 7 C3 3.5 4.5 3.5 6 6 S9 8.5 10.5 5" fill="none" stroke={C} strokeWidth="1.4" />,
  blocked: <><circle cx="6" cy="6" r="4.4" fill="none" stroke={C} strokeWidth="1.4" /><path d="M3 9 L9 3" stroke={C} strokeWidth="1.4" /></>,
  stale: <><circle cx="6" cy="6" r="4.4" fill="none" stroke={C} strokeWidth="1.4" /><path d="M6 3.2 V6.2 L8 7.4" fill="none" stroke={C} strokeWidth="1.4" /></>,
  partial: <><circle cx="6" cy="6" r="4.4" fill="none" stroke={C} strokeWidth="1.4" /><path d="M6 1.6 A4.4 4.4 0 0 1 6 10.4 Z" fill={C} /></>,
  changed: <path d="M2 6 H9 M6.5 3 L9.5 6 L6.5 9" fill="none" stroke={C} strokeWidth="1.5" />,
  pin: <><path d="M6 1.5 V7 M3.5 4.5 H8.5 M6 7 L6 10.5" stroke={C} strokeWidth="1.4" fill="none" /><circle cx="6" cy="4.5" r="2.4" fill="none" stroke={C} strokeWidth="1.3" /></>,
  replay: <><path d="M3 3.5 A4 4 0 1 1 2 6.5" fill="none" stroke={C} strokeWidth="1.4" /><path d="M1 2 L3 4 L5 2.3" fill="none" stroke={C} strokeWidth="1.3" /></>,
  lock: <><rect x="2.5" y="5.2" width="7" height="5.3" fill="none" stroke={C} strokeWidth="1.3" /><path d="M4 5.2 V3.8 a2 2 0 0 1 4 0 V5.2" fill="none" stroke={C} strokeWidth="1.3" /></>,
  search: <><circle cx="5" cy="5" r="3.4" fill="none" stroke={C} strokeWidth="1.4" /><path d="M7.6 7.6 L10.6 10.6" stroke={C} strokeWidth="1.5" /></>,
  plus: <path d="M6 2 V10 M2 6 H10" stroke={C} strokeWidth="1.5" />,
  minus: <path d="M2 6 H10" stroke={C} strokeWidth="1.5" />,
  fit: <path d="M1.5 4 V1.5 H4 M8 1.5 H10.5 V4 M10.5 8 V10.5 H8 M4 10.5 H1.5 V8" fill="none" stroke={C} strokeWidth="1.4" />,
  list: <path d="M1.5 3 H10.5 M1.5 6 H10.5 M1.5 9 H10.5" stroke={C} strokeWidth="1.4" />,
  arrow: <path d="M2 6 H10 M7 3 L10 6 L7 9" fill="none" stroke={C} strokeWidth="1.5" />,
  islands: <><rect x="1" y="1" width="4.5" height="4.5" rx="1.2" fill={C} /><rect x="6.5" y="1" width="4.5" height="4.5" rx="1.2" fill={C} opacity=".55" /><rect x="1" y="6.5" width="10" height="4.5" rx="1.2" fill={C} opacity=".75" /></>,
  tracks: <path d="M1 3 H11 M1 6 H11 M1 9 H11" stroke={C} strokeWidth="1.4" strokeDasharray="3 1.5" />,
  play: <path d="M3 2 L10 6 L3 10 Z" fill={C} />,
  pause: <path d="M3 2 H5 V10 H3 Z M7 2 H9 V10 H7 Z" fill={C} />,
  step: <path d="M2 2 L8 6 L2 10 Z M9 2 H10.5 V10 H9 Z" fill={C} />,
  close: <path d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5" stroke={C} strokeWidth="1.5" />,
};

export function Glyph({ name, size = 12 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" focusable="false">{G[name]}</svg>;
}

const K: Record<string, ReactNode> = {
  Milestone: <path d="M4 14V2.5M4 3h7.5l-1.6 2.5L11.5 8H4" fill="none" stroke={C} strokeWidth="1.6" strokeLinejoin="round" />,
  Commitment: <><path d="M3 8.5l3 3 7-7.5" fill="none" stroke={C} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /><circle cx="8" cy="8" r="6.6" fill="none" stroke={C} strokeWidth="1.3" opacity=".45" /></>,
  Task: <><rect x="2.5" y="2.5" width="11" height="11" rx="3" fill="none" stroke={C} strokeWidth="1.5" /><path d="M5.3 8.2l1.8 1.8 3.6-3.8" fill="none" stroke={C} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></>,
  Customer: <><circle cx="8" cy="5.5" r="2.7" fill="none" stroke={C} strokeWidth="1.5" /><path d="M2.8 14c.6-2.8 2.7-4.2 5.2-4.2s4.6 1.4 5.2 4.2" fill="none" stroke={C} strokeWidth="1.5" strokeLinecap="round" /></>,
  Lead: <><circle cx="8" cy="8" r="5.8" fill="none" stroke={C} strokeWidth="1.4" /><circle cx="8" cy="8" r="2.8" fill="none" stroke={C} strokeWidth="1.4" /><circle cx="8" cy="8" r=".9" fill={C} /></>,
  Resource: <><ellipse cx="8" cy="4.5" rx="5" ry="2" fill="none" stroke={C} strokeWidth="1.4" /><path d="M3 4.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" fill="none" stroke={C} strokeWidth="1.4" /></>,
  Decision: <path d="M8 14V9M8 9L3.5 4.5M8 9l4.5-4.5M3 7V4h3M13 7V4h-3" fill="none" stroke={C} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />,
  Policy: <path d="M8 1.8l5 2v4.1c0 3-2.2 5.2-5 6.3-2.8-1.1-5-3.3-5-6.3V3.8z" fill="none" stroke={C} strokeWidth="1.4" strokeLinejoin="round" />,
  Goal: <path d="M8 1.8l1.8 3.8 4.1.5-3 2.9.8 4.1L8 11.1l-3.7 2 .8-4.1-3-2.9 4.1-.5z" fill="none" stroke={C} strokeWidth="1.4" strokeLinejoin="round" />,
  Agent: <circle cx="8" cy="8" r="6" fill="none" stroke={C} strokeWidth="1.4" />,
};

export function KindIcon({ kind, size = 16 }: { kind: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">{K[kind] ?? K.Task}</svg>;
}

export type MarkKind = "confirmed" | "potential" | "unknown" | "clear" | "verified" | "hypo" | "sim" | "blocked" | "stale" | "partial" | "ink";
const WORDS: Record<string, string> = { confirmed: "Confirmed", potential: "Potential", unknown: "Unknown", clear: "Clear", verified: "Verified", hypo: "Hypothetical", sim: "Simulated", blocked: "Blocked", stale: "Stale", partial: "Partial" };
const CLS: Record<string, string> = { blocked: "unknown", stale: "potential", partial: "potential" };

/** State chip: glyph + word + colour. */
export function Mark({ kind, children }: { kind: MarkKind; children?: ReactNode }) {
  return <span className={`st st--${CLS[kind] ?? kind}`}><Glyph name={kind === "ink" ? "arrow" : kind} size={11} />{children ?? WORDS[kind] ?? kind}</span>;
}

const PROV: Record<string, [string, string]> = {
  founder_confirmed: ["founder", "Founder confirmed"], agent_claim: ["claim", "Agent claim"],
  observed_fact: ["observed", "Observed external fact"], ai_interpretation: ["interp", "AI interpretation"],
};
/** Verification category (WF-15): the four kinds every consequential record distinguishes. */
export function Verif({ v }: { v: string }) {
  const [g, t] = PROV[v] ?? ["unknown", v.replace(/_/g, " ")];
  return <span className="prov"><Glyph name={g} size={11} />{t}</span>;
}

const PROVENANCE: Record<string, [string, string, string]> = {
  actual_local_state: ["observed", "Actual local state", "st--clear"],
  synthetic_input: ["claim", "Synthetic input", "st--clear"],
  recorded_historical: ["replay", "Recorded historical evidence", "st--unknown"],
  computed_wasm: ["verified", "Computed now · Relate WASM", "st--clear"],
  hypothetical: ["hypo", "Hypothetical branch", "st--hypo"],
  simulated_external: ["sim", "Simulated external effect", "st--sim"],
  verified_provider: ["verified", "Verified provider operation", "st--verified"],
  provider_unverified: ["unknown", "Provider attempt · not independently verified", "st--unknown"],
};
/** Provenance badge (DEMO-REC-01): kept separate from verification level. */
export function ProvenanceBadge({ p }: { p: string }) {
  const [g, t, cls] = PROVENANCE[p] ?? ["unknown", p, "st--unknown"];
  return <span className={`st ${cls}`} data-provenance={p}><Glyph name={g} size={11} />{t}</span>;
}
