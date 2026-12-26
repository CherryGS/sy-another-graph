import { runSliced, workSlices } from "../../shared/lib/work-slices";
import { graphLookupSteps } from "../../core/graph/graph-lookups";
import { nodeType } from "../../core/scope/filter-types";
import { message as msg, MessageError } from "../../core/diagnostics/message";
import type { CosmographConfig } from "@cosmograph/cosmograph";
import type { CanvasEdge, CanvasNode } from "../../workbench/presentation/types";
import { LinkWidths } from "./link-widths";
import { DEFAULT_GRAPH_SETTINGS, type GraphSettings } from "../../workbench/presentation/settings";
import { nodeColor } from "../../workbench/presentation/node-colors";
import { SEARCH_MATCH_RING_COLOR } from "../../workbench/presentation/search-origins";
import { searchNodeOrigin, type SearchOrigins } from "../../modules/search/origins";
import { EDGE_KINDS, type GraphEncoder, type GraphIPC } from "./preparation-protocol";

type TableSettings = Pick<GraphSettings, "typeColors" | "weightWidths">;

export interface PreparedGraph {
  tableSettings?: TableSettings;
  neighbors?: Uint32Array<ArrayBuffer>;
  /** Equal keys certify identical ordered table inputs, independent of UI evidence. */
  readonly pointKey: symbol;
  readonly linkKey: symbol;
  config: CosmographConfig;
  /** Retry bytes, retained only until the renderer validates the new tables. */
  ipc: GraphIPC | null;
  indexToId: string[];
  indexToLabel: string[];
  indexToNode: readonly CanvasNode[];
  indexToEdge: readonly CanvasEdge[];
  idToIndex: Map<string, number>;
  pointsCount: number;
  linksCount: number;
  preparationMs: number;
  searchOrigins?: SearchOrigins;
}

function accented(id: string, origins?: SearchOrigins) {
  const origin = searchNodeOrigin(id, origins);
  return origin === "match" || origin === "projected-match";
}

/** Scan each incident list once. A neighbor marked in this row already counted,
 * independent of direction or kind. No graph-sized set of pairs is retained. */
function* countNeighbors(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]) {
  const lookup = yield* graphLookupSteps({ nodes, edges });
  const counts = new Uint32Array(nodes.length);
  const lastRow = new Map<number, number>();
  let work = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (++work % 256 === 0) yield;
    lastRow.set(nodes[i].index, -1);
  }
  for (let i = 0; i < nodes.length; i++) {
    if (++work % 256 === 0) yield;
    const a = nodes[i].index;
    for (const edge of lookup.incidentEdges(a)) {
      if (++work % 256 === 0) yield;
      const b = edge.source === a ? edge.target : edge.source;
      const row = lastRow.get(b);
      if (a === b || row === undefined || row === i) continue;
      lastRow.set(b, i);
      counts[i]++;
    }
  }
  return counts;
}

/** Compare pre-encoding inputs, never IPC bytes (dictionary IDs vary by encode).
 * A source index can change while its dense row and persistent ID stay fixed. */
async function reusableInputs(
  previous: PreparedGraph,
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  signal: AbortSignal,
  settings: TableSettings,
  origins?: SearchOrigins,
) {
  if (nodes.length !== previous.pointsCount) return;
  const visit = workSlices(signal);
  let ids = true,
    points = previous.tableSettings?.typeColors === settings.typeColors,
    renumbered = false;
  await visit(nodes.length, (i) => {
    if (!ids) return;
    const a = previous.indexToNode[i],
      b = nodes[i];
    if (a.id !== b.id) {
      ids = false;
      return;
    }
    renumbered ||= a.index !== b.index;
    if (
      points &&
      (a.label !== b.label ||
        a.notebook !== b.notebook ||
        a.path !== b.path ||
        a.color !== b.color ||
        a.degree !== b.degree ||
        nodeType(a) !== nodeType(b) ||
        accented(a.id, previous.searchOrigins) !== accented(b.id, origins))
    )
      points = false;
  });
  if (!ids) return;
  let links = edges.length === previous.linksCount;
  let remap: Map<number, number> | undefined;
  if (renumbered) {
    const indices = new Set<number>();
    const mapping = new Map<number, number>();
    await visit(nodes.length, (i) => {
      const index = nodes[i].index;
      if (!Number.isSafeInteger(index) || index < 0 || indices.has(index)) {
        throw new MessageError(
          msg(
            indices.has(index)
              ? "text.theGraphContainsEmptyOrDuplicateNodeIds"
              : "text.theGraphContainsInvalidNodeIndices",
          ),
        );
      }
      indices.add(index);
      mapping.set(previous.indexToNode[i].index, index);
    });
    remap = mapping;
  }
  if (links)
    await visit(edges.length, (i) => {
      if (!links) return;
      const a = previous.indexToEdge[i],
        b = edges[i];
      links =
        (remap ? remap.get(a.source) : a.source) === b.source &&
        (remap ? remap.get(a.target) : a.target) === b.target &&
        a.kind === b.kind &&
        a.weight === b.weight;
    });
  signal.throwIfAborted();
  return { points, links };
}

