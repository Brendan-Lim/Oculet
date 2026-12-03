
// runs this exact module in Node against real /v1/graph projections, and the app uses it in the browser.
// Layout is the only geometry the client computes. Positions are computed once per projection and reused on
// ordinary updates (`previous`), so the graph never rearranges itself while the founder is reading it.
import type { GraphProjection } from "../adapter/contract.ts";
import { DEPT_ORDER, DEPENDENCY_KINDS, deriveMembership, dependencyRanks, type Dept, type Membership } from "./model.ts";

export const CARD = { w: 232, h: 84 };
export const AGENT = { w: 200, h: 52 };
const GAP = { col: 76, row: 20 };   
const PAD = { top: 58, side: 26, bottom: 26 };
const ISLAND_GAP = 44;

export interface Box { x: number; y: number; w: number; h: number }
export interface NodeBox extends Box { id: string; dept: Dept; agent: boolean; slot: [number, number] }
export interface GroupBox extends Box { dept: Dept; count: number }
export interface Layout {
  strategy: "islands" | "tracks";
  nodes: Map<string, NodeBox>;
  groups: GroupBox[];
  bounds: Box;
  membership: Map<string, Membership>;
  backEdges: number;
  ms: number;
}

type Proj = Pick<GraphProjection, "entities" | "relationships">;
const now = () => (globalThis.performance ? performance.now() : Date.now());

function inner(p: Proj, membership: Map<string, Membership>, ranks: Map<string, number>) {
  // group record ids by department, skipping BusinessFunction entities (they name the island instead)
  const groups = new Map<Dept, string[]>();
  for (const e of p.entities) {
    if (e.kind === "BusinessFunction") continue;
    const d = membership.get(e.id)!.dept;
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d)!.push(e.id);
  }
  const kindOf = new Map(p.entities.map((e) => [e.id, e.kind]));
  return { groups, kindOf, ranks };
}

/** Grid slots inside one island: agents in a top row, records by compacted dependency rank (columns) then id. */
function islandGrid(ids: string[], kindOf: Map<string, string>, ranks: Map<string, number>, maxCols: number) {
  const agents = ids.filter((i) => kindOf.get(i) === "Agent").sort();
  const records = ids.filter((i) => kindOf.get(i) !== "Agent");
  const used = [...new Set(records.map((i) => ranks.get(i) ?? 0))].sort((a, b) => a - b);
  const col = new Map(used.map((r, i) => [r, i]));
  const byCol = new Map<number, string[]>();
  for (const id of records.sort()) {
    const c = col.get(ranks.get(id) ?? 0)!;
    if (!byCol.has(c)) byCol.set(c, []);
    byCol.get(c)!.push(id);
  }
  // wrap: if there are more rank columns than maxCols, fold extra columns below (keeps islands roughly square)
  const cols = Math.max(1, Math.min(maxCols, Math.max(used.length, Math.ceil(Math.sqrt(records.length)))));
  const slots = new Map<string, [number, number]>();
  let band = 0, bandRows = 0;
  const colKeys = [...byCol.keys()].sort((a, b) => a - b);
  // if a single rank holds many records, spread them across columns instead of one tall column
  if (colKeys.length < cols) {
    records.forEach((id, i) => slots.set(id, [i % cols, Math.floor(i / cols)]));
  } else {
    colKeys.forEach((c, i) => {
      const x = i % cols;
      if (x === 0 && i > 0) { band += bandRows; bandRows = 0; }
      const list = byCol.get(c)!;
      list.forEach((id, j) => slots.set(id, [x, band + j]));
      bandRows = Math.max(bandRows, list.length);
    });
  }
  return { agents, slots, cols };
}

