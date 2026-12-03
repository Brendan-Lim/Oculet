
// Records sit in dependency-rank columns (prerequisites left, dependents right); edges keep their stored direction:
// the arrow points from the dependent (subject) to its prerequisite (object). Cards are HTML so text never scales
// below the readability floor; a measured SVG layer draws the connectors. Values are whatever the caller passes from
// the adapter's returned branches; this component computes nothing about business state.
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { dependencyRanks } from "../graph/model";
import { relationshipWords } from "../graph/path";
import { Glyph, KindIcon, type MarkKind } from "./glyphs";

export interface BNode {
  id: string; title: string; kind: string;
  value?: string | null;          // current value line, e.g. "due 14 Dec"
  was?: string | null;            // previous value, struck through
  changed?: boolean;              // this branch changes the record
  struck?: boolean;               // withdrawn in this branch
  marks?: { kind: MarkKind; text: string }[];
}
export interface BEdge { id: string; from: string; to: string; kind: string; conflict?: boolean }

const MARK_CLS: Record<string, string> = { confirmed: "conf", potential: "pot", clear: "ok", verified: "ok", unknown: "unk", blocked: "unk", hypo: "hypo", sim: "sim", stale: "pot", partial: "pot", ink: "ink" };

export function BranchGraph({ nodes, edges, label, tone = "branch", footer }: {
  nodes: BNode[]; edges: BEdge[]; label: string; tone?: "source" | "branch"; footer?: ReactNode;
}) {
  const ids = nodes.map((n) => n.id);
  const ranks = useMemo(() => dependencyRanks(ids, edges.map((e) => ({ id: e.id, subject_id: e.from, object_id: e.to, kind: e.kind, quality: "direct", verification: "", evidence_ids: [] }))).rank, [ids.join("|"), edges]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols = useMemo(() => {
    const m = new Map<number, BNode[]>();
    for (const n of nodes) { const r = ranks.get(n.id) ?? 0; if (!m.has(r)) m.set(r, []); m.get(r)!.push(n); }
    return [...m.entries()].sort(([a], [b]) => a - b).map(([, v]) => v);
  }, [nodes, ranks]);
  const wrap = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ id: string; d: string; conflict?: boolean; lx: number; ly: number; text: string }[]>([]);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const draw = () => {
      const r = el.getBoundingClientRect();
      const at = (id: string) => el.querySelector<HTMLElement>(`[data-bn="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      const out: typeof paths = [];
      for (const e of edges) {
        const a = at(e.from), b = at(e.to); if (!a || !b) continue;
        // subject (dependent) → object (prerequisite); prerequisites sit to the left, so the arrow usually runs leftward
        const leftward = b.left + b.width / 2 <= a.left + a.width / 2;
        const x1 = (leftward ? a.left : a.right) - r.left, y1 = a.top + a.height / 2 - r.top;
        const x2 = (leftward ? b.right : b.left) - r.left + (leftward ? 6 : -6), y2 = b.top + b.height / 2 - r.top;
        const mx = (x1 + x2) / 2;
        // Label on the curve only where it fits between the cards; otherwise the legend below names the relationship.
        const words = relationshipWords(e.kind);
        const fits = Math.abs(x2 - x1) >= words.length * 7 + 14;
        out.push({ id: e.id, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, conflict: e.conflict, lx: mx, ly: (y1 + y2) / 2 - 8, text: fits ? words : "" });
      }
      setBox({ w: r.width, h: r.height }); setPaths(out);
    };
    draw();
    const ro = new ResizeObserver(draw); ro.observe(el);
    return () => ro.disconnect();
  }, [nodes, edges, cols]);
  return (
    <div className={`bg bg--${tone}`} role="group" aria-label={label}>
      <div className="bg-cols" ref={wrap}>
        <svg className="bg-lines" width={box.w} height={box.h} aria-hidden="true">
          <defs><marker id={`bga-${tone}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="currentColor" /></marker></defs>
          {paths.map((p) => <g key={p.id} className={p.conflict ? "is-conf" : ""}><path d={p.d} markerEnd={`url(#bga-${tone})`} />{p.text && <text x={p.lx} y={p.ly} textAnchor="middle">{p.text}</text>}</g>)}
        </svg>
        {cols.map((col, i) => (
          <div key={i} className="bg-col">
            {col.map((n) => (
              <div key={n.id} data-bn={n.id} className={`bn${n.changed ? " is-changed" : ""}${n.struck ? " is-struck" : ""}${n.marks?.some((m) => m.kind === "confirmed") ? " is-conf" : ""}${n.marks?.some((m) => m.kind === "potential") ? " is-pot" : ""}`}>
                {n.marks?.length ? <span className="bn-marks">{n.marks.map((m, k) => <span key={k} className={`bn-m bn-m--${MARK_CLS[m.kind] ?? "ink"}`}><Glyph name={m.kind === "ink" ? "arrow" : m.kind} size={9} />{m.text}</span>)}</span> : null}
                <span className="bn-ic"><KindIcon kind={n.kind} size={14} /></span>
                <span className="bn-b">
                  <b>{n.title}</b>
                  {(n.value || n.was) && <small>{n.was && <><span className="sr-only">was </span><s>{n.was}</s><span className="sr-only">, now</span></>}{n.was && " "}{n.value}</small>}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {
}
      {edges.length > 0 && <ul className="sr-only" aria-label="Relationships in this graph">
        {edges.map((e) => <li key={e.id}>{nodes.find((n) => n.id === e.from)?.title ?? e.from} {relationshipWords(e.kind)} {nodes.find((n) => n.id === e.to)?.title ?? e.to}{e.conflict ? ", path behind an open conflict" : ""}</li>)}
      </ul>}
      <div className="bg-legend">
        {[...new Set(edges.map((e) => e.kind))].map((k) => <span key={k}><svg width="22" height="8" aria-hidden="true"><path d="M0 4H16" stroke="currentColor" strokeWidth="1.8" /><path d="M15 0L22 4L15 8z" fill="currentColor" /></svg> {relationshipWords(k)}</span>)}
        {edges.some((e) => e.conflict) && <span className="is-conf"><svg width="22" height="8" aria-hidden="true"><path d="M0 4H22" stroke="currentColor" strokeWidth="2.4" strokeDasharray="5 3" /></svg> path behind an open conflict</span>}
      </div>
      {footer && <div className="bg-foot">{footer}</div>}
    </div>
  );
}
