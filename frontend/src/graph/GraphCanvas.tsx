
// Draws and handles input only: the projection, findings and paths come from an adapter; layout is the only geometry
// computed here. Interaction model (approved previews, GRAPH_INTERACTION_SPEC):
//   one tab stop (roving tabindex) · arrows move by geometry · Enter/Space select + announce · Escape clears ·
//   + − 0 zoom · selection moves the camera, never the layout · camera never frames below the 12 px floor (crit. 36)
// Readability floor (crit. 12): overview collapses departments into summary cards below the floor; story views keep
// every record in place and switch to titles-only semantic zoom, counter-scaled to ≥ 12.5 px rendered.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ReactFlow, ReactFlowProvider, useReactFlow, useStore, Handle, Position, BaseEdge, getBezierPath,
  type Node, type Edge, type NodeProps, type EdgeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import type { Entity, GraphProjection, Relationship } from "../adapter/contract";
import { DEPT_LABEL, drawnEdges, titleOf, type Dept } from "./model";
import { CARD, boundsOf, type Box, type Layout, type NodeBox } from "./layout";
import { routeEdges, svgRoute, type EdgeRoute } from "./routing";
import { relationshipWords } from "./path";
import { ariaForEntity, keyFact, type NodeMark } from "./present";
import { Glyph, KindIcon, Mark } from "../lib/glyphs";
import { prefersReducedMotion } from "../brand/oc";
import { ProviderTile } from "../providers/ProviderIcon";
import { providerById } from "../providers/registry";

export const FLOOR_PX = 12;
const TITLE_PX = 14;
export const FLOOR_ZOOM = FLOOR_PX / TITLE_PX;      // ≈ 0.857
const LOD_MIN_ZOOM = 0.5;                           // below this the list view is the readable presentation

export interface GraphHighlight {
  focus?: Set<string>;                 // records kept bright; others recede
  reached?: Set<string>;               // reached by an impact path
  hit?: Set<string>;                   // record carrying a confirmed finding on the path
  changed?: Map<string, { was?: string | null; now?: string | null }>;
  hotEdges?: Set<string>;
  conflictEdges?: Set<string>;
  impact?: { edgeIds: Set<string>; play: number; runs?: number };
  hidden?: Set<string>;                // records not yet reported (guided stages): not focusable, not announced
}

export interface GraphCanvasProps {
  projection: Pick<GraphProjection, "entities" | "relationships">;
  layout: Layout;
  marks: Map<string, NodeMark[]>;
  view: "overview" | "story";
  showAll?: boolean;
  onShowAll?: (v: boolean) => void;
  selected: string | null;
  onSelect: (id: string | null, how: "pointer" | "keyboard") => void;
  highlight?: GraphHighlight;
  filteredDepts?: Set<Dept>;
  matches?: Set<string>;
  label: string;
  initialFocus?: string | null;
  frame?: string[] | null;             // ids to frame (story views); default: fit all
  frameKey?: string | number;
  className?: string;
  readout?: boolean;
}

/* ───────── nodes ───────── */
const sides = ["Top", "Right", "Bottom", "Left"] as const;
const handles = () => sides.flatMap((s) => [
  <Handle key={"s" + s} id={"s" + s} type="source" position={Position[s]} isConnectable={false} />,
  <Handle key={"t" + s} id={"t" + s} type="target" position={Position[s]} isConnectable={false} />,
]);