function islandSize(nAgents: number, slots: Map<string, [number, number]>, cols: number) {
  let maxX = 0, maxY = -1;
  for (const [x, y] of slots.values()) { maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const agentRowW = nAgents ? nAgents * AGENT.w + (nAgents - 1) * GAP.row : 0;
  const recordsW = slots.size ? (Math.max(maxX + 1, Math.min(cols, slots.size))) * CARD.w + Math.max(0, Math.max(maxX + 1, 1) - 1) * GAP.col : 0;
  const agentRowH = nAgents ? AGENT.h + GAP.row : 0;
  const recordsH = maxY >= 0 ? (maxY + 1) * CARD.h + maxY * GAP.row : 0;
  return {
    w: Math.max(260, agentRowW, recordsW) + PAD.side * 2,
    h: PAD.top + agentRowH + recordsH + PAD.bottom,
    agentRowH,
  };
}

/** Islands: one compound group per department, shelf-packed in canonical department order. */
export function layoutIslands(p: Proj, opts: { previous?: Layout; maxCols?: number; targetAspect?: number } = {}): Layout {
  const t0 = now();
  const membership = deriveMembership(p);
  const { rank, backEdges } = dependencyRanks(p.entities.map((e) => e.id), p.relationships);
  const { groups, kindOf } = inner(p, membership, rank);
  const maxCols = opts.maxCols ?? 4;
  const prev = opts.previous;

  const islands = DEPT_ORDER.filter((d) => groups.has(d)).map((dept) => {
    const ids = groups.get(dept)!;
    let { agents, slots, cols } = islandGrid(ids, kindOf, rank, maxCols);
    if (prev && prev.strategy === "islands") {
      // stability: keep every previously placed record in its slot; put new records into the next free slots
      const kept = new Map<string, [number, number]>();
      const taken = new Set<string>();
      for (const id of slots.keys()) {
        const old = prev.nodes.get(id);
        if (old && old.dept === dept && !old.agent) { kept.set(id, old.slot); taken.add(old.slot.join(",")); }
      }
      if (kept.size) {
        const prevCols = Math.max(1, ...[...kept.values()].map(([x]) => x + 1));
        cols = Math.max(prevCols, 1);
        let k = 0;
        for (const id of [...slots.keys()].sort()) {
          if (kept.has(id)) continue;
          while (taken.has(`${k % cols},${Math.floor(k / cols)}`)) k++;
          kept.set(id, [k % cols, Math.floor(k / cols)]); taken.add(`${k % cols},${Math.floor(k / cols)}`);
        }
        slots = kept;
      }
    }
    const size = islandSize(agents.length, slots, cols);
    return { dept, ids, agents, slots, cols, ...size };
  });

  // shelf packing; reuse previous island origins when available so islands do not jump
  const totalArea = islands.reduce((s, i) => s + i.w * i.h, 0);
  const widest = Math.max(0, ...islands.map((i) => i.w));
  const rowLimit = Math.max(widest, Math.sqrt(totalArea * (opts.targetAspect ?? 1.9)));
  const origin = new Map<Dept, { x: number; y: number }>();
  let x = 0, y = 0, rowH = 0;
  for (const isl of islands) {
    const old = prev?.groups.find((g) => g.dept === isl.dept);
    if (old && prev?.strategy === "islands") { origin.set(isl.dept, { x: old.x, y: old.y }); continue; }
    if (x > 0 && x + isl.w > rowLimit) { x = 0; y += rowH + ISLAND_GAP; rowH = 0; }
    origin.set(isl.dept, { x, y }); x += isl.w + ISLAND_GAP; rowH = Math.max(rowH, isl.h);
  }
  // new islands appended below previous content
  if (prev && prev.strategy === "islands") {
    let bottom = prev.bounds.y + prev.bounds.h + ISLAND_GAP;
    for (const isl of islands) if (!prev.groups.find((g) => g.dept === isl.dept)) { origin.set(isl.dept, { x: 0, y: bottom }); bottom += isl.h + ISLAND_GAP; }
  }
  // resolve overlaps caused by islands that grew: push the lower island down (cascade), never sideways
  const placed = islands.map((i) => ({ ...i, ...origin.get(i.dept)! }));
  for (let pass = 0; pass < placed.length; pass++) {
    let moved = false;
    for (const a of placed) for (const b of placed) {
      if (a === b || b.y < a.y || (b.y === a.y && b.x <= a.x)) continue;
      const ox = a.x < b.x + b.w + ISLAND_GAP / 2 && b.x < a.x + a.w + ISLAND_GAP / 2;
      const oy = a.y < b.y + b.h + ISLAND_GAP / 2 && b.y < a.y + a.h + ISLAND_GAP / 2;
      if (ox && oy && b.y >= a.y) { b.y = a.y + a.h + ISLAND_GAP; moved = true; }
    }
    if (!moved) break;
  }

  const nodes = new Map<string, NodeBox>();
  const groupsOut: GroupBox[] = [];
  for (const isl of placed) {
    groupsOut.push({ dept: isl.dept, x: isl.x, y: isl.y, w: isl.w, h: isl.h, count: isl.ids.length });
    isl.agents.forEach((id, i) => nodes.set(id, { id, dept: isl.dept, agent: true, slot: [i, -1],
      x: isl.x + PAD.side + i * (AGENT.w + GAP.row), y: isl.y + PAD.top, w: AGENT.w, h: AGENT.h }));
    for (const [id, [sx, sy]] of isl.slots) nodes.set(id, { id, dept: isl.dept, agent: false, slot: [sx, sy],
      x: isl.x + PAD.side + sx * (CARD.w + GAP.col), y: isl.y + PAD.top + isl.agentRowH + sy * (CARD.h + GAP.row), w: CARD.w, h: CARD.h });
  }
  return { strategy: "islands", nodes, groups: groupsOut, bounds: boundsOf(groupsOut), membership, backEdges, ms: now() - t0 };
}

/** Dependency lanes, with compact placement for records without a known dependency. */
export function layoutTracks(p: Proj, opts: { previous?: Layout } = {}): Layout {
  const t0 = now();
  const membership = deriveMembership(p);
  const { rank, backEdges } = dependencyRanks(p.entities.map((e) => e.id), p.relationships);
  const { groups, kindOf } = inner(p, membership, rank);
  const linked = new Set(p.relationships.filter((r) => DEPENDENCY_KINDS.has(r.kind))
    .flatMap((r) => [r.subject_id, r.object_id]));
  const nodes = new Map<string, NodeBox>();
  const groupsOut: GroupBox[] = [];
  const pad = { x: 20, top: 38, bottom: 16 };
  const stride = { x: CARD.w + 40, y: CARD.h + 18 };
  let y = 0;
  const previous = opts.previous?.strategy === "tracks" ? opts.previous.nodes : undefined;
  for (const dept of DEPT_ORDER.filter((d) => groups.has(d))) {
    const ids = groups.get(dept)!;
    const ordered = ids.slice().sort((a, b) => Number(linked.has(b)) - Number(linked.has(a)) || a.localeCompare(b));
    const columns = Math.max(Math.min(3, Math.ceil(Math.sqrt(ids.length))), ...ids.map((id) => (rank.get(id) ?? 0) + 1));
    const taken = new Set<string>();
    const positions = new Map<string, [number, number]>();
    const place = (id: string, x: number, row: number) => {
      positions.set(id, [x, row]);
      taken.add(`${x},${row}`);
    };
    for (const id of ordered) {
      const old = previous?.get(id);
      if (old?.dept === dept && (!linked.has(id) || old.slot[0] === rank.get(id))) place(id, ...old.slot);
    }
    for (const id of ordered) {
      if (positions.has(id)) continue;
      const isLinked = linked.has(id);
      let x = isLinked ? rank.get(id)! : 0, row = 0;
      while (taken.has(`${x},${row}`)) {
        if (isLinked) row++;
        else if (++x === columns) { x = 0; row++; }
      }
      place(id, x, row);
    }
    let right = 0, bottom = 0;
    for (const [id, [x, row]] of positions) {
      const agent = kindOf.get(id) === "Agent";
      const size = agent ? AGENT : CARD;
      const box = { id, dept, agent, slot: [x, row] as [number, number],
        x: pad.x + x * stride.x, y: y + pad.top + row * stride.y, ...size };
      nodes.set(id, box);
      right = Math.max(right, box.x + box.w);
      bottom = Math.max(bottom, box.y + box.h);
    }
    const h = bottom - y + pad.bottom;
    groupsOut.push({ dept, x: 0, y, w: right + pad.x, h, count: ids.length });
    y += h + 12;
  }
  return { strategy: "tracks", nodes, groups: groupsOut, bounds: boundsOf(groupsOut), membership, backEdges, ms: now() - t0 };
}

export function boundsOf(boxes: Box[]): Box {
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Zoom that fits a box into a viewport with padding, capped. */
export function fitZoom(b: Box, vw: number, vh: number, pad = 40, max = 1.1) {
  if (!b.w || !b.h) return 1;
  return Math.min(max, (vw - pad * 2) / b.w, (vh - pad * 2) / b.h);
}
