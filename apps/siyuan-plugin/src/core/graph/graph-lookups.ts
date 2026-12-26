import type { GraphEdge, GraphNode } from "./types";

/** Published graph arrays and the facts they contain are immutable. */
export interface GraphLike {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

interface GraphLookups {
  readonly byId: ReadonlyMap<string, GraphNode>;
  readonly byIndex: ReadonlyMap<number, GraphNode>;
  incidentEdges(index: number): readonly GraphEdge[];
}

interface NodeLookups {
  byId: ReadonlyMap<string, GraphNode>;
  byIndex: ReadonlyMap<number, GraphNode>;
}

const nodeCache = new WeakMap<readonly GraphNode[], NodeLookups>();
const edgeCache = new WeakMap<readonly GraphEdge[], ReadonlyMap<number, readonly GraphEdge[]>>();
const graphCache = new WeakMap<readonly GraphNode[], WeakMap<readonly GraphEdge[], GraphLookups>>();
const searchCache = new WeakMap<readonly GraphNode[], (string | undefined)[]>();
const NO_EDGES: readonly GraphEdge[] = Object.freeze([]);

function finish<T>(steps: Generator<void, T>): T {
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

function* nodeLookups(nodes: readonly GraphNode[]): Generator<void, NodeLookups> {
  const cached = nodeCache.get(nodes);
  if (cached) return cached;
  const byId = new Map<string, GraphNode>();
  const byIndex = new Map<number, GraphNode>();
  let processed = 0;
  for (const node of nodes) {
    if (++processed % 256 === 0) yield;
    byId.set(node.id, node);
    byIndex.set(node.index, node);
  }
  const result = nodeCache.get(nodes) ?? { byId, byIndex };
  nodeCache.set(nodes, result);
  return result;
}

function* buildIncidentIndex(edges: readonly GraphEdge[]) {
  const cached = edgeCache.get(edges);
  if (cached) return cached;
  const incident = new Map<number, GraphEdge[]>();
  const add = (index: number, edge: GraphEdge) => {
    const list = incident.get(index);
    if (list) list.push(edge);
    else incident.set(index, [edge]);
  };
  let processed = 0;
  for (const edge of edges) {
    if (++processed % 256 === 0) yield;
    add(edge.source, edge);
    // A self-reference is one incident relationship, matching the source list.
    if (edge.target !== edge.source) add(edge.target, edge);
  }
  // A synchronous reader may have finished the same immutable input during a yield.
  const result = edgeCache.get(edges) ?? incident;
  edgeCache.set(edges, result);
  return result;
}

function incidentIndex(edges: readonly GraphEdge[]) {
  return edgeCache.get(edges) ?? finish(buildIncidentIndex(edges));
}

/** Warm interaction indexes during cancellable graph preparation. Other consumers
 * retain lazy incident lookup and share the same completed immutable indexes. */
export function* graphLookupSteps(graph: GraphLike) {
  yield* nodeLookups(graph.nodes);
  yield* buildIncidentIndex(graph.edges);
  return getGraphLookups(graph);
}

/** Reuse node and edge indexes even when a caller constructs a new wrapper. */
export function getGraphLookups(graph: GraphLike): GraphLookups {
  let byEdges = graphCache.get(graph.nodes);
  if (!byEdges) {
    byEdges = new WeakMap();
    graphCache.set(graph.nodes, byEdges);
  }
  const cached = byEdges.get(graph.edges);
  if (cached) return cached;
  const nodes = nodeCache.get(graph.nodes) ?? finish(nodeLookups(graph.nodes));
  const edges = graph.edges;
  const result: GraphLookups = {
    ...nodes,
    // Most readers need only a node. Build the O(E) incident index on first use.
    incidentEdges: (index) => incidentIndex(edges).get(index) ?? NO_EDGES,
  };
  byEdges.set(edges, result);
  return result;
}

/** The pair is unordered, each returned relationship retains its original direction. */
export function pairEdges(graph: Pick<GraphLike, "edges">, a: number, b: number) {
  const index = incidentIndex(graph.edges);
  const left = index.get(a) ?? NO_EDGES;
  const right = index.get(b) ?? NO_EDGES;
  return (left.length <= right.length ? left : right).filter(
    (edge) => (edge.source === a && edge.target === b) || (edge.source === b && edge.target === a),
  );
}

/** Match titles and IDs in source order; callers may request a bounded subset. */
export function searchGraphNodes(
  graph: Pick<GraphLike, "nodes">,
  query: string,
  limit = Number.MAX_SAFE_INTEGER,
): GraphNode[] {
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new RangeError("Search limit must be a non-negative safe integer");
  const needle = query.trim().toLocaleLowerCase();
  if (!needle || limit === 0) return [];
  let labels = searchCache.get(graph.nodes);
  if (!labels) {
    labels = [];
    searchCache.set(graph.nodes, labels);
  }
  const result: GraphNode[] = [];
  for (let index = 0; index < graph.nodes.length; index++) {
    const node = graph.nodes[index];
    const label = (labels[index] ??= node.label.toLocaleLowerCase());
    // IDs intentionally keep their original case-sensitive includes semantics.
    if (!label.includes(needle) && !node.id.includes(needle)) continue;
    result.push(node);
    if (result.length === limit) break;
  }
  return result;
}
