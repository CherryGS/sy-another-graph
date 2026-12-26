import { getGraphLookups, pairEdges, type GraphLike } from "../../core/graph/graph-lookups";
import type { GraphEdge } from "../../core/graph/types";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import type { Point2D } from "./geometry";
interface Stroke {
  a: number;
  b: number;
  bend: number;
  edge: GraphEdge;
  relationships: readonly GraphEdge[];
  route: boolean;
}

/** A route has ordered steps, even when the supporting edge runs in reverse. */
export function overlayStrokes(
  graph: GraphLike,
  routeIds?: readonly string[] | null,
  pair?: GraphEdge | null,
  direction: GraphDirection = "both",
): Stroke[] {
  if (!pair && !routeIds?.length) return [];
  const lookup = getGraphLookups(graph);
  const strokes: Stroke[] = [];
  if (routeIds) {
    for (let i = 1; i < routeIds.length; i++) {
      const a = lookup.byId.get(routeIds[i - 1])?.index;
      const b = lookup.byId.get(routeIds[i])?.index;
      if (a === undefined || b === undefined) continue;
      const relationships = pairEdges(graph, a, b);
      // The clicked group must support traversal. Keep the whole pair for inspection.
      const edge =
        direction === "both"
          ? relationships[0]
          : relationships.find((item) => item.source === (direction === "out" ? a : b));
      if (edge) strokes.push({ a, b, edge, relationships, bend: 0, route: true });
    }
  }
  if (pair) {
    const edges = pairEdges(graph, pair.source, pair.target);
    if (edges.length > 1)
      edges.forEach((edge, i) => {
        const side = edge.source === pair.source ? 1 : -1;
        const lane = (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 1);
        strokes.push({
          a: edge.source,
          b: edge.target,
          edge,
          relationships: [edge],
          bend: side * lane * 30,
          route: false,
        });
      });
  }
  return strokes;
}

export function strokePath(a: Point2D, b: Point2D, bend: number, r1: number, r2: number) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length <= r1 + r2 + 2) return "";
  const x = dx / length,
    y = dy / length;
  const cx = (a[0] + b[0]) / 2 - y * bend,
    cy = (a[1] + b[1]) / 2 + x * bend;
  const distance = Math.hypot(length / 2, bend);
  const endX = (b[0] - cx) / distance,
    endY = (b[1] - cy) / distance;
  const tx = b[0] - endX * r2,
    ty = b[1] - endY * r2;
  const head = Math.min(6, (length - r1 - r2) / 3);
  const hx = tx - endX * head,
    hy = ty - endY * head;
  const sx = a[0] + ((cx - a[0]) * r1) / distance;
  const sy = a[1] + ((cy - a[1]) * r1) / distance;
  const wing = head * 0.6;
  return `M${sx} ${sy}Q${cx} ${cy} ${tx} ${ty}M${hx - endY * wing} ${hy + endX * wing}L${tx} ${ty} ${hx + endY * wing} ${hy - endX * wing}`;
}