/** Keep the source graph's stable indices at the boundary, then densely index the visible graph. */
async function encodeInputs(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  signal: AbortSignal,
  encode: GraphEncoder,
  neighbors: Uint32Array<ArrayBuffer>,
  settings: TableSettings,
  searchOrigins?: SearchOrigins,
  only?: "points" | "links",
) {
  const visit = workSlices(signal);
  const size = only === "links" ? 0 : nodes.length;
  const id = new Array<string>(nodes.length);
  const indexToLabel = new Array<string>(size);
  const notebook = new Array<string>(size);
  const color = new Array<string>(size);
  const branchColor = new Array<string>(size);
  const typeColor = new Array<string>(size);
  const degree = new Float32Array(size);
  const accentedPointIndices: number[] = [];
  const originalToDense = new Map<number, number>();
  const idToIndex = new Map<string, number>();

  await visit(nodes.length, (position) => {
    const node = nodes[position];
    if (!node.id || idToIndex.has(node.id) || originalToDense.has(node.index)) {
      throw new MessageError(msg("text.theGraphContainsEmptyOrDuplicateNodeIds"));
    }
    if (!Number.isSafeInteger(node.index) || node.index < 0) {
      throw new MessageError(msg("text.theGraphContainsInvalidNodeIndices"));
    }
    id[position] = node.id;
    originalToDense.set(node.index, position);
    idToIndex.set(node.id, position);
    if (only === "links") return;
    indexToLabel[position] = node.label || node.id;
    if (accented(node.id, searchOrigins)) accentedPointIndices.push(position);
    notebook[position] = node.notebook;
    color[position] = nodeColor(node, "notebook");
    branchColor[position] = nodeColor(node, "branch");
    typeColor[position] = nodeColor(node, "type", settings.typeColors);
    degree[position] = Number.isFinite(node.degree) ? Math.max(0, node.degree) : 0;
  });

  const sourceIndex = new Uint32Array(edges.length);
  const targetIndex = new Uint32Array(edges.length);
  const colorIndex = new Uint8Array(edges.length);
  const weight = new Float32Array(edges.length);
  const width = new Float32Array(edges.length);
  const style = new Uint8Array(edges.length);
  let filtered: CanvasEdge[] | undefined;
  const widths = new LinkWidths();
  let linkCount = 0;
  await visit(edges.length, (position) => {
    const edge = edges[position];
    const from = originalToDense.get(edge.source);
    const to = originalToDense.get(edge.target);
    // The caller may filter nodes without rebuilding the original graph's edge list.
    if (from === undefined || to === undefined) {
      filtered ??= edges.slice(0, position);
      return;
    }
    sourceIndex[linkCount] = from;
    targetIndex[linkCount] = to;
    const hierarchy = edge.kind === "hierarchy";
    colorIndex[linkCount] = EDGE_KINDS.indexOf(edge.kind);
    weight[linkCount] = Number.isFinite(edge.weight)
      ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, edge.weight))
      : 1;
    if (settings.weightWidths) widths.sample(edge.kind, weight[linkCount]);
    style[linkCount] = edge.kind === "text-mention" ? 2 : hierarchy ? 1 : 0;
    // Preserve the exact source edge, including self-loops and original provenance.
    filtered?.push(edge);
    linkCount++;
  });

  signal.throwIfAborted();
  const indexToEdge = filtered ?? edges;
  await visit(linkCount, (i) => {
    width[i] = widths.width(indexToEdge[i].kind, settings.weightWidths ? weight[i] : 1);
  });
  const ipc = await encode(
    {
      only,
      points: {
        id,
        label: indexToLabel,
        notebook,
        color,
        branchColor,
        neighbors: only === "links" ? new Uint32Array() : neighbors.slice(),
        typeColor,
        degree,
        accentedIndices: Uint32Array.from(accentedPointIndices),
      },
      links: {
        sourceIndex: sourceIndex.subarray(0, linkCount),
        targetIndex: targetIndex.subarray(0, linkCount),
        colorIndex: colorIndex.subarray(0, linkCount),
        weight: weight.subarray(0, linkCount),
        width: width.subarray(0, linkCount),
        style: style.subarray(0, linkCount),
      },
    },
    signal,
  );
  signal.throwIfAborted();
  return { ipc, id, indexToLabel, accentedPointIndices, indexToEdge, idToIndex };
}

