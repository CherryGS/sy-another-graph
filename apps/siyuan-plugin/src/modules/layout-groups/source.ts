import { workSlices } from "../../shared/lib/work-slices";
import type { GraphLike } from "../../core/graph/graph-lookups";
import type { GraphEdge, GraphNode } from "../../core/graph/types";
import { isBlock } from "../../core/scope/filter-types";

/** Keep native containment from the unfiltered source, without titles or note bodies. */
export async function compactSetSource(data: GraphLike, signal: AbortSignal): Promise<GraphLike> {
  const nodes: GraphNode[] = [],
    edges: GraphEdge[] = [];
  const visit = workSlices(signal);
  await visit(data.nodes.length, (i) => {
    const node = data.nodes[i];

    if (!isBlock(node)) return;
    nodes.push({
      id: node.id,
      index: node.index,
      blockType: node.blockType,
      parentId: node.parentId,
      rootId: node.rootId,
      label: "",
      notebook: "",
      path: "",
    });
  });
  await visit(data.edges.length, (i) => {
    const edge = data.edges[i];

    if (edge.kind === "hierarchy")
      edges.push({ source: edge.source, target: edge.target, kind: "hierarchy", weight: 1 });
  });
  signal.throwIfAborted();
  return { nodes, edges };
}
