import type { GraphEdge } from "../../core/graph/types";

/** Counts displayed directed relations, not occurrences or keyword matches. */
export function mentionRelationImpact(before: readonly GraphEdge[], after: readonly GraphEdge[]) {
  const previous = indexRelations(before);
  const current = indexRelations(after);
  const removed: GraphEdge[] = [];
  const added: GraphEdge[] = [];
  for (const [key, edge] of previous) if (!current.has(key)) removed.push(edge);
  for (const [key, edge] of current) if (!previous.has(key)) added.push(edge);
  return { removed, added };
}

function indexRelations(edges: readonly GraphEdge[]) {
  const index = new Map<string, GraphEdge>();
  for (const edge of edges) index.set(`${edge.source}:${edge.target}`, edge);
  return index;
}