/** Recreate only on a table miss. The retained edges are already filtered and in upload order. */
export async function restoreGraphIPC(
  data: PreparedGraph,
  signal: AbortSignal,
  encode: GraphEncoder,
): Promise<GraphIPC> {
  const { ipc } = await encodeInputs(
    data.indexToNode,
    data.indexToEdge,
    signal,
    encode,
    data.neighbors ?? (await runSliced(countNeighbors(data.indexToNode, data.indexToEdge), signal)),
    data.tableSettings ?? DEFAULT_GRAPH_SETTINGS,
    data.searchOrigins,
  );
  signal.throwIfAborted();
  data.ipc = ipc;
  return ipc;
}

export async function prepareGraph(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  signal: AbortSignal,
  encode: GraphEncoder,
  searchOrigins?: SearchOrigins,
  previous?: PreparedGraph | null,
  settings: TableSettings = DEFAULT_GRAPH_SETTINGS,
): Promise<PreparedGraph> {
  const started = performance.now();
  const reuse =
    previous && (await reusableInputs(previous, nodes, edges, signal, settings, searchOrigins));
  // Link-only changes can change the point table even when degrees are unchanged.
  let neighbors: Uint32Array<ArrayBuffer>;
  if (reuse?.links && previous?.neighbors) {
    neighbors = previous.neighbors;
    await runSliced(graphLookupSteps({ nodes, edges }), signal);
  } else neighbors = await runSliced(countNeighbors(nodes, edges), signal);
  if (previous && reuse) {
    if (reuse.points && neighbors !== previous.neighbors) {
      await workSlices(signal)(nodes.length, (i) => {
        if (neighbors[i] !== previous.neighbors?.[i]) reuse.points = false;
      });
    }
    if (previous.tableSettings?.weightWidths !== settings.weightWidths) reuse.links = false;
  }
  signal.throwIfAborted();
  if (previous && reuse?.points && reuse.links) {
    return {
      ...previous,
      ipc: null,
      indexToNode: nodes,
      indexToEdge: edges,
      searchOrigins,
      preparationMs: performance.now() - started,
    };
  }
  const only = reuse?.points ? "links" : reuse?.links ? "points" : undefined;
  const { ipc, id, indexToLabel, accentedPointIndices, indexToEdge, idToIndex } =
    await encodeInputs(
      nodes,
      only === "points" ? [] : edges,
      signal,
      encode,
      neighbors,
      settings,
      searchOrigins,
      only,
    );
  const pointSource = previous && reuse?.points ? previous : null;
  const renderedEdges = only === "points" ? edges : indexToEdge;
  if (renderedEdges !== edges)
    await runSliced(graphLookupSteps({ nodes, edges: renderedEdges }), signal);
  return {
    tableSettings: settings,
    neighbors,
    pointKey: pointSource?.pointKey ?? Symbol(),
    linkKey: previous && reuse?.links ? previous.linkKey : Symbol(),
    ipc,
    config: pointSource?.config ?? {
      pointIdBy: "id",
      pointIndexBy: "index",
      pointLabelBy: "label",
      pointLabelWeightBy: "labelWeight",
      accentedPointIndices,
      accentedPointRingColor: SEARCH_MATCH_RING_COLOR,
      pointColorBy: "typeColor",
      pointColorStrategy: "direct",
      pointSizeBy: "neighbors",
      pointSizeStrategy: "auto",
      pointIncludeColumns: ["notebook", "color", "branchColor", "degree", "neighbors", "typeColor"],
      linkSourceBy: "source",
      linkTargetBy: "target",
      linkSourceIndexBy: "sourceIndex",
      linkTargetIndexBy: "targetIndex",
      linkColorBy: "color",
      linkColorStrategy: "direct",
      linkWidthBy: "width",
      linkWidthStrategy: "direct",
      // A width accessor prevents per-view rescaling from making single-weight arrows tiny.
      linkWidthByFn: (value: number) => value,
      linkStyleBy: "style",
    },
    indexToId: id,
    indexToLabel: pointSource?.indexToLabel ?? indexToLabel,
    // Render inputs are immutable. Keep their identity so consumers can reject
    // a prepared result that belongs to an earlier graph, without comparing IDs.
    indexToNode: nodes,
    indexToEdge: renderedEdges,
    idToIndex,
    pointsCount: nodes.length,
    linksCount: renderedEdges.length,
    preparationMs: performance.now() - started,
    searchOrigins,
  };
}