type RecordData = { entity: Entity; box: NodeBox; marks: NodeMark[]; cls: string; changed?: { was?: string | null; now?: string | null } };
const RecordNode = memo(function RecordNode({ data }: NodeProps<Node<RecordData>>) {
  const { entity: e, box, marks, cls, changed } = data;
  const primary = marks.find((m) => m.primary);
  const other = marks.find((m) => !m.primary);
  const agent = e.kind === "Agent";
  return (
    <div className={cls} style={{ width: box.w, height: box.h }}>
      {handles()}
      {!agent && <span className="gn-ic"><KindIcon kind={e.kind} size={16} /></span>}
      {/* provider identity tile when the agent's recorded runtime is a known product; otherwise the department initial */}
      {agent && (() => { const rt = String((e.current as { runtime_id?: string } | null)?.runtime_id ?? e.current?.fields?.runtime ?? ""); return providerById(rt)
        ? <ProviderTile id={rt} size="sm" />
        : <span className={`rd rd--sm dep-${box.dept}`} aria-hidden="true">{titleOf(e).slice(0, 1).toUpperCase()}</span>; })()}
      <span className="gn-b">
        {!agent && <span className="gn-k">{e.kind}</span>}
        <span className="gn-t">{titleOf(e)}</span>
        {changed ? <span className="gn-m">{changed.was && <span className="was">{changed.was}</span>}{changed.now}</span>
          : <span className="gn-m">{agent ? "Agent record" : keyFact(e) || " "}</span>}
      </span>
      {primary && <span className="gn-mark"><Mark kind={primary.classification === "confirmed" ? "confirmed" : primary.classification === "potential" ? "potential" : "unknown"}>{primary.detector}</Mark></span>}
      {!primary && other && <span className="gn-mark gn-mark--inv"><Glyph name={other.classification === "confirmed" ? "confirmed" : "potential"} size={9} />{other.detector}</span>}
    </div>
  );
});

type GroupData = { dept: Dept; label: string; count: number; tracks: boolean; summarised: boolean };
const GroupNode = memo(function GroupNode({ data }: NodeProps<Node<GroupData>>) {
  return data.tracks
    ? <div className={`trk-band dep-${data.dept}${data.summarised ? " is-summarised" : ""}`}><span className="trk-n">{data.label}</span></div>
    : <div className={`isl-h${data.summarised ? " is-hidden" : ""}`}>{data.label} <small>{data.count}</small></div>;
});

type SummaryData = { dept: Dept; count: number; agents: string[]; marks: NodeMark[]; involved: number; titles: [string, string][]; row: boolean; w: number; h: number };
const SummaryNode = memo(function SummaryNode({ data }: NodeProps<Node<SummaryData>>) {
  const finds = data.marks.filter((m) => m.primary);
  return (
    <div className={`gs dep-${data.dept}${data.row ? " gs--row" : ""}`} style={{ width: data.w, height: data.h }}>
      {handles()}
      <span className="gs-h"><span className="gs-n">{DEPT_LABEL[data.dept]}</span><span className="gs-c">{data.count} record{data.count === 1 ? "" : "s"}{data.agents.length ? ` · ${data.agents.length} agent${data.agents.length === 1 ? "" : "s"}` : ""}</span></span>
      <span className="gs-r">
        {finds.length > 0 && <span className="gs-f">{finds.map((m) => <Mark key={m.findingId} kind={m.classification === "confirmed" ? "confirmed" : m.classification === "potential" ? "potential" : "unknown"}>{m.detector}</Mark>)}</span>}
        {data.involved > 0 && <span className="gs-inv"><Glyph name="confirmed" size={9} /> {data.involved} involved</span>}
      </span>
      <ul className="gs-l">{data.titles.map(([k, t], i) => <li key={i}><span>{k}</span>{t}</li>)}</ul>
      <span className="gs-open" aria-hidden="true">Open {DEPT_LABEL[data.dept]}</span>
    </div>
  );
});

/* ───────── edges ───────── */
/** Approximate bounds of each department heading, so edges are routed around the label text. Mirrors the heading
 *  CSS: 12px mono with .08em tracking, top-right in islands (right 22px, top 20px) and top-left in tracks (left 20px,
 *  top 18px). Widths include headroom for level-of-detail scaling. */
function headingBoxes(layout: Layout): Box[] {
  const tracks = layout.strategy === "tracks";
  return layout.groups.map((g) => {
    const text = DEPT_LABEL[g.dept].length * 8.2 + (tracks ? 0 : 8 + String(g.count).length * 7.5);
    const w = text * 1.25 + 12;
    return { x: tracks ? g.x + 14 : g.x + g.w - 22 - w + 6, y: g.y + (tracks ? 12 : 14), w, h: 26 };
  });
}

