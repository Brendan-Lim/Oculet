import type { DependencyPath, Relationship } from "../adapter/contract";
import { pathHops, relationshipWords } from "../graph/path";
// Editorial data visuals adapted from Diagram Design (cathrynlavery/diagram-design @795eec47, MIT): unit grid,
// horizontal bar / dumbbell, timeline and steps grammars, re-skinned to Signal on Paper tokens. One focal mark per
// visual, direct labels instead of legends, honest scales. Every visual renders values it is given; none invents data.
import type { ReactNode } from "react";
import { Glyph } from "./glyphs";

/** 10×10 waffle: exactly 100 equal cells, filled in reading order. `filled` must be an integer 0–100. */
export function UnitGrid({ filled, label, cell = 14, gap = 3, tone = "ink" }: { filled: number; label: string; cell?: number; gap?: number; tone?: "ink" | "ultra" | "conflict" }) {
  const n = Math.max(0, Math.min(100, Math.round(filled)));
  const size = 10 * cell + 9 * gap;
  return (
    <svg className={`viz-grid viz-grid--${tone}`} viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={label} data-unit-filled={n}>
      {Array.from({ length: 100 }, (_, i) => (
        <rect key={i} x={(i % 10) * (cell + gap)} y={Math.floor(i / 10) * (cell + gap)} width={cell} height={cell} rx={2}
          className={i < n ? "u-on" : "u-off"} data-unit-cell={i < n ? "filled" : "empty"} />
      ))}
    </svg>
  );
}

/** Horizontal bars on one shared 0–max scale with direct labels. */
export function Bars({ rows, max = 100, unit = "%", label }: { rows: { label: string; value: number; focal?: boolean; note?: string }[]; max?: number; unit?: string; label: string }) {
  return (
    <div className="viz-bars" role="img" aria-label={label + ": " + rows.map((r) => `${r.label} ${r.value}${unit}`).join(", ")}>
      {rows.map((r) => (
        <div key={r.label} className={`vb-row${r.focal ? " is-focal" : ""}`}>
          <span className="vb-l">{r.label}{r.note && <small>{r.note}</small>}</span>
          <span className="vb-track"><span className="vb-fill" style={{ width: `${(Math.max(0, r.value) / max) * 100}%` }} /></span>
          <span className="vb-v">{r.value}{unit}</span>
        </div>
      ))}
      <div className="vb-row vb-axis" aria-hidden="true"><span /><span className="vb-ticks"><span>0</span><span>{max / 2}{unit}</span><span>{max}{unit}</span></span><span /></div>
    </div>
  );
}

/** Two dates on an honest day scale: the dependent's deadline against the prerequisite's availability. */
export function DateCompare({ a, b, aLabel, bLabel, conflict }: { a: string; b: string; aLabel: string; bLabel: string; conflict: boolean | null }) {
  const da = new Date(a).getTime(), db = new Date(b).getTime();
  const lo = Math.min(da, db) - 2 * 864e5, hi = Math.max(da, db) + 2 * 864e5;
  const x = (t: number) => 6 + ((t - lo) / (hi - lo)) * 88;
  const f = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const days = Math.round((db - da) / 864e5);
  return (
    <div className="viz-dates-w">
    <div className={`viz-dates${conflict ? " is-conflict" : ""}`} role="img" aria-label={`${aLabel} ${f(da)}; ${bLabel} ${f(db)}; ${Math.abs(days)} days ${days > 0 ? "later" : "earlier"}`}>
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
        <line x1="2" y1="15" x2="98" y2="15" className="vd-axis" />
        {conflict && <rect x={Math.min(x(da), x(db))} y="11" width={Math.abs(x(db) - x(da))} height="8" className="vd-gap" />}
      </svg>
      <span className="vd-pin vd-a" style={{ left: `${x(da)}%` }}><b>{f(da)}</b>{aLabel}</span>
      <span className="vd-pin vd-b" style={{ left: `${x(db)}%` }}><b>{f(db)}</b>{bLabel}</span>
    </div>
    {conflict === null ? <p className="vd-unk">Not confirmed</p> : conflict ? <p className="vd-gap-l">{Math.abs(days)} day{Math.abs(days) === 1 ? "" : "s"} short</p> : <p className="vd-ok">On time</p>}
    </div>
  );
}

/** Capacity: held, requested and remaining on one bar against the approved total. */
export function CapacityBar({ capacity, held, requested, unit }: { capacity: number; held: number; requested?: number; unit: string }) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / Math.max(1, capacity)) * 100))}%`;
  const over = requested != null && held + requested > capacity;
  return (
    <div className={`viz-cap${over ? " is-over" : ""}`} role="img" aria-label={`${held} of ${capacity} ${unit} held${requested != null ? `; ${requested} more requested${over ? ", exceeding the limit" : ""}` : ""}`}>
      <div className="vc-track">
        <span className="vc-held" style={{ width: pct(held) }} />
        {requested != null && <span className="vc-req" style={{ left: pct(held), width: over ? `calc(100% - ${pct(held)})` : pct(requested) }} />}
      </div>
      <div className="vc-l"><span><b>{held}</b> held</span>{requested != null && <span><b>{requested}</b> requested</span>}<span><b>{capacity}</b> {unit} approved</span></div>
    </div>
  );
}

/** Ordered steps with an honest state per step (done, current, failed, unknown, pending). */
export type StepState = "done" | "current" | "failed" | "blocked" | "unknown" | "pending";
export function StepRail({ steps, label }: { steps: { title: string; state: StepState; detail?: ReactNode }[]; label: string }) {
  const glyph: Record<StepState, string> = { done: "verified", current: "arrow", failed: "confirmed", blocked: "blocked", unknown: "unknown", pending: "clear" };
  const word: Record<StepState, string> = { done: "Done", current: "In progress", failed: "Failed", blocked: "Blocked", unknown: "Unknown", pending: "Not reached" };
  return (
    <ol className="viz-steps" aria-label={label}>
      {steps.map((s, i) => (
        <li key={s.title} className={`vs vs--${s.state}`}>
          <span className="vs-dot"><Glyph name={glyph[s.state]} size={12} /></span>
          <span className="vs-b"><b>{i + 1}. {s.title}</b> <span className="vs-w">{word[s.state]}</span>{s.detail && <span className="vs-d">{s.detail}</span>}</span>
        </li>
      ))}
    </ol>
  );
}

/** Traversal sequence with explicit stored relationship sentences for each hop. */
export function PathChain({ path, relationships, name, conflictEnd }: {
  path: DependencyPath; relationships: ReadonlyMap<string, Relationship>;
  name: (id: string) => string; conflictEnd?: boolean;
}) {
  return (
    <span className={`viz-chain${conflictEnd ? " is-conflict" : ""}`} role="group" aria-label="Traversal order">
      <span className="vch-n">{name(path.entity_ids[0] ?? "")}</span>
      {pathHops(path, relationships).map(({ from, to, relation, direction }, index, hops) => (
        <span key={index} className="vch">
          <span className="vch-h" data-direction={direction}>
            <Glyph name="arrow" size={10} />
            <small>{relation
              ? `${name(relation.subject_id)} ${relationshipWords(relation.kind)} ${name(relation.object_id)}`
              : `Relationship details unavailable between ${name(from)} and ${name(to)}`}</small>
          </span>
          <span className={`vch-n${index === hops.length - 1 ? " is-end" : ""}`}>{name(to)}</span>
        </span>
      ))}
    </span>
  );
}
