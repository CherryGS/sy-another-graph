import { getGraphLookups } from "../../core/graph/graph-lookups";
import type { GraphDataset, GraphEdgeKind } from "../../core/graph/types";
import {
  isBlock,
  nodeType,
  projectionSteps,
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

export function emptyImpact() {
  return {
    documents: [] as string[],
    blocks: [] as string[],
    removedIds: [] as string[],
    indirect: [] as string[],
    isolated: [] as string[],
    lost: [] as RelationChange[],
    weaker: [] as RelationChange[],
    added: [] as RelationChange[],
    references: 0,
    lostByKind: new Map<GraphEdgeKind, number>(),
  };
}

// Handles can be sparse or reassigned across revisions. Reuse the baseline
// positions for a subset, falling back to persistent IDs on the first mismatch.
function* endpointPositions(before: CurrentGraph, after: CurrentGraph) {
  const ids: string[] = [];
  const previous = new Map<number, number>();
  let work = 0;
  for (const node of before.nodes) {
    if (++work % 256 === 0) yield;
    previous.set(node.index, ids.length);
    ids.push(node.id);
  }
  for (const node of after.nodes) {
    if (++work % 256 === 0) yield;
    const position = previous.get(node.index);
    if (position !== undefined && ids[position] === node.id) continue;
    const byId = new Map<string, number>();
    for (let i = 0; i < ids.length; i++) {
      if (++work % 256 === 0) yield;
      byId.set(ids[i], i);
    }
    const current = new Map<number, number>();
    for (const { index, id } of after.nodes) {
      if (++work % 256 === 0) yield;
      const existing = byId.get(id);
      current.set(index, existing ?? ids.length);
      if (existing === undefined) ids.push(id);
    }
    return { ids, previous, current };
  }
  return { ids, previous, current: previous };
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
  const result = emptyImpact();
  if (before === after) return result;
  const { documents, blocks, removedIds, indirect, isolated, lost, weaker, added, lostByKind } =
    result;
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
  const { ids, previous, current } = yield* endpointPositions(before, after);
  const numeric = Number.isSafeInteger(ids.length * ids.length);
  const key = (from: number, to: number) => (numeric ? from * ids.length + to : `${from}:${to}`);
  // Projection groups each directed pair once per kind. Index only the
  // after edges and emit changes in their respective projection orders.
  const pairs = new Map<GraphEdgeKind, Map<number | string, number>>();
  const matched = new Uint8Array(after.edges.length);
  const connectedBefore = display.hideIsolated ? new Uint8Array(ids.length) : undefined;
  const connectedAfter = display.hideIsolated ? new Uint8Array(ids.length) : undefined;
  for (let i = 0; i < after.edges.length; i++) {
    if (++work % 256 === 0) yield;
    const edge = after.edges[i];
    const from = current.get(edge.source)!;
    const to = current.get(edge.target)!;
    if (connectedAfter && from !== to) connectedAfter[from] = connectedAfter[to] = 1;
    let group = pairs.get(edge.kind);
    if (!group) pairs.set(edge.kind, (group = new Map()));
    group.set(key(from, to), i);
  }
  for (const edge of before.edges) {
    if (++work % 256 === 0) yield;
    const from = previous.get(edge.source)!;
    const to = previous.get(edge.target)!;
    if (connectedBefore && from !== to) connectedBefore[from] = connectedBefore[to] = 1;
    const { kind, weight } = edge;
    const index = pairs.get(kind)?.get(key(from, to));
    const remaining = index === undefined ? 0 : after.edges[index].weight;
    if (index !== undefined) matched[index] = 1;
    if (weight <= remaining) continue;
    const change = { source: ids[from], target: ids[to], kind, before: weight, after: remaining };
    if (kind === "reference") result.references += weight - remaining;
    if (index !== undefined) weaker.push(change);
    else {
      lost.push(change);
      lostByKind.set(kind, (lostByKind.get(kind) ?? 0) + 1);
    }
  }
  for (let i = 0; i < after.edges.length; i++) {
    if (++work % 256 === 0) yield;
    if (matched[i]) continue;
    const edge = after.edges[i];
    added.push({
      source: ids[current.get(edge.source)!],
      target: ids[current.get(edge.target)!],
      kind: edge.kind,
      before: 0,
      after: edge.weight,
    });
  }
  if (connectedBefore && connectedAfter) {
    const chosen = new Set(display.chosenIds);
    for (let i = 0; i < before.nodes.length; i++) {
      if (++work % 256 === 0) yield;
      if (!connectedBefore[i] || connectedAfter[i]) continue;
      const id = ids[i];
      if (after.eligibleIds.has(id) && !chosen.has(id) && !display.manualPinIds.has(id))
        isolated.push(id);
    }
  }
  return result;
}
