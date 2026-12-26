import { getGraphLookups, type GraphLike } from "../../core/graph/graph-lookups";
import { isBlock, type CurrentGraph } from "../../core/scope/graph-model";
import type { GraphEdge } from "../../core/graph/types";
import type { MentionScope } from "./types";

/** Only actual eligible sources enter matching; display-only document
 * representatives never import their outside body or names into the scope. */
export function mentionScope(data: GraphLike, graph: CurrentGraph): MentionScope {
  const sources = getGraphLookups(data).byId;
  const visible = getGraphLookups(graph).byId;
  const entries: MentionScope["entries"] = [];
  for (const id of graph.sourceIds) {
    const source = sources.get(id);
    const representative = graph.representatives.get(id);
    const node = representative ? visible.get(representative) : undefined;
    if (source && isBlock(source) && node)
      entries.push({ id, displayId: node.id, index: node.index });
  }
  const explicitPairs: [number, number][] = [];
  for (const edge of graph.edges)
    if (edge.kind === "reference") explicitPairs.push([edge.source, edge.target]);
  return { entries, explicitPairs };
}

/** Attach derived edges after scope/projection, without changing eligible nodes. */
export function withMentionEdges(base: CurrentGraph, mentions: readonly GraphEdge[]): CurrentGraph {
  if (!mentions.length) return base;
  const nodes = getGraphLookups(base).byIndex;
  const valid = mentions.filter(
    (edge) =>
      edge.kind === "text-mention" &&
      nodes.has(edge.source) &&
      nodes.has(edge.target) &&
      !!edge.provenance?.length &&
      edge.provenance.every(
        (item) => base.sourceIds.has(item.sourceId) && base.sourceIds.has(item.targetId),
      ),
  );
  if (!valid.length) return base;
  return { ...base, edges: [...base.edges, ...valid] };
}
