import { message as msg, MessageError } from "../diagnostics/message";
import type { GraphDataset, GraphEdge, GraphNode, GraphProvenance } from "../graph/types";
import type { GraphProjectionRules } from "./rules";
import { getGraphLookups, type GraphLike } from "../graph/graph-lookups";
import { isBlock, nodeType } from "./filter-types";
import { displayRepresentative, rememberProjection, sourceRejection } from "./source-eligibility";

export { isBlock, nodeType } from "./filter-types";

export interface GraphView {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface CurrentGraph extends GraphView {
  /** Original sources allowed before type projection; excludes display-only representatives. */
  sourceIds: ReadonlySet<string>;
  /** Source-to-display mapping, plus selectable document representatives. */
  representatives: Map<string, string>;
  /** Visible identities; hidden source blocks cannot remain chosen. */
  eligibleIds: ReadonlySet<string>;
  excludedIds: Set<string>;
}

const CHECKPOINT_INTERVAL = 256;

// The Worker consumes all batches immediately. The workbench can yield between
// them without exposing partially built indexes or graph facts.
function finish<T>(steps: Generator<void, T>): T {
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

function* sourceParents(data: GraphLike, byIndex: ReadonlyMap<number, GraphNode>) {
  let work = 0;
  const parents = new Map<string, string>();
  for (const node of data.nodes) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (isBlock(node) && node.parentId && node.parentId !== node.id)
      parents.set(node.id, node.parentId);
  }
  for (const edge of data.edges) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (edge.kind !== "hierarchy") continue;
    const source = byIndex.get(edge.source);
    const target = byIndex.get(edge.target);
    if (source && target && source.id !== target.id && !parents.has(target.id))
      parents.set(target.id, source.id);
  }
  for (const node of data.nodes) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (isBlock(node) && !parents.has(node.id) && node.rootId && node.rootId !== node.id)
      parents.set(node.id, node.rootId);
  }
  return parents;
}

interface ContainmentIndex {
  byId: ReadonlyMap<string, GraphNode>;
  parents: Map<string, string>;
  children: Map<string, string[]>;
}

const containmentCache = new WeakMap<
  readonly GraphNode[],
  WeakMap<readonly GraphEdge[], ContainmentIndex>
>();

function containmentIndex(data: GraphLike): ContainmentIndex {
  return finish(containmentSteps(data));
}

function* containmentSteps(data: GraphLike): Generator<void, ContainmentIndex> {
  let work = 0;
  let byEdges = containmentCache.get(data.nodes);
  if (!byEdges) {
    byEdges = new WeakMap();
    containmentCache.set(data.nodes, byEdges);
  }
  const cached = byEdges.get(data.edges);
  if (cached) return cached;
  const { byId, byIndex } = getGraphLookups(data);
  const parents = yield* sourceParents(data, byIndex);
  const children = new Map<string, string[]>();
  for (const [child, parent] of parents) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    const siblings = children.get(parent) ?? [];
    siblings.push(child);
    children.set(parent, siblings);
  }
  const result = { byId, parents, children };
  byEdges.set(data.edges, result);
  return result;
}

function expandContainment(
  index: ContainmentIndex,
  rootIds: readonly string[],
  includeChildDocuments: boolean,
) {
  return finish(expandSteps(index, rootIds, includeChildDocuments));
}

function* expandSteps(
  { byId, children }: ContainmentIndex,
  rootIds: readonly string[],
  includeChildDocuments: boolean,
): Generator<void, Set<string>> {
  let work = 0;
  const found = new Set<string>();
  const queue: string[] = [];
  for (const rootId of rootIds) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    const root = byId.get(rootId);
    if (!root || !isBlock(root) || found.has(rootId)) continue;
    found.add(rootId);
    queue.push(rootId);
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    for (const child of children.get(queue[cursor]) ?? []) {
      if (++work % CHECKPOINT_INTERVAL === 0) yield;
      if (found.has(child)) continue;
      const node = byId.get(child);
      if (!node || (!includeChildDocuments && nodeType(node) === "d")) continue;
      found.add(child);
      queue.push(child);
    }
  }
  return found;
}

