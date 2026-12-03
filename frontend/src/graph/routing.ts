import type { Relationship } from "../adapter/contract.ts";
import type { Box, NodeBox } from "./layout.ts";

type Point = [number, number];
type Side = "Top" | "Right" | "Bottom" | "Left";
type Segment = [Point, Point];
export interface EdgeRoute {
  source: Side;
  target: Side;
  points: Point[];
  intersections: number;
  sharedLength: number;
  /** Where the relationship label sits: the default midpoint above the longest segment, or a clear alternative. */
  label?: { x: number; y: number; anchor: "start" | "middle" | "end" };
}

const DIRECTIONS: Record<Side, Point> = { Top: [0, -1], Right: [1, 0], Bottom: [0, 1], Left: [-1, 0] };
const SIDES = Object.keys(DIRECTIONS) as Side[];
const CLEARANCE = 10;
const LABEL = { w: 84, h: 16, lift: 11, gap: 8 };

function overlap(a: Box, b: Box) {
  return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
}

/** Keeps the established label position (midpoint of the longest segment, lifted above it) unless it overlaps a card
 *  or heading; then tries the other segments and, for vertical runs, the side facing away from the cards. */
function placeLabel(points: Point[], blockers: Box[]): NonNullable<EdgeRoute["label"]> {
  const lines = segments(points);
  const lengthOf = ([[x, y], [xx, yy]]: Segment) => Math.abs(xx - x) + Math.abs(yy - y);
  const longest = lines.reduce((a, b) => (lengthOf(a) >= lengthOf(b) ? a : b));
  const options: { x: number; y: number; anchor: "start" | "middle" | "end"; rank: number }[] = [];
  const add = (line: Segment, rank: number) => {
    const [[x, y], [xx, yy]] = line, mx = (x + xx) / 2, my = (y + yy) / 2;
    options.push({ x: mx, y: my - LABEL.lift, anchor: "middle", rank });
    if (x === xx && lengthOf(line) >= LABEL.h * 2) {
      options.push({ x: mx + LABEL.gap, y: my, anchor: "start", rank: rank + 1 });
      options.push({ x: mx - LABEL.gap, y: my, anchor: "end", rank: rank + 1 });
    }
  };
  add(longest, 0);
  lines.filter((line) => line !== longest && lengthOf(line) >= LABEL.w / 2).forEach((line) => add(line, 2));
  const boxOf = (o: (typeof options)[number]): Box => ({
    x: o.anchor === "middle" ? o.x - LABEL.w / 2 : o.anchor === "start" ? o.x : o.x - LABEL.w,
    y: o.y - LABEL.h / 2, w: LABEL.w, h: LABEL.h });
  let best = options[0], bestCost = Infinity;
  for (const o of options) {
    const box = boxOf(o);
    const cost = blockers.reduce((sum, b) => sum + overlap(box, b), 0) * 100 + o.rank;
    if (cost < bestCost) { best = o; bestCost = cost; }
  }
  return { x: best.x, y: best.y, anchor: best.anchor };
}

function port(box: Box, side: Side, offset: number): Point {
  const [x, y] = DIRECTIONS[side];
  return [box.x + box.w * (1 + x) / 2 + Math.abs(y) * offset,
    box.y + box.h * (1 + y) / 2 + Math.abs(x) * offset];
}

function segments(points: Point[]): Segment[] {
  return points.slice(1).map((point, i) => [points[i], point]);
}

export function intersects([[ax, ay], [bx, by]]: Segment, box: Box, margin = 0) {
  const left = box.x - margin, right = box.x + box.w + margin;
  const top = box.y - margin, bottom = box.y + box.h + margin;
  if (ax === bx) return ax > left && ax < right && Math.max(ay, by) > top && Math.min(ay, by) < bottom;
  return ay > top && ay < bottom && Math.max(ax, bx) > left && Math.min(ax, bx) < right;
}

function compact(points: Point[]) {
  const result: Point[] = [];
  for (const point of points) {
    const last = result.at(-1);
    if (last?.[0] === point[0] && last?.[1] === point[1]) continue;
    const previous = result.at(-2);
    // Merge collinear runs only when neither run doubles back.
    if (last && previous && (
      previous[0] === last[0] && last[0] === point[0] && (last[1] - previous[1]) * (point[1] - last[1]) > 0 ||
      previous[1] === last[1] && last[1] === point[1] && (last[0] - previous[0]) * (point[0] - last[0]) > 0
    )) result.pop();
    result.push(point);
  }
  return result;
}

function lead(point: Point, side: Side): Point {
  return [point[0] + DIRECTIONS[side][0] * CLEARANCE, point[1] + DIRECTIONS[side][1] * CLEARANCE];
}

function corridors(values: number[], center: number) {
  const ordered = [...new Set(values)].sort((a, b) => a - b);
  const nearest = ordered.filter((x) => Math.abs(x - center) >= 1)
    .sort((a, b) => Math.abs(a - center) - Math.abs(b - center)).slice(0, 8);
  return [...new Set([center, ...nearest, ordered[0], ordered.at(-1)!])];
}

