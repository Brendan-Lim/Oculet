// Graph presentation model: derives department membership (identity only, never state) from relationships that the
// adapter returned. The backend does not assign departments, so every assignment records its basis and is labelled
// "derived" in the UI. Records with no basis stay in an explicit "Unassigned" group; nothing is guessed.
import type { Entity, GraphProjection, Relationship } from "../adapter/contract.ts";

export type Dept = "founder" | "engineering" | "marketing" | "sales" | "support" | "finance" | "unassigned";
export const DEPT_ORDER: Dept[] = ["founder", "engineering", "sales", "marketing", "support", "finance", "unassigned"];
export const DEPT_LABEL: Record<Dept, string> = {
  founder: "Founder", engineering: "Engineering", marketing: "Marketing", sales: "Sales",
  support: "Support", finance: "Finance", unassigned: "Unassigned",
};

export type DeptBasis = "business_function" | "agent_performs" | "founder_kind" | "none";
export interface MembershipEvidence { dept: Dept; basis: DeptBasis; via?: string; quality?: string; verification?: string }
export interface Membership extends MembershipEvidence { alternatives?: MembershipEvidence[] }

/** Relationship kinds that mean "the subject depends on the object" (object is the prerequisite). */
export const DEPENDENCY_KINDS = new Set(["DEPENDS_ON", "REQUIRES", "RELIES_ON", "CONSUMES"]);
/** Ownership kinds expressed by island membership rather than drawn edges. */
export const OWNERSHIP_KINDS = new Set(["RESPONSIBLE_FOR", "PERFORMS"]);

/** The title exactly as stored in the record. Evidence, history and approval details always show this one. */
export const storedTitle = (e: Entity) => (e.current?.fields?.title as string | undefined) || e.id;





const TEST_TERMS = /\bwatchforge\b|\btest fixture\b/i;
const KIND_ALIAS: Record<string, string> = {
  Milestone: "Release milestone", Commitment: "Customer commitment", Task: "Task", Decision: "Decision", Resource: "Resource",
};
export const isAliased = (e: Entity) => TEST_TERMS.test(storedTitle(e));
export const titleOf = (e: Entity) => (isAliased(e) ? KIND_ALIAS[e.kind] ?? e.kind : storedTitle(e));
/** "Displayed milestone alias with its original stored title" for approval and evidence contexts. */
export const titleWithStored = (e: Entity) => (isAliased(e) ? `${titleOf(e)} (stored title “${storedTitle(e)}”)` : storedTitle(e));

function deptFromTitle(title: string): Dept | null {
  const t = title.toLowerCase();
  for (const d of ["engineering", "marketing", "sales", "support", "finance"] as Dept[]) if (t.includes(d)) return d;
  if (t.includes("founder") || t.includes("leadership")) return "founder";
  return null;
}

export function deriveMembership(p: Pick<GraphProjection, "entities" | "relationships">): Map<string, Membership> {
  const byId = new Map(p.entities.map((e) => [e.id, e]));
  const candidates = new Map<string, MembershipEvidence[]>();
  const functions = new Map<string, Dept>();
  const add = (id: string, evidence: MembershipEvidence) => {
    const all = candidates.get(id) ?? [];
    all.push(evidence);
    candidates.set(id, all);
  };
  for (const e of p.entities) if (e.kind === "BusinessFunction") {
    const dept = deptFromTitle(storedTitle(e)) ?? "unassigned";
    functions.set(e.id, dept);
    add(e.id, { dept, basis: "business_function", via: e.id, verification: e.current?.verification });
  }
  for (const r of p.relationships) {
    if (r.kind !== "RESPONSIBLE_FOR") continue;
    const ownerFn = functions.get(r.subject_id);
    const assignedFn = byId.get(r.subject_id)?.kind === "Agent" ? functions.get(r.object_id) : undefined;
    const dept = ownerFn ?? assignedFn;
    const id = ownerFn ? r.object_id : r.subject_id;
    if (dept && byId.has(id)) add(id, { dept, basis: "business_function", via: r.id,
      quality: r.quality, verification: r.verification });
  }
  for (const r of p.relationships) {
    if (r.kind !== "PERFORMS" || byId.get(r.subject_id)?.kind !== "Agent" || !byId.has(r.object_id)) continue;
    for (const owner of candidates.get(r.subject_id) ?? []) {
      if (owner.basis !== "business_function" || owner.dept === "unassigned") continue;
      add(r.object_id, { dept: owner.dept, basis: "agent_performs", via: r.id,
        quality: r.quality, verification: r.verification });
    }
  }
  const out = new Map<string, Membership>();
  for (const e of p.entities) {
    const all = candidates.get(e.id);
    if (!all?.length) {
      out.set(e.id, e.kind === "Policy" || e.kind === "Goal" ? { dept: "founder", basis: "founder_kind" }
        : { dept: "unassigned", basis: "none" });
      continue;
    }
    const priority = (m: MembershipEvidence) => {
      if (m.dept === "unassigned") return 4;
      if (m.basis === "agent_performs") return 3;
      if (m.quality === "inferred") return 2;
      return ["founder_confirmed", "observed_fact"].includes(m.verification ?? "") ? 0 : 1;
    };
    all.sort((a, b) => priority(a) - priority(b) || DEPT_ORDER.indexOf(a.dept) - DEPT_ORDER.indexOf(b.dept)
      || (a.via ?? "").localeCompare(b.via ?? ""));
    out.set(e.id, { ...all[0], alternatives: all.slice(1) });
  }
  return out;
}

/** Relationships drawn as edges (ownership is shown by membership instead). */
export const drawnEdges = (rels: Relationship[]) => rels.filter((r) => !OWNERSHIP_KINDS.has(r.kind));

/** Rank the acyclic component graph. Every record in a cycle shares a rank. */
export function dependencyRanks(ids: string[], rels: Relationship[]) {
  const prereqs = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const r of rels) {
    if (DEPENDENCY_KINDS.has(r.kind) && prereqs.has(r.object_id)) prereqs.get(r.subject_id)?.push(r.object_id);
  }
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const component = new Map<string, number>();
  const stack: string[] = [];
  const active = new Set<string>();
  let count = 0;
  function visit(id: string) {
    order.set(id, order.size);
    low.set(id, order.get(id)!);
    stack.push(id);
    active.add(id);
    for (const next of prereqs.get(id)!) {
      if (!order.has(next)) {
        visit(next);
        low.set(id, Math.min(low.get(id)!, low.get(next)!));
      } else if (active.has(next)) low.set(id, Math.min(low.get(id)!, order.get(next)!));
    }
    if (low.get(id) !== order.get(id)) return;
    let member: string;
    do {
      member = stack.pop()!;
      active.delete(member);
      component.set(member, count);
    } while (member !== id);
    count++;
  }
  [...ids].sort().forEach((id) => { if (!order.has(id)) visit(id); });
  const byComponent = Array.from({ length: count }, () => new Set<number>());
  let backEdges = 0;
  for (const [id, targets] of prereqs) for (const target of targets) {
    const a = component.get(id)!, b = component.get(target)!;
    if (a === b) backEdges++;
    else byComponent[a].add(b);
  }
  // Tarjan emits prerequisites before their downstream components.
  const ranks: number[] = [];
  for (const targets of byComponent) ranks.push(Math.max(0, ...[...targets].map((x) => ranks[x] + 1)));
  return { rank: new Map(ids.map((id) => [id, ranks[component.get(id)!]])), backEdges };
}
