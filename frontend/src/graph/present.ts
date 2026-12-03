// Presentation helpers: formatting returned fields for display. No business rules: no classification, no path or
// metric computation. Finding marks are taken from adapter findings exactly as returned.
import type { Entity, Finding } from "../adapter/contract.ts";
import { titleOf } from "./model.ts";

export const fmtDate = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};
export const fmtDateTime = (iso?: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
};
export const short = (id?: string | null, n = 8) => (id ? id.slice(0, n) : "—");

/** One-line key fact from returned fields (formatting only). */
export function keyFact(e: Entity): string {
  const f = e.current?.fields ?? {};
  const parts: string[] = [];
  if (f.due_at) parts.push("Due " + fmtDate(f.due_at as string));
  if (f.available_at && e.kind !== "Commitment") parts.push("Available " + fmtDate(f.available_at as string));
  if (f.status) parts.push(String(f.status));
  if (e.capacity != null) parts.push(`${e.available ?? "?"} of ${e.capacity} ${e.unit ?? ""} available`.trim());
  if (!parts.length && e.state !== "current") parts.push(e.state.replace(/_/g, " "));
  return parts.join(" · ");
}

export interface NodeMark { detector: string; classification: string; primary: boolean; findingId: string }

/** Marks per entity from returned findings. The first entity of a finding carries the ring; others a quieter badge. */
export function marksFromFindings(findings: Finding[]): Map<string, NodeMark[]> {
  const out = new Map<string, NodeMark[]>();
  for (const f of findings) {
    if (["resolved_by_state", "no_longer_applicable", "dismissed"].includes(f.state)) continue;
    f.entity_ids.forEach((id, i) => {
      if (!out.has(id)) out.set(id, []);
      out.get(id)!.push({ detector: f.detector, classification: f.classification, primary: i === 0, findingId: f.id });
    });
  }
  return out;
}

export function ariaForEntity(e: Entity, dept: string, derived: boolean, marks: NodeMark[] = []) {
  const fact = keyFact(e);
  const m = marks.map((k) => `${k.classification} finding ${k.detector}`).join(", ");
  return [e.kind, titleOf(e), fact, `${dept} group${derived ? " (derived)" : ""}`, m].filter(Boolean).join(", ");
}

/** A business-readable sentence for a finding, composed only from the finding's returned inputs and entity titles.
 *  Falls back to the backend's own explanation. No rule is evaluated here. */
export function findingSentence(f: Finding, entities: Entity[]): string {
  const t = (id?: string) => { const e = entities.find((x) => x.id === id); return e ? titleOf(e) : id ?? "a record"; };
  const i = f.inputs as Record<string, unknown>;
  if (f.detector === "CF-01" && i.due_at && i.available_at) {
    const [a, b] = f.entity_ids;
    if (f.constraint === "satisfied") return `${t(a)} is due ${fmtDate(String(i.due_at))}; ${t(b)}, which it requires, is available ${fmtDate(String(i.available_at))}. The constraint is satisfied.`;
    return `${t(a)} is due ${fmtDate(String(i.due_at))}, but ${t(b)}, which it requires, becomes available ${fmtDate(String(i.available_at))}.`;
  }
  if (f.detector === "CF-02" && (i.requested != null || i.capacity != null)) {
    return `Requested ${i.requested ?? "?"} against ${i.reserved ?? "?"} already reserved of ${i.capacity ?? "?"} ${i.unit ?? "units"}: ${t(f.entity_ids[0])} would be over-allocated.`;
  }
  if (f.detector === "CF-05" && i.status) return `${t(f.entity_ids[0])} depends on ${t(f.entity_ids[1])}, which is recorded as ${String(i.status)}.`;
  return f.explanation;
}