/** Containment is independent of whether virtual containment edges are enabled. */
export function containedIds(
  data: GraphLike,
  rootId: string,
  includeChildDocuments = true,
): Set<string> {
  return expandContainment(containmentIndex(data), [rootId], includeChildDocuments);
}

/** Resolve native subtrees together, including document blocks with missing parents. */
export function containedSubtreeIds(data: GraphLike, rootIds: readonly string[]): Set<string> {
  return excludedContentIds(data, rootIds, []);
}

/** Resolve all roots together, including the document's own blocks while
 * stopping at child documents when requested. Shared by application and preview. */
export function excludedContentIds(
  data: GraphLike,
  subtreeRoots: readonly string[],
  documentRoots: readonly string[],
): Set<string> {
  if (!subtreeRoots.length && !documentRoots.length) return new Set();
  const containment = containmentIndex(data);
  const excluded = expandContainment(containment, subtreeRoots, true);
  for (const id of expandContainment(containment, documentRoots, false)) excluded.add(id);
  // Native root identity also covers blocks whose indexed parent is missing.
  const documents = new Set(
    [...excluded].filter((id) => {
      const node = containment.byId.get(id);
      return node && nodeType(node) === "d";
    }),
  );
  for (const node of data.nodes)
    if (isBlock(node) && node.rootId && documents.has(node.rootId)) excluded.add(node.id);
  return excluded;
}

/** Add the native parent chain of each search hit, including document-tree
 * parents up to the top-level document. Shared ancestors are visited once;
 * siblings, descendants and logical database entities are never expanded. */
export function searchAncestorIds(data: GraphLike, matchedIds: ReadonlySet<string>): Set<string> {
  const result = new Set<string>();
  if (!matchedIds.size) return result;
  const { byId, parents } = containmentIndex(data);
  for (let id of matchedIds) {
    while (!result.has(id)) {
      // Keep unavailable original hits so their existing diagnostic remains
      // meaningful; missing parents are not invented as placeholder nodes.
      result.add(id);
      const node = byId.get(id);
      const parentId = parents.get(id);
      const parent = parentId ? byId.get(parentId) : undefined;
      if (
        !node ||
        !isBlock(node) ||
        !parent ||
        !isBlock(parent) ||
        node.notebook !== parent.notebook
      )
        break;
      id = parent.id;
    }
  }
  return result;
}

function provenanceOf(edge: GraphEdge, byIndex: ReadonlyMap<number, GraphNode>): GraphProvenance[] {
  if (edge.provenance?.length) return edge.provenance;
  const source = byIndex.get(edge.source);
  const target = byIndex.get(edge.target);
  return source && target
    ? [
        {
          sourceId: source.id,
          targetId: target.id,
          kind: edge.kind,
          weight: edge.weight,
        },
      ]
    : [];
}

/**
 * Bound source facts before replacing hidden endpoints. A document added only
 * to represent an in-scope hidden block does not import its outside source edges.
 */
export function projectGraph<Rules extends GraphProjectionRules>(
  data: GraphLike,
  filters: Rules,
  searchIds?: ReadonlySet<string>,
  contentExclusions?: ReadonlySet<string>,
): CurrentGraph {
  return finish(projectionSteps(data, filters, searchIds, contentExclusions));
}