type RelData = { route?: EdgeRoute; rel?: Relationship; cls: string; label: string; showLabel: boolean; count?: number; play?: number; runs?: number; reduced: boolean };
function RelEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data }: EdgeProps<Edge<RelData>>) {
  const d = data!;
  if (![sourceX, sourceY, targetX, targetY].every(Number.isFinite)) return null;
  const [path, lx, ly, anchor] = d.route ? svgRoute(d.route)
    : (() => { const [p, x, y] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }); return [p, x, y - 11, "middle"] as const; })();
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className={d.cls} />
      {d.showLabel && <text className="ge-lbl is-on" x={lx} y={ly} textAnchor={anchor} dominantBaseline="middle">{d.label}</text>}
      {d.play ? (!d.reduced && (
        <circle key={"t" + d.play} r={6} className={"ge-trav" + (d.cls.includes("is-conflict") ? " is-conflict" : "")}>
          {/* impact travels against the stored direction: from the changed prerequisite back to the dependent */}
          <animateMotion dur="1.4s" repeatCount={String(d.runs ?? 2)} fill="freeze" path={path} keyPoints="1;0" keyTimes="0;1" calcMode="spline" keySplines=".65 0 .35 1" />
          <animate attributeName="opacity" from="1" to="0" begin={`${1.4 * (d.runs ?? 2)}s`} dur=".4s" fill="freeze" />
        </circle>)) : null}
    </>
  );
}

/** Fixed-size arrowheads (user-space units), so a thicker highlighted line never gets an oversized head.
 *  The tip sits exactly on the path end, which is the card's outer edge. */
const ARROWS: [string, string][] = [["conflict", "var(--conflict)"], ["ink", "var(--ink)"], ["edge", "var(--edge)"], ["strong", "var(--edge-strong)"]];
function ArrowDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
      <defs>
        {ARROWS.map(([k, c]) => (
          <marker key={k} id={"oc-arrow-" + k} viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="14" orient="auto-start-reverse">
            <path d="M0.6 1.2 L10 5 L0.6 8.8 L2.6 5 Z" style={{ fill: c }} />
          </marker>))}
      </defs>
    </svg>
  );
}

const nodeTypes = { record: RecordNode, group: GroupNode, summary: SummaryNode };
const edgeTypes = { rel: RelEdge };

const side = (a: NodeBox, b: NodeBox): [string, string] => {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
  return Math.abs(dx) > Math.abs(dy) * 0.9 ? (dx > 0 ? ["Right", "Left"] : ["Left", "Right"]) : (dy > 0 ? ["Bottom", "Top"] : ["Top", "Bottom"]);
};

