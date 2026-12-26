import type { GraphLike } from "../../core/graph/graph-lookups";

export const UNREACHABLE = 0xffff_ffff;
export const LAYER_SPACE = 8192;

export interface GraphLayers {
  readonly graph: GraphLike;
  readonly distanceById: ReadonlyMap<string, number>;
  readonly maxDistance: number;
  readonly unreachable: number;
}

/** The engine's dense order is the complete effective graph's node order. */
export function graphLayers(graph: GraphLike, distances: Uint32Array): GraphLayers {
  if (distances.length !== graph.nodes.length)
    throw new Error("Layer distances do not match the current graph");
  const distanceById = new Map<string, number>();
  let maxDistance = 0;
  let unreachable = 0;
  graph.nodes.forEach((node, index) => {
    const distance = distances[index];
    if (distance === UNREACHABLE) unreachable++;
    else if (distance >= graph.nodes.length) throw new Error("Invalid graph layer distance");
    else maxDistance = Math.max(maxDistance, distance);
    distanceById.set(node.id, distance);
  });
  return { graph, distanceById, maxDistance, unreachable };
}

export interface LayerCoordinates {
  readonly positions: Float32Array;
  readonly dimensions: 2 | 3;
}

export interface LayerBand {
  distance: number;
  left: number;
  right: number;
}

// A hop gap is six row intervals. Reserve at least twice that much height
// before wrapping, and allow more horizontal room per point for its label.
function layerRows(size: number, aspect: number, hops: number) {
  if (size <= 12) return size;
  // Leave some width for surrounding hops and the overlaid inspector.
  const target = Math.sqrt((size * 2) / aspect);
  const budget = Math.max(12, Math.ceil(Math.min(2 * target, target + (4 * hops) / aspect)));
  return Math.ceil(size / Math.ceil(size / budget));
}

/** Stable-ID ordering keeps rows independent of selection order and UI language.
 * In 3D each hop occupies a Y/Z plane. Unreachable nodes get a separate area
 * with an extra gap, never a fictional hop. Coordinates use LAYER_SPACE units;
 * the renderer scales them to its actual device-limited simulation extent.
 */
export function layerCoordinates(
  nodes: readonly { id: string }[],
  layers: GraphLayers,
  dimensions: 2 | 3,
  canvasAspect = 1.5,
): LayerCoordinates & { bands: LayerBand[] } {
  const groups = new Map<number, { id: string; index: number }[]>();
  nodes.forEach(({ id }, index) => {
    const distance = layers.distanceById.get(id);
    if (distance === undefined) throw new Error("A displayed node is missing from the layer graph");
    const group = groups.get(distance) ?? [];
    group.push({ id, index });
    groups.set(distance, group);
  });
  const lastColumn = layers.maxDistance + (groups.has(UNREACHABLE) ? 2 : 0);
  const aspect = Math.max(0.6, Math.min(2.5, canvasAspect));
  let widest = 1;
  const columnsByHop = [...groups]
    .sort(([a], [b]) => a - b)
    .map(([distance, group]) => {
      const reachable2D = dimensions === 2 && distance !== UNREACHABLE;
      const rows = reachable2D
        ? layerRows(group.length, aspect, layers.maxDistance)
        : Math.ceil(Math.sqrt(group.length));
      widest = Math.max(widest, rows);
      const columns = Math.ceil(group.length / rows);
      return { distance, group, rows, columns, reachable2D };
    });
  const rowStep = Math.min(40, 6144 / Math.max(1, widest - 1));
  const step = (reachable: boolean) => (dimensions === 3 ? 0 : rowStep * (reachable ? 1.5 : 1));
  const width = columnsByHop.reduce(
    (total, { columns, reachable2D }) => total + (columns - 1) * step(reachable2D),
    lastColumn * 240,
  );
  const scaleX = Math.min(1, 6144 / Math.max(1, width));
  const x = (offset: number) => 4096 + (offset - width / 2) * scaleX;
  const positions = new Float32Array(nodes.length * dimensions);
  const bands: LayerBand[] = [];
  let extra = 0;
  for (const { distance, group, rows, columns, reachable2D } of columnsByHop) {
    group.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const column = distance === UNREACHABLE ? lastColumn : distance;
    const left = column * 240 + extra;
    const spacing = step(reachable2D);
    const span = (columns - 1) * spacing;
    extra += span;
    if (reachable2D && columns > 1)
      bands.push({ distance, left: x(left - spacing / 2), right: x(left + span + spacing / 2) });
    group.forEach(({ index }, slot) => {
      // Balance partial columns instead of leaving a short tail on one side.
      const col = reachable2D
        ? Math.floor((slot * columns) / group.length)
        : Math.floor(slot / rows);
      const start = reachable2D ? Math.ceil((col * group.length) / columns) : col * rows;
      const height = reachable2D ? Math.ceil(((col + 1) * group.length) / columns) - start : rows;
      positions[index * dimensions] = x(left + col * spacing);
      positions[index * dimensions + 1] = 4096 + (slot - start - (height - 1) / 2) * rowStep;
      if (dimensions === 3)
        positions[index * dimensions + 2] =
          4096 + (Math.floor(slot / rows) - (columns - 1) / 2) * rowStep;
    });
  }
  return { positions, dimensions, bands };
}