export function* projectionSteps(
  data: GraphLike,
  filters: GraphProjectionRules,
  searchIds?: ReadonlySet<string>,
  contentExclusions?: ReadonlySet<string>,
): Generator<void, CurrentGraph> {
  let work = 0;
  const { byId, byIndex } = getGraphLookups(data);
  const containment =
    filters.scopeId || filters.hierarchy || filters.excludeIds.length
      ? yield* containmentSteps(data)
      : null;
  const scopeIds = filters.scopeId
    ? yield* expandSteps(containment!, [filters.scopeId], filters.includeChildDocuments)
    : null;
  // All roots share one index and traversal. Overlapping exclusions visit each
  // contained identity once instead of rebuilding the graph for every root.
  const excludedIds = containment
    ? yield* expandSteps(containment, filters.excludeIds, true)
    : new Set<string>();
  for (const id of contentExclusions ?? []) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    excludedIds.add(id);
  }
  const candidates = new Set<string>();
  const boundary = {
    scopeIds,
    searchIds,
    excludedIds,
    notebook: filters.notebook,
    databases: filters.databases,
  };
  let hasMediators = false;
  for (const node of data.nodes) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (sourceRejection(node, boundary, byId)) continue;
    candidates.add(node.id);
    if (!isBlock(node)) hasMediators = true;
  }

  // Non-block mediators enter a notebook/content-filtered graph through actual
  // database connections, never through a fabricated owning document.
  if (hasMediators && (filters.notebook || excludedIds.size)) {
    const links = new Map<string, string[]>();
    for (const edge of data.edges) {
      if (++work % CHECKPOINT_INTERVAL === 0) yield;
      if (!edge.kind.startsWith("database-")) continue;
      const from = byIndex.get(edge.source)?.id;
      const to = byIndex.get(edge.target)?.id;
      if (!from || !to || !candidates.has(from) || !candidates.has(to)) continue;
      const outgoing = links.get(from) ?? [];
      outgoing.push(to);
      links.set(from, outgoing);
      const incoming = links.get(to) ?? [];
      incoming.push(from);
      links.set(to, incoming);
    }
    const reached = new Set<string>();
    const queue: string[] = [];
    for (const node of data.nodes) {
      if (++work % CHECKPOINT_INTERVAL === 0) yield;
      if (isBlock(node) && candidates.has(node.id)) {
        reached.add(node.id);
        queue.push(node.id);
      }
    }
    for (let cursor = 0; cursor < queue.length; cursor++) {
      if (++work % CHECKPOINT_INTERVAL === 0) yield;
      for (const next of links.get(queue[cursor]) ?? []) {
        if (++work % CHECKPOINT_INTERVAL === 0) yield;
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    for (const node of data.nodes) {
      if (++work % CHECKPOINT_INTERVAL === 0) yield;
      if (!isBlock(node) && !reached.has(node.id)) candidates.delete(node.id);
    }
  }

  const eligibleIds = new Set<string>();
  for (const node of data.nodes) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (!candidates.has(node.id)) continue;
    const representative = displayRepresentative(node, filters, boundary, byId);
    if (representative) eligibleIds.add(representative.id);
  }
  const visible: GraphNode[] = [];
  const representatives = new Map<string, string>();
  // Dense display positions make pair keys independent of sparse native indices.
  const positions = new Map<string, number>();
  for (const node of data.nodes) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (!eligibleIds.has(node.id)) continue;
    positions.set(node.id, visible.length);
    representatives.set(node.id, node.id);
    visible.push(node);
  }
  // Display-only representatives must not import their own out-of-scope edges.
  const endpoints = new Map<number, number>();
  for (const node of data.nodes) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (!candidates.has(node.id)) continue;
    let position = positions.get(node.id);
    if (position === undefined && isBlock(node) && node.rootId) {
      position = positions.get(node.rootId);
      if (position !== undefined) representatives.set(node.id, node.rootId);
    }
    if (position !== undefined) endpoints.set(node.index, position);
  }
  const edges: GraphEdge[] = [];
  const grouped = new Map<GraphEdge["kind"], Map<number | string, GraphEdge>>();
  const numericPairs = Number.isSafeInteger(visible.length * visible.length);
  const add = (from: number, to: number, edge: GraphEdge, provenance: GraphProvenance[]) => {
    let pairs = grouped.get(edge.kind);
    if (!pairs) grouped.set(edge.kind, (pairs = new Map()));
    const key = numericPairs ? from * visible.length + to : `${from}:${to}`;
    const previous = pairs.get(key);
    if (previous) {
      previous.weight += edge.weight;
      for (const fact of provenance) previous.provenance!.push(fact);
    } else {
      const projected = {
        source: visible[from].index,
        target: visible[to].index,
        kind: edge.kind,
        weight: edge.weight,
        provenance: [...provenance],
      };
      pairs.set(key, projected);
      edges.push(projected);
    }
  };
  for (const edge of data.edges) {
    if (++work % CHECKPOINT_INTERVAL === 0) yield;
    if (edge.kind === "hierarchy") continue;
    // Derived candidates are attached after native eligibility and projection.
    if (edge.kind === "text-mention") continue;
    if (edge.kind === "reference" ? !filters.references : !filters.databases) continue;
    const from = endpoints.get(edge.source);
    const to = endpoints.get(edge.target);
    if (from !== undefined && to !== undefined) add(from, to, edge, provenanceOf(edge, byIndex));
  }
  if (filters.hierarchy) {
    const parents = containment!.parents;
    for (const node of visible) {
      if (++work % CHECKPOINT_INTERVAL === 0) yield;
      if (!isBlock(node) || !candidates.has(node.id)) continue;
      let ancestor = parents.get(node.id);
      const visited = new Set([node.id]);
      const viaIds: string[] = [];
      while (ancestor && !visited.has(ancestor)) {
        if (++work % CHECKPOINT_INTERVAL === 0) yield;
        visited.add(ancestor);
        const parent = byId.get(ancestor);
        // Search results can omit structural containers between two hits.
        // Trace those parents as evidence without admitting their source facts;
        // explicit scope, notebook and exclusion boundaries still stop the walk.
        if (
          !parent ||
          !isBlock(parent) ||
          excludedIds.has(ancestor) ||
          (scopeIds && !scopeIds.has(ancestor)) ||
          (filters.notebook && parent.notebook !== filters.notebook)
        )
          break;
        if (candidates.has(ancestor) && eligibleIds.has(ancestor)) {
          const provenance: GraphProvenance = {
            sourceId: ancestor,
            targetId: node.id,
            kind: "hierarchy",
            weight: 1,
            ...(viaIds.length ? { viaIds: [...viaIds].reverse() } : {}),
          };
          add(
            positions.get(parent.id)!,
            positions.get(node.id)!,
            {
              source: parent.index,
              target: node.index,
              kind: "hierarchy",
              weight: 1,
            },
            [provenance],
          );
          break;
        }
        viaIds.push(ancestor);
        ancestor = parents.get(ancestor);
      }
    }
  }
  rememberProjection(candidates, data, {
    boundary,
    rules: {
      documentsOnly: filters.documentsOnly,
      hiddenTypes: filters.hiddenTypes,
      references: filters.references,
      hierarchy: filters.hierarchy,
      databases: filters.databases,
    },
  });
  return {
    nodes: visible,
    edges,
    representatives,
    eligibleIds,
    excludedIds,
    sourceIds: candidates,
  };
}