/* ───────── canvas ───────── */
const NO_HIGHLIGHT: GraphHighlight = {};
function Canvas(props: GraphCanvasProps) {
  const { projection, layout, marks, view, showAll, selected, onSelect, filteredDepts, matches } = props;
  const highlight = props.highlight ?? NO_HIGHLIGHT;   // stable default: new node objects make React Flow re-measure and hide nodes
  const rf = useReactFlow();
  const wrap = useRef<HTMLDivElement>(null);
  const zoom = useStore((s) => Number.isFinite(s.transform[2]) && s.transform[2] > 0 ? s.transform[2] : 1);
  const reduced = prefersReducedMotion();
  const byId = useMemo(() => new Map(projection.entities.map((e) => [e.id, e])), [projection]);
  const edges0 = useMemo(() => drawnEdges(projection.relationships).filter((r) => layout.nodes.has(r.subject_id) && layout.nodes.has(r.object_id)), [projection, layout]);
  const neighbours = useCallback((id: string) => {
    const out = new Set([id]);
    for (const r of edges0) { if (r.subject_id === id) out.add(r.object_id); if (r.object_id === id) out.add(r.subject_id); }
    return out;
  }, [edges0]);

  const belowFloor = zoom * TITLE_PX < FLOOR_PX - 0.01;
  const keepTrackRecords = layout.strategy === "tracks" && layout.nodes.size <= 8;
  const summaries = view === "overview" && !showAll && belowFloor && !keepTrackRecords;
  const routes = useMemo(() => summaries ? null
    : routeEdges(layout.nodes, edges0, { obstacles: headingBoxes(layout), outlines: layout.groups }), [layout, edges0, summaries]);
  const lod = !summaries && belowFloor && (zoom >= LOD_MIN_ZOOM || keepTrackRecords);
  const ikLod = Math.max(1, 12.6 / (12.5 * zoom));
  const ikSum = Math.max(1, 12.6 / (13 * zoom));
  const tracks = layout.strategy === "tracks";

  const [active, setActive] = useState<string | null>(props.initialFocus ?? null);
  const live = useRef<HTMLDivElement>(null);
  const announce = (s: string) => { if (live.current) live.current.textContent = s; };

  const focusSet = useMemo(() => (selected ? neighbours(selected) : highlight.focus ?? null), [selected, neighbours, highlight.focus]);

  const nodes: Node[] = useMemo(() => {
    const out: Node[] = [];
    for (const g of layout.groups) {
      out.push({ id: "grp:" + g.dept, type: "group", position: { x: g.x, y: g.y }, draggable: false, selectable: false, focusable: false,
        data: { dept: g.dept, label: DEPT_LABEL[g.dept], count: g.count, tracks, summarised: summaries } satisfies GroupData,
        style: { width: g.w, height: g.h, zIndex: -1 } as CSSProperties,
        className: (tracks ? `trk-g dep-${g.dept}` : `isl dep-${g.dept} isl--${g.dept}`) + (filteredDepts?.has(g.dept) ? " is-filtered" : "") + (summaries ? " is-summarised" : ""),
        ariaRole: "group", ariaLabel: `${DEPT_LABEL[g.dept]} group, ${g.count} records` });
      if (summaries) {
        const ids = [...layout.nodes.values()].filter((n) => n.dept === g.dept);
        const ms = ids.flatMap((n) => marks.get(n.id) ?? []);
        const titles = ids.filter((n) => !n.agent).map((n) => byId.get(n.id)!).sort((a, b) => (marks.has(b.id) ? 1 : 0) - (marks.has(a.id) ? 1 : 0)).slice(0, 6).map((e) => [e.kind, titleOf(e)] as [string, string]);
        out.push({ id: "sum:" + g.dept, type: "summary", position: { x: g.x, y: g.y }, draggable: false, selectable: false,
          data: { dept: g.dept, count: ids.filter((n) => !n.agent).length, agents: ids.filter((n) => n.agent).map((n) => n.id), marks: ms,
            involved: ids.filter((n) => (marks.get(n.id) ?? []).some((m) => !m.primary)).length, titles, row: tracks, w: g.w, h: g.h } satisfies SummaryData,
          ariaRole: "button", ariaLabel: `${DEPT_LABEL[g.dept]} department summary, ${ids.length} records${ms.filter((m) => m.primary).length ? ", findings " + ms.filter((m) => m.primary).map((m) => `${m.classification} ${m.detector}`).join(", ") : ""}. Press Enter to open.`,
          style: { "--ik": ikSum } as CSSProperties, className: filteredDepts?.has(g.dept) ? "is-filtered" : "" });
      }
    }
    for (const box of layout.nodes.values()) {
      const e = byId.get(box.id); if (!e) continue;
      const ms = marks.get(box.id) ?? [];
      const prim = ms.find((m) => m.primary);
      const mem = layout.membership.get(box.id)!;
      const state = prim ? ` s-${prim.classification === "confirmed" ? "confirmed" : prim.classification === "potential" ? "potential" : "unknown"} s-primary` : "";
      const recede = focusSet && !focusSet.has(box.id) ? " is-recede" : "";
      const cls = `gn ${box.agent ? "gn--agent" : "gn--focal"} dep-${box.dept}${state}${recede}`
        + (selected === box.id ? " is-selected" : "") + (highlight.changed?.has(box.id) ? " is-changed" : "")
        + (highlight.reached?.has(box.id) ? " is-reached" : "") + (highlight.hit?.has(box.id) ? " is-hit" : "")
        + (matches?.has(box.id) ? " is-match" : "") + (filteredDepts?.has(box.dept) ? " is-filtered" : "")
        + (String(e.current?.fields?.status ?? "") === "withdrawn" ? " s-withdrawn" : "");
      const g = layout.groups.find((x) => x.dept === box.dept)!;
      const hidden = summaries || highlight.hidden?.has(box.id);
      out.push({ id: box.id, type: "record", parentId: "grp:" + box.dept, position: { x: box.x - g.x, y: box.y - g.y }, draggable: false,
        hidden: !!hidden, data: { entity: e, box, marks: ms, cls, changed: highlight.changed?.get(box.id) } satisfies RecordData,
        ariaRole: "button", ariaLabel: ariaForEntity(e, DEPT_LABEL[box.dept], mem.basis !== "business_function" || e.kind !== "BusinessFunction", ms),
        style: { width: box.w, height: box.h }, className: "rf-rec" });
    }
    return out;
  }, [layout, byId, marks, summaries, tracks, filteredDepts, focusSet, selected, highlight, matches, ikSum]);

  const edges: Edge[] = useMemo(() => {
    if (summaries) {
      // aggregated cross-department connections between summary cards (keeps meaningful links visible when collapsed)
      const pairs = new Map<string, { a: Dept; b: Dept; n: number; conflict: boolean }>();
      for (const r of edges0) {
        const a = layout.nodes.get(r.subject_id)!.dept, b = layout.nodes.get(r.object_id)!.dept;
        if (a === b) continue;
        const k = [a, b].sort().join("|");
        const p = pairs.get(k) ?? { a, b, n: 0, conflict: false };
        p.n++; if (highlight.conflictEdges?.has(r.id) || ((marks.get(r.subject_id) ?? []).some((m) => m.classification === "confirmed") && (marks.get(r.object_id) ?? []).some((m) => m.classification === "confirmed"))) p.conflict = true;
        pairs.set(k, p);
      }
      return [...pairs.entries()].map(([k, p]) => {
        const A = layout.groups.find((g) => g.dept === p.a)!, B = layout.groups.find((g) => g.dept === p.b)!;
        const [s, t] = side({ ...A, id: "", dept: p.a, agent: false, slot: [0, 0] }, { ...B, id: "", dept: p.b, agent: false, slot: [0, 0] });
        return { id: "agg:" + k, source: "sum:" + p.a, target: "sum:" + p.b, sourceHandle: "s" + s, targetHandle: "t" + t, type: "rel", focusable: false,
          data: { cls: "ga" + (p.conflict ? " ga--conf" : ""), label: `${p.n} link${p.n === 1 ? "" : "s"}`, showLabel: true, reduced } satisfies RelData };
      });
    }
    return edges0.map((r) => {
      const A = layout.nodes.get(r.subject_id)!, B = layout.nodes.get(r.object_id)!;
      const route = routes?.get(r.id);
      const [s, t] = route ? [route.source, route.target] : side(A, B);
      const hot = highlight.hotEdges?.has(r.id) || (!!selected && (r.subject_id === selected || r.object_id === selected));
      const conflict = !!highlight.conflictEdges?.has(r.id);
      const dim = (focusSet && !(focusSet.has(r.subject_id) && focusSet.has(r.object_id))) || filteredDepts?.has(A.dept) || filteredDepts?.has(B.dept);
      const hidden = highlight.hidden && (highlight.hidden.has(r.subject_id) || highlight.hidden.has(r.object_id));
      const quality = r.quality === "inferred" ? " ge--inferred" : r.verification === "agent_claim" ? " ge--claim" : "";
      const play = highlight.impact?.edgeIds.has(r.id) ? highlight.impact.play : 0;
      return { id: r.id, source: r.subject_id, target: r.object_id, sourceHandle: "s" + s, targetHandle: "t" + t, type: "rel", focusable: false, hidden: !!hidden,
        markerEnd: conflict ? "oc-arrow-conflict" : hot ? "oc-arrow-ink" : dim ? "oc-arrow-edge" : "oc-arrow-strong",
        data: { route, rel: r, cls: "ge" + quality + (hot ? " is-hot" : "") + (conflict ? " is-conflict" : "") + (dim ? " is-dim" : ""),
          label: relationshipWords(r.kind), showLabel: !!(hot || conflict), play, runs: highlight.impact?.runs ?? 2, reduced } satisfies RelData };
    });
  }, [summaries, edges0, layout, highlight, marks, selected, focusSet, filteredDepts, reduced, routes]);

  /* ── camera ── */
  const size = useRef({ w: 0, h: 0 });
  // explicit camera math with insets, so overlays (HUD, readout, legend) never cover framed records
  const INSET = { top: 64, right: 28, bottom: 72, left: 28 };
  const camera = useCallback((ids: string[] | null, duration = reduced ? 0 : 520) => {
    
    // the inspector in the same render frames the usable canvas rather than the previous width.
    const live = wrap.current?.getBoundingClientRect();
    if (live && live.width > 0 && live.height > 0) size.current = { w: live.width, h: live.height };
    const { w, h } = size.current;
    if (!wrap.current?.isConnected || ![w, h].every(Number.isFinite) || !w || !h) return;
    const boxes = (ids ?? [...layout.nodes.keys()]).map((i) => layout.nodes.get(i)).filter(Boolean) as NodeBox[];
    const b0 = ids ? boundsOf(boxes) : layout.groups.length ? boundsOf(layout.groups) : layout.bounds;
    // focused records keep their island heading and edge labels in frame
    const b = ids ? { x: b0.x - 20, y: b0.y - 52, w: b0.w + 40, h: b0.h + 72 } : b0;
    const aw = Math.max(1, w - INSET.left - INSET.right), ah = Math.max(1, h - INSET.top - INSET.bottom);
    let z = Math.min(1.1, aw / Math.max(1, b.w), ah / Math.max(1, b.h));
    let cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (ids && boxes.length && z < FLOOR_ZOOM) {
      // A previously selected record can be absent after a projection update.
      const c = boxes[0]; z = FLOOR_ZOOM; cx = c.x + c.w / 2; cy = c.y + c.h / 2;
    }
    z = Math.max(0.15, z);
    
    // of floating mid-way down below empty headroom; full-graph fits stay centred.
    const spare = ah - b.h * z;
    const top = ids && spare > 0 ? INSET.top + Math.min(spare / 2, Math.max(24, spare * 0.28)) : INSET.top + spare / 2;
    const x = INSET.left + aw / 2 - cx * z, y = (ids ? top + b.h * z / 2 : INSET.top + ah / 2) - cy * z;
    if ([x, y, z].every(Number.isFinite)) void rf.setViewport({ x, y, zoom: z }, { duration });
  }, [layout, rf, reduced]);

  const lastFrame = useRef<string[] | null>(null);
  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect(); const changed = Math.abs(r.width - size.current.w) > 2 || Math.abs(r.height - size.current.h) > 2;
      size.current = { w: r.width, h: r.height };
      // keep the founder's place when the inspector opens or closes; wait two frames so React Flow has measured too
      if (changed) requestAnimationFrame(() => requestAnimationFrame(() => camera(lastFrame.current, reduced ? 0 : 220)));
    });
    ro.observe(el); return () => ro.disconnect();
  }, [camera]);

  useEffect(() => {
    lastFrame.current = props.frame ?? null;
    requestAnimationFrame(() => requestAnimationFrame(() => camera(props.frame ?? null, 0)));
  }, [props.frameKey, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selected) return;
    const nb = [selected, ...[...neighbours(selected)].filter((x) => x !== selected)];
    lastFrame.current = nb;
    // the inspector may open in the same commit: frame after the shell has laid out the narrower canvas
    requestAnimationFrame(() => requestAnimationFrame(() => camera(nb)));
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── roving tab stop ── */
  const focusables = useMemo(() => summaries
    ? layout.groups.map((g) => ({ id: "sum:" + g.dept, box: g }))
    : [...layout.nodes.values()].filter((n) => !highlight.hidden?.has(n.id) && !filteredDepts?.has(n.dept)).map((n) => ({ id: n.id, box: n as { x: number; y: number; w: number; h: number } })), [summaries, layout, highlight.hidden, filteredDepts]);
  const activeId = focusables.find((f) => f.id === active)?.id ?? (summaries ? focusables.find((f) => f.id === "sum:" + (layout.nodes.get(active ?? "")?.dept ?? ""))?.id : undefined) ?? focusables[0]?.id;
  useLayoutEffect(() => {
    wrap.current?.querySelectorAll<HTMLElement>(".react-flow__node").forEach((el) => {
      const id = el.dataset.id!;
      el.setAttribute("tabindex", id === activeId ? "0" : "-1");
      if (el.classList.contains("react-flow__node-group")) el.removeAttribute("tabindex");
    });
  });

  const openSummary = (id: string, how: "pointer" | "keyboard") => {
    const dept = id.slice(4) as Dept;
    const ids = [...layout.nodes.values()].filter((n) => n.dept === dept).map((n) => n.id);
    const first = [...layout.nodes.values()].filter((n) => n.dept === dept && !n.agent).sort((a, b) => a.y - b.y || a.x - b.x)[0] ?? layout.nodes.get(ids[0]);
    lastFrame.current = ids;
    const g = layout.groups.find((x) => x.dept === dept)!;
    const { w, h } = size.current;
    const z = Math.max(FLOOR_ZOOM, Math.min(1.1, (w - 96) / g.w, (h - 96) / g.h));
    if (z === FLOOR_ZOOM && first) rf.setCenter(first.x + first.w / 2, first.y + first.h / 2, { zoom: z, duration: reduced ? 0 : 520 });
    else rf.setCenter(g.x + g.w / 2, g.y + g.h / 2, { zoom: z, duration: reduced ? 0 : 520 });
    announce(`${DEPT_LABEL[dept]} opened. ${ids.length} records.`);
    if (first) { setActive(first.id); if (how === "keyboard") setTimeout(() => wrap.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(first.id)}"]`)?.focus(), reduced ? 30 : 560); }
  };

  const keyboardFocus = useRef<string | null>(null);   // set when a keyboard action selects; focus must stay on that record
  const refocus = useCallback((id: string, tries = 8) => {
    const t = wrap.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    if (!t || keyboardFocus.current !== id) return;
    t.focus();
    if (document.activeElement !== t && tries > 0) setTimeout(() => refocus(id, tries - 1), 40);
  }, []);
  useEffect(() => {
    if (!selected) return;
    const e = byId.get(selected); if (!e) return;
    setActive(selected);
    requestAnimationFrame(() => refocus(selected));   // selection re-renders the node; keep keyboard focus on it
    announce(`${titleOf(e)} selected. ${neighbours(selected).size - 1} connected record${neighbours(selected).size === 2 ? "" : "s"}.`);
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = (ev: React.KeyboardEvent) => {
    const el = (ev.target as HTMLElement).closest?.(".react-flow__node") as HTMLElement | null;
    if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); rf.zoomIn({ duration: reduced ? 0 : 200 }); return; }
    if (ev.key === "-" || ev.key === "_") { ev.preventDefault(); rf.zoomOut({ duration: reduced ? 0 : 200 }); return; }
    if (ev.key === "0") { ev.preventDefault(); lastFrame.current = null; camera(null); return; }
    if (!el) return;
    const id = el.dataset.id!;
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault(); ev.stopPropagation();
      if (id.startsWith("sum:")) openSummary(id, "keyboard"); else { keyboardFocus.current = id; onSelect(id, "keyboard"); }
      return;
    }
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); keyboardFocus.current = id; onSelect(null, "keyboard"); announce("Selection cleared."); requestAnimationFrame(() => refocus(id)); return; }
    const dirs: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
    const dv = dirs[ev.key]; if (!dv) return;
    ev.preventDefault(); ev.stopPropagation();
    const A = focusables.find((f) => f.id === id)?.box; if (!A) return;
    let best: string | null = null, bs = Infinity;
    for (const f of focusables) {
      if (f.id === id) continue;
      const B = f.box, dx = B.x + B.w / 2 - (A.x + A.w / 2), dy = B.y + B.h / 2 - (A.y + A.h / 2);
      const along = dx * dv[0] + dy * dv[1]; if (along <= 4) continue;
      const s = along + 2.5 * Math.abs(dx * dv[1] - dy * dv[0]);
      if (s < bs) { bs = s; best = f.id; }
    }
    if (best) {
      setActive(best);
      const target = best;
      const focusTarget = (tries: number) => {
        const t = wrap.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(target)}"]`);
        t?.focus();
        if (t && document.activeElement !== t && tries > 0) setTimeout(() => focusTarget(tries - 1), 40);   // node may be mid-measure
      };
      requestAnimationFrame(() => {
        focusTarget(5);
        if (!target.startsWith("sum:")) { const n = layout.nodes.get(target)!; const vp = rf.getViewport(); const { w, h } = size.current;
          const sx = n.x * vp.zoom + vp.x, sy = n.y * vp.zoom + vp.y;
          if (sx < 0 || sy < 0 || sx + n.w * vp.zoom > w || sy + n.h * vp.zoom > h) rf.setCenter(n.x + n.w / 2, n.y + n.h / 2, { zoom: Math.max(vp.zoom, FLOOR_ZOOM), duration: reduced ? 0 : 260 }); }
      });
    }
  };

  const titlePx = +(zoom * TITLE_PX).toFixed(1);
  const renderedPx = summaries ? +(13 * ikSum * zoom).toFixed(1) : lod ? +(12.5 * ikLod * zoom).toFixed(1) : titlePx;
  return (
    <div ref={wrap} className={`oc-flow gv${lod ? " is-lod" : ""}${summaries ? " is-summaries" : ""}${highlight.reached?.size ? " is-impact" : ""} ${props.className ?? ""}`}
      style={{ "--ik": lod ? ikLod : 1 } as CSSProperties} onKeyDownCapture={onKey} data-zoom={zoom.toFixed(3)} data-title-px={renderedPx}
      data-mode={summaries ? "summaries" : lod ? "titles-only" : "records"} role="application" aria-roledescription="business graph" aria-label={props.label}>
      <ArrowDefs />
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} minZoom={0.15} maxZoom={2.2}
        nodesConnectable={false} nodesDraggable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
        disableKeyboardA11y zoomOnDoubleClick={false} onlyRenderVisibleElements={layout.nodes.size > 60}
        proOptions={{ hideAttribution: false }}
        onNodeClick={(_, n) => { keyboardFocus.current = null; if (n.type === "record") onSelect(n.id, "pointer"); if (n.type === "summary") openSummary(n.id, "pointer"); }}
        onPaneClick={() => { if (selected) { onSelect(null, "pointer"); announce("Selection cleared."); } }}
        ariaLabelConfig={{ "node.a11yDescription.default": "", "node.a11yDescription.keyboardDisabled": "", "edge.a11yDescription.default": "" } as never}>
      </ReactFlow>
      <div className="g-hud" style={{ left: 16, bottom: 16 }}>
        <button type="button" aria-label="Zoom in" onClick={() => rf.zoomIn({ duration: reduced ? 0 : 200 })}><Glyph name="plus" /></button>
        <button type="button" aria-label="Zoom out" onClick={() => rf.zoomOut({ duration: reduced ? 0 : 200 })}><Glyph name="minus" /></button>
        <button type="button" aria-label="Fit graph to view" onClick={() => { lastFrame.current = null; camera(null); }}><Glyph name="fit" /></button>
      </div>
      {props.readout !== false && (
        <div className="g-readout" aria-live="off">
          <span>{summaries ? "Department summaries" : lod ? "Titles only" : "Record titles"} {renderedPx} px</span>
          {view === "overview" && props.onShowAll && belowFloor && !keepTrackRecords && (
            <button type="button" aria-pressed={!!showAll} onClick={() => props.onShowAll!(!showAll)}>{showAll ? "Show summaries" : "Show all records"}</button>
          )}
        </div>
      )}
      <div ref={live} className="sr-only" role="status" aria-live="polite" />
    </div>
  );
}

export function GraphCanvas(props: GraphCanvasProps) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}

export { CARD };
