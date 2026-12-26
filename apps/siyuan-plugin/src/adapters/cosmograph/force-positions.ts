import type { PreparedGraph } from "./prepare-graph";
import type { ManualPins } from "../../modules/layout/manual-pins";
import type { NodePositions } from "./position-adapter";

/** Keep the native initial distribution for disconnected points. Anchor only to
 * previously known positions so a chain never collapses into its first point. */
export function progressivePositions(
  data: PreparedGraph,
  cache: NodePositions,
  pins: ManualPins,
  extent: number,
) {
  const positions = new Map<string, readonly number[]>();
  const ids = new Map<number, string>();
  for (const node of data.indexToNode) {
    ids.set(node.index, node.id);
    const saved = cache.get(node.id);
    const pin = pins.get(node.id);
    if (pin) {
      const point = pin.map((value) => value * extent);
      if (point.length === 2 && saved?.length === 3) point.push(saved[2]);
      positions.set(node.id, point);
    } else if (saved) positions.set(node.id, saved);
  }
  const restored = positions.size;
  if (restored && restored < data.pointsCount) {
    const sums = new Map<string, number[]>();
    const add = (id: string, neighbor: string) => {
      if (positions.has(id)) return;
      const anchor = positions.get(neighbor);
      if (!anchor) return;
      const sum = sums.get(id) ?? [0, 0, 0, 0, 0];
      sum[0] += anchor[0];
      sum[1] += anchor[1];
      sum[2]++;
      if (anchor.length === 3) {
        sum[3] += anchor[2];
        sum[4]++;
      }
      sums.set(id, sum);
    };
    for (const edge of data.indexToEdge) {
      const a = ids.get(edge.source),
        b = ids.get(edge.target);
      if (a !== undefined && b !== undefined) {
        add(a, b);
        add(b, a);
      }
    }
    const radius = Math.min(16, extent / 64);
    const bound = (n: number) => Math.max(0, Math.min(extent, n));
    for (const [id, [x, y, count, z, countZ]] of sums) {
      let hash = 0;
      for (let i = 0; i < id.length; i++) hash = (Math.imul(hash, 31) + id.charCodeAt(i)) | 0;
      const point = [
        bound(x / count + radius * Math.cos(hash)),
        bound(y / count + radius * Math.sin(hash)),
      ];
      if (countZ) point.push(bound(z / countZ + radius * Math.sin(hash * 2)));
      positions.set(id, point);
    }
  }
  return { positions, restored };
}