const openTargetCache = new WeakMap<
  CurrentGraph,
  {
    nodes: GraphDataset["nodes"];
    edges: GraphDataset["edges"];
    targets: Map<string, string>;
  }
>();

function currentOpenTargets(data: GraphDataset, graph: CurrentGraph): Map<string, string> {
  const cached = openTargetCache.get(graph);
  if (cached?.nodes === data.nodes && cached.edges === data.edges) return cached.targets;
  const targets = new Map<string, string>();
  const nativeSources = new Set<string>();
  const { byIndex } = getGraphLookups(data);
  for (const node of data.nodes) {
    // Type-hidden source blocks remain available through their document
    // representative. Notebook and content exclusions have no representative.
    if (isBlock(node) && graph.representatives.has(node.id) && !graph.excludedIds.has(node.id)) {
      targets.set(node.id, node.id);
      nativeSources.add(node.id);
    }
  }
  const embeddings = new Map<string, string>();
  for (const edge of data.edges) {
    if (edge.kind !== "database-embedding") continue;
    const carrier = byIndex.get(edge.source);
    const database = byIndex.get(edge.target);
    if (
      !carrier ||
      !database ||
      !isBlock(carrier) ||
      nodeType(carrier) !== "av" ||
      database.entity !== "database" ||
      !database.databaseId ||
      !targets.has(carrier.id)
    )
      continue;
    if (!embeddings.has(database.databaseId)) embeddings.set(database.databaseId, carrier.id);
  }
  for (const node of data.nodes) {
    if (isBlock(node) || !graph.representatives.has(node.id) || graph.excludedIds.has(node.id))
      continue;
    const bound =
      node.boundBlockId && nativeSources.has(node.boundBlockId) ? node.boundBlockId : undefined;
    const carrier = node.databaseId ? embeddings.get(node.databaseId) : undefined;
    if (bound || carrier) targets.set(node.id, bound ?? carrier!);
  }
  // Source datasets and their projections are immutable after publication.
  // Inspector cards reuse this index; obsolete graph revisions are collectible.
  openTargetCache.set(graph, { nodes: data.nodes, edges: data.edges, targets });
  return targets;
}

