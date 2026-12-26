import { getGraphLookups } from "../../core/graph/graph-lookups";
import type { GraphDataset, GraphEdgeKind } from "../../core/graph/types";
import {
  isBlock,
  nodeType,
  projectionSteps,
  scopeGraph,
  type CurrentGraph,
} from "../../core/scope/graph-model";
import { runSliced } from "../../shared/lib/work-slices";
import type { ContentExclusionResult } from "./matcher";
import type { ExclusionImpact } from "./pipeline";
import type { ExclusionContext } from "./pipeline-model";

export interface RelationChange {
  source: string;
  target: string;
  kind: GraphEdgeKind;
  before: number;
  after: number;
}

export interface ImpactDisplay {
  chosenIds: readonly string[];
  manualPinIds: ReadonlySet<string>;
  hideIsolated: boolean;
}

export async function impactProjections(
  data: GraphDataset,
  context: ExclusionContext,
  result: ContentExclusionResult,
  step: ExclusionImpact | undefined,
  signal: AbortSignal,
) {
  const projection = { ...context.projection, excludeIds: [] };
  const search = context.searchIds ? new Set(context.searchIds) : undefined;
  const project = (size: number) =>
    runSliced(
      projectionSteps(data, projection, search, new Set(result.ids.slice(0, size))),
      signal,
    );
  const start = step?.start ?? 0;
  const end = step?.end ?? result.ids.length;
  const before = await project(start);
  const after = start === end ? before : await project(end);
  return { before, after };
}

function* relations(graph: CurrentGraph) {
  const { byIndex } = getGraphLookups(graph);
  const edges = new Map<string, RelationChange>();
  for (const edge of graph.edges) {
    if (edges.size % 256 === 0) yield;
    const source = byIndex.get(edge.source)!.id;
    const target = byIndex.get(edge.target)!.id;
    const kind = edge.kind;
    edges.set(JSON.stringify([source, target, kind]), {
      source,
      target,
      kind,
      before: edge.weight,
      after: 0,
    });
  }
  return edges;
}

/** Diff projected relationships before display-only isolation. A later step
 * may remove a previous isolate or reveal an alternative mention, so the net
 * comparison always inspects endpoints directly instead of summing steps. */
export function* compareImpact(
  data: GraphDataset,
  before: CurrentGraph,
  after: CurrentGraph,
  display: ImpactDisplay,
) {
  const documents: string[] = [],
    blocks: string[] = [],
    removedIds: string[] = [],
    indirect: string[] = [],
    isolated: string[] = [];
  const { byId } = getGraphLookups(data);
  let work = 0;
  for (const id of before.sourceIds) {
    if (++work % 256 === 0) yield;
    if (after.sourceIds.has(id)) continue;
    const node = byId.get(id);
    if (node && isBlock(node)) (nodeType(node) === "d" ? documents : blocks).push(id);
  }
  for (const id of before.eligibleIds) {
    if (++work % 256 === 0) yield;
    if (!after.eligibleIds.has(id)) {
      removedIds.push(id);
      if (!after.excludedIds.has(id)) indirect.push(id);
    }
  }
  if (display.hideIsolated) {
    const exempt = new Set([...display.chosenIds, ...display.manualPinIds]);
    const visible = (graph: CurrentGraph) =>
      scopeGraph(graph, graph.eligibleIds, exempt, true).nodes;
    const remaining = new Set(visible(after).map((node) => node.id));
    for (const { id } of visible(before)) {
      if (++work % 256 === 0) yield;
      if (after.eligibleIds.has(id) && !remaining.has(id)) isolated.push(id);
    }
  }
  const lost: RelationChange[] = [],
    weaker: RelationChange[] = [],
    added: RelationChange[] = [];
  const previous = yield* relations(before);
  const current = yield* relations(after);
  let references = 0;
  const lostByKind = new Map<GraphEdgeKind, number>();
  for (const [key, edge] of previous) {
    if (++work % 256 === 0) yield;
    edge.after = current.get(key)?.before ?? 0;
    if (edge.before <= edge.after) continue;
    if (edge.kind === "reference") references += edge.before - edge.after;
    if (current.has(key)) weaker.push(edge);
    else {
      lost.push(edge);
      lostByKind.set(edge.kind, (lostByKind.get(edge.kind) ?? 0) + 1);
    }
  }
  for (const [key, edge] of current) {
    if (++work % 256 === 0) yield;
    if (!previous.has(key)) added.push({ ...edge, before: 0, after: edge.before });
  }
  return {
    documents,
    blocks,
    removedIds,
    indirect,
    isolated,
    lost,
    weaker,
    added,
    references,
    lostByKind,
  };
}
