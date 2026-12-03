
// - workforce statuses come from the provider registry (reconciled with the latest recorded evidence);



// - nothing here is a computed result. Every landing figure is either a sourced survey statement or a labelled illustration.
import { PROVIDERS, STATUS_LABEL } from "../providers/registry";
import { NAMES } from "../content/presentation";
import CAPS from "../content/capabilities.json";

export const STATUS = Object.fromEntries(Object.entries(STATUS_LABEL).map(([k, v]) => [k, { label: v.label, tone: v.tone, note: v.label }]));
export const KIND = { agent: "Autonomous agent", tool: "AI tool", context: "Context source", system: "Business system" };

const P = (id: string) => PROVIDERS.find((p) => p.id === id)!;
type W = { id: string; provider: string; name: string; kind: string; dep: string; role: string; status: string; side: "l" | "r"; statusDetail: string;
  belief: string; prov: "recorded-fixture" | "illustrative"; joined: { mark: [string, string]; tone: string; why?: string };
  
  see?: { href: string; text: string } };
const w = (id: string, provider: string, dep: string, role: string, side: "l" | "r", belief: string, prov: W["prov"], joined: W["joined"]): W =>
  ({ id, provider, name: P(provider).product, kind: P(provider).kind, dep, role, status: P(provider).status, side, statusDetail: P(provider).statusDetail, belief, prov, joined });




export const WORKFORCE: W[] = [
  w("claude", "claude-code", "engineering", "Chief of staff and engineering", "l", "Release 2.0 moved to 14 Dec", "recorded-fixture", { mark: ["changed", "Changed"], tone: "changed" }),
  w("codex", "codex", "engineering", "Software engineering", "l", "Release branch cut for 14 Dec", "illustrative", { mark: ["clear", "Agrees"], tone: "ok" }),
  w("github", "github", "engineering", "Engineering records and milestones", "l", "Milestone 2.0 · due 14 Dec", "illustrative", { mark: ["clear", "Agrees"], tone: "ok" }),
  { ...w("wispr", "wispr-flow-notetaker", "founder", "Meeting context and recorded decisions", "r", `Call notes: ${NAMES.onboardingLower} for the ${NAMES.existingCustomer.toLowerCase()} by 11 Dec`, "illustrative", { mark: ["confirmed", "CF-01 Timeline"], tone: "conf", why: "Due three days before the release" }),
    // Wispr now has a real recorded test incident (#incident). This item is the illustration, and says so on the item.
    see: { href: "#incident", text: "Illustration · the recorded Wispr test is below" } },
  w("viktor", "viktor", "marketing", "Operations, marketing and business tasks", "r", "Launch email scheduled for 9 Dec", "illustrative", { mark: ["confirmed", "CF-06 Stale date"], tone: "conf", why: "Still uses the superseded 9 Dec" }),
  w("gmail", "gmail", "sales", "Customer correspondence", "r", `The ${NAMES.pilotProspect.toLowerCase()} asks: “audit log export in the pilot?”`, "recorded-fixture", { mark: ["clear", "Lead · not qualified"], tone: "ok" }),
];

/** Stack members with no Oculet adapter yet. Shown by name, role and status only: no observation, no connector line. */
export const NEXT = [
  { id: "happen", provider: "happenstance", role: "Recruiting, networking and prospect discovery" },
  { id: "grok", provider: "grok", role: "General business tasks and research" },
].map((n) => ({ ...n, name: P(n.provider).product, kind: P(n.provider).kind, status: P(n.provider).status, statusDetail: P(n.provider).statusDetail }));

export const WEEK = [
  { day: "Mon", dep: "engineering", who: "Engineering · Claude Code", act: "Moves Release 2.0 from 9 to 14 December.", why: "Reasonable: QA found a blocker." },
  { day: "Tue", dep: "marketing", who: "Marketing · Viktor", act: "Sends the launch announcement for 9 December.", why: "Reasonable: nobody told it." },
  { day: "Wed", dep: "sales", who: "Sales agent", act: `Confirms ${NAMES.onboardingLower} for an ${NAMES.existingCustomer.toLowerCase()} on 11 December.`, why: "Reasonable: the plan it last saw said so." },
  { day: "Fri", dep: "founder", who: "Founder", act: "Hears about the clash from the customer.", why: "Too late: three promises, two dates.", bad: true },
];

/** Survey evidence. General survey findings about agent oversight and adoption; not Oculet results; no solo-founder
 *  statistic may be inferred. Read each figure with its linked primary source. */
export const EVIDENCE = [
  { id: "MKT-05", n: "45", text: "of B2B buyers say time spent overseeing and correcting agent mistakes consumes more than a quarter of the productivity gains they expected.",
    src: "G2, <i>2026 AI Agents Insight Report</i> (updated 14 Oct 2026). Online survey of 1,019 B2B decision-makers, July 2026, North America, EMEA and APAC. Self-reported." },
  { id: "MKT-06", n: "21", text: "of SMBs (1–249 employees) say employees spend at least six hours a week overseeing AI agent work. At large enterprises, 40%.",
    src: "Same G2 survey, share of organizations by company size (report chart). Segment sample sizes are not published." },
  { id: "MKT-09", n: "34", text: "of U.S. small-business leaders (10–99 employees) are actively piloting AI agents for multi-step planning across systems.",
    src: "Upwork Research Institute, <i>The State of AI Within SMBs in 2026</i> (10 Jun 2026). 750 U.S. business leaders; the AI-agent analysis covers 195 leaders at businesses with 10–99 employees. Pilots, not production use." },
];


type Cap = { lead: string; text: string };
const item = (c: Cap) => ({ lead: c.lead, text: c.text });
export const LIMITS = { verified: CAPS.verified.map(item), guardrails: CAPS.guardrails.map(item), notYet: CAPS.not_yet.map(item) };
export const CAPABILITY_VERSION = `${CAPS.manifest} v${CAPS.version} · ${CAPS.as_of}`;

/** Parallel Futures illustration: restates the three alternatives the local native comparison returns for CF-01. */
export const FUTURES = [
  { name: "Pull the release back to 9 Dec", ops: [["revise_milestone", "release", "available_at → 9 Dec 09:00"]], tradeoff: "Changes engineering's delivery date. The customer commitment is untouched.", external: [] as string[][] },
  { name: "Move onboarding to 14 Dec and retitle the milestone", ops: [["revise_commitment", "contract", "due_at → 14 Dec 09:00"], ["github_milestone_title", "release", "dedicated test repository · milestone 1"]], tradeoff: "Changes what was agreed with the customer and requires one external GitHub write.", external: [["GitHub", "milestone title", "blocked: integrated write credential"]] },
  { name: "Withdraw the onboarding commitment", ops: [["withdraw_commitment", "contract", "status → withdrawn"]], tradeoff: "Removes a customer commitment entirely. Customer agreement to the change is not established.", withdraws: true, external: [] as string[][] },
];
