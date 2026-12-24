import { workSlices } from "../../shared/lib/work-slices";
import { getGraphLookups } from "../../core/graph/graph-lookups";
import { isBlock, nodeType, type CurrentGraph } from "../../core/scope/graph-model";
import type { GraphEdge, GraphNode } from "../../core/graph/types";
import type { DiscoveryMatch, DiscoveryRule } from "./types";

export interface ReferenceGraph {
  graph: CurrentGraph;
  documents: readonly GraphNode[];
  documentForNode: ReadonlyMap<string, number>;
  pairs: ReadonlyMap<string, readonly GraphEdge[]>;
  endpoints: Uint32Array;
}
export const referencePair = (source: number, target: number) => `${source}:${target}`;

async function sortedDocuments(graph: CurrentGraph, visit: ReturnType<typeof workSlices>) {
  let docs: GraphNode[] = [];
  await visit(graph.nodes.length, (i) => {
    const node = graph.nodes[i];
    if (isBlock(node) && nodeType(node) === "d") docs.push(node);
  });
  // Filter first so every run except the last has the same length.
  const run = 2048;
  const compare = (a: GraphNode, b: GraphNode) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (docs.length <= run) return docs.sort(compare);
  await visit(
    Math.ceil(docs.length / run),
    (i) => {
      const start = i * run;
      const sorted = docs.slice(start, start + run).sort(compare);
      for (let j = 0; j < sorted.length; j++) docs[start + j] = sorted[j];
    },
    1,
  );
  let scratch = new Array<GraphNode>(docs.length);
  for (let width = run; width < docs.length; width *= 2) {
    let left = 0,
      right = 0,
      middle = 0,
      end = 0;
    await visit(docs.length, (i) => {
      if (i === end) {
        left = i;
        middle = right = Math.min(i + width, docs.length);
        end = Math.min(i + 2 * width, docs.length);
      }
      scratch[i] =
        right === end || (left < middle && compare(docs[left], docs[right]) <= 0)
          ? docs[left++]
          : docs[right++];
    });
    [docs, scratch] = [scratch, docs];
  }
  return docs;
}

/** Consume already scoped/projected references only. Grouping never imports
 * other blocks from a document represented by a hidden in-scope source. */
export async function prepareReferences(
  graph: CurrentGraph,
  signal: AbortSignal,
): Promise<ReferenceGraph> {
  const visit = workSlices(signal);
  const documents = await sortedDocuments(graph, visit);
  const byId = new Map<string, number>();
  await visit(documents.length, (i) => byId.set(documents[i].id, i));
  const documentForNode = new Map<string, number>();
  const byIndex = new Map<number, number>();
  await visit(graph.nodes.length, (i) => {
    const node = graph.nodes[i];
    if (!isBlock(node)) return;
    const document = byId.get(nodeType(node) === "d" ? node.id : (node.rootId ?? ""));
    if (document === undefined) return;
    documentForNode.set(node.id, document);
    byIndex.set(node.index, document);
  });
  const pairs = new Map<string, GraphEdge[]>();
  const numeric = new Uint32Array(graph.edges.length * 2);
  let size = 0;
  await visit(graph.edges.length, (i) => {
    const edge = graph.edges[i];
    if (edge.kind !== "reference") return;
    const source = byIndex.get(edge.source),
      target = byIndex.get(edge.target);
    if (source === undefined || target === undefined || source === target) return;
    const key = referencePair(source, target);
    const prior = pairs.get(key);
    if (prior) prior.push(edge);
    else {
      pairs.set(key, [edge]);
      numeric[size++] = source;
      numeric[size++] = target;
    }
  });
  signal.throwIfAborted();
  return {
    graph,
    documents,
    documentForNode,
    pairs,
    endpoints: size === numeric.length ? numeric : numeric.slice(0, size),
  };
}

export function discoverySeeds(index: ReferenceGraph, chosenIds: readonly string[]) {
  const seeds = new Set<number>();
  let skipped = 0;
  for (const id of chosenIds) {
    const document = index.documentForNode.get(id);
    if (document === undefined) skipped++;
    else seeds.add(document);
  }
  return { seeds: [...seeds].sort((a, b) => a - b), skipped };
}

export function supportingEdges(
  index: ReferenceGraph,
  rule: DiscoveryRule,
  seed: number,
  candidate: number,
  support: number,
) {
  return rule === "shared-targets"
    ? [
        index.pairs.get(referencePair(seed, support)) ?? [],
        index.pairs.get(referencePair(candidate, support)) ?? [],
      ]
    : [
        index.pairs.get(referencePair(support, seed)) ?? [],
        index.pairs.get(referencePair(support, candidate)) ?? [],
      ];
}

/** Use actual displayed references as evidence, with a bounded spotlight. */
export function discoverySpotlight(
  index: ReferenceGraph,
  rule: DiscoveryRule,
  candidate: number,
  matches: readonly DiscoveryMatch[],
) {
  const ids = new Set<string>([index.documents[candidate].id]);
  const edges = new Set<GraphEdge>();
  const nodes = getGraphLookups(index.graph).byIndex;
  let omitted = false;
  for (const match of matches) {
    ids.add(index.documents[match.seed].id);
    omitted ||= match.supports.length < match.common;
    for (const support of match.supports) {
      ids.add(index.documents[support].id);
      for (const group of supportingEdges(index, rule, match.seed, candidate, support)) {
        for (const edge of group) {
          if (edges.size >= 2000) {
            omitted = true;
            break;
          }
          edges.add(edge);
          for (const endpoint of [edge.source, edge.target]) {
            const node = nodes.get(endpoint);
            if (node) ids.add(node.id);
          }
        }
      }
    }
  }
  return { ids: [...ids], edges: [...edges], omitted };
}
