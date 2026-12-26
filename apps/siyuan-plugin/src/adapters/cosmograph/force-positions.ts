import type { PreparedGraph } from "./prepare-graph";
import type { ManualPins } from "../../modules/layout/manual-pins";
import type { NodePositions } from "./position-adapter";

/** One dense XYZ buffer across revisions. NaN denotes depth not yet initialized. */
export class ForcePositions {
  private readonly slots = new Map<string, number>();
  private values: Float32Array = new Float32Array();

  get size() {
    return this.slots.size;
  }

  has(id: string) {
    return this.slots.has(id);
  }

  get(id: string) {
    const offset = this.slots.get(id);
    if (offset === undefined) return;
    const z = this.values[offset + 2];
    return Number.isNaN(z)
      ? [this.values[offset], this.values[offset + 1]]
      : [this.values[offset], this.values[offset + 1], z];
  }

  capture(ids: readonly string[], snapshot: NodePositions, mode: "initial" | "2d" | "3d") {
    for (const id of ids) {
      const point = snapshot.get(id);
      if (!point) continue;
      let offset = this.slots.get(id);
      if (offset === undefined) {
        offset = this.size * 3;
        if (offset === this.values.length) {
          const next = new Float32Array(Math.max(ids.length * 3, offset * 2));
          next.set(this.values);
          this.values = next;
        }
        this.slots.set(id, offset);
        this.values[offset + 2] = NaN;
      } else if (mode === "initial") {
        if (Number.isNaN(this.values[offset + 2])) this.values[offset + 2] = point[2] ?? NaN;
        continue;
      }
      this.values[offset] = point[0];
      this.values[offset + 1] = point[1];
      if (mode === "3d" || Number.isNaN(this.values[offset + 2]))
        this.values[offset + 2] = point[2] ?? NaN;
    }
  }

  retain(source: { has(id: string): boolean }) {
    // Insertion order is slot order. Survivors move only towards the front.
    let next = 0;
    for (const [id, offset] of this.slots) {
      if (!source.has(id)) {
        this.slots.delete(id);
        continue;
      }
      if (next !== offset) {
        this.values.copyWithin(next, offset, offset + 3);
        this.slots.set(id, next);
      }
      next += 3;
    }
    if (next * 2 < this.values.length) this.values = this.values.slice(0, next);
  }

  clear() {
    this.slots.clear();
    this.values = new Float32Array();
  }
}

/** Keep the native initial distribution for disconnected points. Anchor only to
 * previously known positions so a chain never collapses into its first point. */
export function progressivePositions(
  data: PreparedGraph,
  cache: ForcePositions,
  pins: ManualPins,
  extent: number,
) {
  const overrides = new Map<string, readonly number[]>();
  let restored = 0;
  for (const id of data.indexToId) {
    const pin = pins.get(id);
    if (pin) {
      const point = pin.map((value) => value * extent);
      const saved = cache.get(id);
      if (point.length === 2 && saved?.length === 3) point.push(saved[2]);
      overrides.set(id, point);
    }
    if (pin || cache.has(id)) restored++;
  }
  const positions = { get: (id: string) => overrides.get(id) ?? cache.get(id) };
  if (restored && restored < data.pointsCount) {
    const ids = new Map<number, string>();
    for (const node of data.indexToNode) ids.set(node.index, node.id);
    const sums = new Map<string, number[]>();
    const add = (id: string, neighbor: string) => {
      if (overrides.has(id) || cache.has(id)) return;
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
      overrides.set(id, point);
    }
  }
  return { positions, restored };
}