/** Extra geometry the router should respect: boxes to keep clear of (such as group headings) and the outlines of
 *  containers whose outer edges offer additional lanes. Both are optional and only add candidates or costs. */
export interface RouteContext { obstacles?: Box[]; outlines?: Box[] }

export function routeEdges(nodes: ReadonlyMap<string, NodeBox>, relationships: Relationship[], context: RouteContext = {}) {
  const routes = new Map<string, EdgeRoute>();
  const used = new Map<string, [number, number][]>();
  const boxes = [...nodes.values()];
  const extra = context.obstacles ?? [];
  const outlines = context.outlines ?? [];
  const xs = [...boxes, ...outlines].flatMap((b) => [b.x - CLEARANCE, b.x + b.w + CLEARANCE]);
  const ys = [...boxes, ...outlines].flatMap((b) => [b.y - CLEARANCE, b.y + b.h + CLEARANCE]);
  const byId = [...relationships].sort((a, b) => a.id.localeCompare(b.id));
  const atNode = new Map<string, string[]>();
  for (const r of byId) for (const id of [r.subject_id, r.object_id]) {
    const edges = atNode.get(id) ?? [];
    edges.push(r.id);
    atNode.set(id, edges);
  }
  const offsetFor = (node: NodeBox, id: string) => {
    const edges = atNode.get(node.id)!;
    const span = Math.min(node.w, node.h) - 18;
    return (edges.indexOf(id) - (edges.length - 1) / 2) * Math.min(14, span / Math.max(1, edges.length - 1));
  };
  for (const r of byId) {
    const a = nodes.get(r.subject_id), b = nodes.get(r.object_id);
    if (!a || !b || a === b) continue;
    const sourceOffset = offsetFor(a, r.id), targetOffset = offsetFor(b, r.id);
    const obstacles: Box[] = [...boxes.filter((box) => box !== a && box !== b), ...extra];
    const xLanes = corridors(xs, (a.x + a.w / 2 + b.x + b.w / 2) / 2);
    const yLanes = corridors(ys, (a.y + a.h / 2 + b.y + b.h / 2) / 2);
    let best: EdgeRoute | undefined;
    let bestScore = Infinity;

    for (const source of SIDES) for (const target of SIDES) {
      const start = port(a, source, sourceOffset), end = port(b, target, targetOffset);
      const out = lead(start, source), into = lead(end, target);
      const candidates: Point[][] = [
        [[out[0], into[1]]], [[into[0], out[1]]],
        ...xLanes.map((x): Point[] => [[x, out[1]], [x, into[1]]]),
        ...yLanes.map((y): Point[] => [[out[0], y], [into[0], y]]),
      ];
      for (const bends of candidates) {
        const raw = segments([start, out, ...bends, into, end]);
        if (raw.slice(1, -1).some((line) => intersects(line, a) || intersects(line, b))) continue;
        const points = compact([start, out, ...bends, into, end]);
        const lines = segments(points);
        let intersections = 0, near = 0;
        for (const box of obstacles) {
          if (!lines.some((line) => intersects(line, box, 4))) continue;
          near++;
          if (lines.some((line) => intersects(line, box))) intersections++;
          if (intersections * 1e8 + near * 1e5 >= bestScore) break;
        }
        const obstructionCost = intersections * 1e8 + near * 1e5;
        if (obstructionCost >= bestScore) continue;
        let length = 0, sharedLength = 0;
        for (const [[x, y], [xx, yy]] of lines) {
          const [key, lower, upper] = x === xx ? [`x:${x}`, Math.min(y, yy), Math.max(y, yy)]
            : [`y:${y}`, Math.min(x, xx), Math.max(x, xx)];
          length += upper - lower;
          for (const [lo, hi] of used.get(key) ?? []) sharedLength += Math.max(0, Math.min(hi, upper) - Math.max(lo, lower));
        }
        const score = obstructionCost + length + sharedLength * 4 + points.length * 12;
        if (score < bestScore) {
          bestScore = score;
          best = { source, target, points, intersections, sharedLength };
        }
      }
    }
    if (!best) continue;
    best.label = placeLabel(best.points, [...boxes, ...extra]);
    for (const [[x, y], [xx, yy]] of segments(best.points)) {
      const key = x === xx ? `x:${x}` : `y:${y}`;
      const ranges = used.get(key) ?? [];
      ranges.push(x === xx ? [Math.min(y, yy), Math.max(y, yy)] : [Math.min(x, xx), Math.max(x, xx)]);
      used.set(key, ranges);
    }
    routes.set(r.id, best);
  }
  return routes;
}

/** SVG path plus the label position: x, y (already lifted clear of the line) and text anchor. */
export function svgRoute(route: EdgeRoute): [string, number, number, "start" | "middle" | "end"] {
  const [first, ...rest] = route.points;
  let path = `M${first.join(" ")}`;
  for (const point of rest) path += ` L${point.join(" ")}`;
  const label = route.label ?? placeLabel(route.points, []);
  return [path, label.x, label.y, label.anchor];
}