/** Resolve a native source context that still meets this graph's source filters. */
export function resolveOpenBlock(
  id: string,
  data: GraphDataset,
  currentGraph: CurrentGraph,
): string | null {
  const node = getGraphLookups(data).byId.get(id);
  if (!node || !currentGraph.representatives.has(id) || currentGraph.excludedIds.has(id))
    return null;
  return isBlock(node) ? id : (currentOpenTargets(data, currentGraph).get(id) ?? null);
}

export function scopeBackground(
  data: GraphDataset,
  graph: CurrentGraph,
  scopeId: string,
  includeChildDocuments: boolean,
): Set<string> {
  if (!scopeId) return new Set(graph.nodes.map((node) => node.id));
  const result = new Set<string>();
  for (const id of containedIds(data, scopeId, includeChildDocuments)) {
    const representative = graph.representatives.get(id);
    if (representative) result.add(representative);
  }
  return result;
}

/** B is the display boundary; separately computed N hops only affect highlighting. */
export function scopeGraph(
  graph: CurrentGraph,
  backgroundIds: ReadonlySet<string>,
  chosenIds: ReadonlySet<string>,
  hideIsolated: boolean,
): GraphView {
  return createViewProjector(graph).project(backgroundIds, chosenIds, hideIsolated);
}

interface GraphViewProjector {
  project(
    backgroundIds: ReadonlySet<string>,
    chosenIds: ReadonlySet<string>,
    hideIsolated: boolean,
  ): GraphView;
}

function sameSequence<T>(left: readonly T[], right: readonly T[]): boolean {
  return (
    left === right ||
    (left.length === right.length && left.every((value, index) => value === right[index]))
  );
}

/** Own one projector per immutable Q revision, never across changed source facts. */
export function createViewProjector(graph: CurrentGraph): GraphViewProjector {
  let candidates = graph.nodes;
  let edges = graph.edges;
  let connected: Set<number> | undefined;
  let loops: Set<number> | undefined;
  let previous: GraphView | undefined;
  return {
    project(backgroundIds, chosenIds, hideIsolated) {
      // B is a subset of this Q revision; the workbench shares Q's eligible IDs.
      const fullBackground = backgroundIds.size === graph.nodes.length;
      const nextCandidates = fullBackground
        ? graph.nodes
        : graph.nodes.filter((node) => backgroundIds.has(node.id));
      if (!sameSequence(nextCandidates, candidates)) {
        candidates = nextCandidates;
        if (candidates.length === graph.nodes.length) edges = graph.edges;
        else {
          const included = new Set(candidates.map((node) => node.index));
          edges = graph.edges.filter(
            (edge) => included.has(edge.source) && included.has(edge.target),
          );
        }
        connected = undefined;
      }
      let nodes = candidates;
      let displayedEdges = edges;
      if (hideIsolated) {
        if (!connected) {
          connected = new Set<number>();
          loops = undefined;
          for (const edge of edges) {
            if (edge.source === edge.target) {
              (loops ??= new Set()).add(edge.source);
              continue;
            }
            connected.add(edge.source);
            connected.add(edge.target);
          }
        }
        const hiddenLoops = new Set<number>();
        nodes = candidates.filter((node) => {
          if (connected!.has(node.index) || chosenIds.has(node.id)) return true;
          if (loops?.has(node.index)) hiddenLoops.add(node.index);
          return false;
        });
        // Only a self-loop can lose an endpoint after this visibility pass.
        if (hiddenLoops.size)
          displayedEdges =
            previous && sameSequence(previous.nodes, nodes)
              ? previous.edges
              : edges.filter((edge) => !hiddenLoops.has(edge.source));
      }
      const sameNodes = previous !== undefined && sameSequence(previous.nodes, nodes);
      const sameEdges = previous !== undefined && sameSequence(previous.edges, displayedEdges);
      if (sameNodes && sameEdges) return previous!;
      previous = {
        nodes: sameNodes ? previous!.nodes : nodes,
        edges: sameEdges ? previous!.edges : displayedEdges,
      };
      return previous;
    },
  };
}

export interface NumericTopology {
  endpoints: Uint32Array;
  denseToSource: number[];
  idToDense: Map<string, number>;
}

/** The traversal engine reads only directed endpoints. Check both ID mappings
 * before reusing its dense results against a fresh projection. */
function* matchesNumericTopology(graph: GraphView, topology: NumericTopology) {
  const { denseToSource, idToDense, endpoints } = topology;
  if (graph.nodes.length !== denseToSource.length || graph.edges.length * 2 !== endpoints.length)
    return false;
  for (let i = 0; i < graph.nodes.length; i++) {
    if (i % CHECKPOINT_INTERVAL === 0) yield;
    const node = graph.nodes[i];
    if (denseToSource[i] !== node.index || idToDense.get(node.id) !== i) return false;
  }
  for (let i = 0; i < graph.edges.length; i++) {
    if (i % CHECKPOINT_INTERVAL === 0) yield;
    const edge = graph.edges[i];
    if (
      denseToSource[endpoints[2 * i]] !== edge.source ||
      denseToSource[endpoints[2 * i + 1]] !== edge.target
    )
      return false;
  }
  return true;
}

/** Engine indices describe this projection only, independent of source indices. */
export function numericTopology(graph: GraphView, previous?: NumericTopology | null) {
  return finish(topologySteps(graph, previous));
}

export function* topologySteps(
  graph: GraphView,
  previous?: NumericTopology | null,
): Generator<void, NumericTopology> {
  if (previous && (yield* matchesNumericTopology(graph, previous))) return previous;
  const idToDense = new Map<string, number>();
  const denseToSource = new Array<number>(graph.nodes.length);
  let max = -1;
  for (let i = 0; i < graph.nodes.length; i++) {
    if (i % CHECKPOINT_INTERVAL === 0) yield;
    const { id, index } = graph.nodes[i];
    idToDense.set(id, i);
    denseToSource[i] = index;
    max = Number.isSafeInteger(index) && index >= 0 ? Math.max(max, index) : Infinity;
  }
  const endpoints = new Uint32Array(graph.edges.length * 2);
  if (!endpoints.length) return { endpoints, denseToSource, idToDense };
  // Cap the direct lookup at 48 bytes per node, including gaps in the source.
  // Zero means absent, so dense row zero is stored as one.
  const direct = max < 12 * denseToSource.length ? new Uint32Array(max + 1) : null;
  const sparse = new Map<number, number>();
  for (let i = 0; i < denseToSource.length; i++) {
    if (i % CHECKPOINT_INTERVAL === 0) yield;
    if (direct) direct[denseToSource[i]] = i + 1;
    else sparse.set(denseToSource[i], i + 1);
  }
  for (let i = 0; i < graph.edges.length; i++) {
    if (i % CHECKPOINT_INTERVAL === 0) yield;
    const edge = graph.edges[i];
    const source = direct ? direct[edge.source] : sparse.get(edge.source);
    const target = direct ? direct[edge.target] : sparse.get(edge.target);
    if (!source || !target)
      throw new MessageError(msg("text.theCurrentGraphContainsUnavailableRelationshipEndpoints"));
    endpoints[i * 2] = source - 1;
    endpoints[i * 2 + 1] = target - 1;
  }
  return { endpoints, denseToSource, idToDense };
}
