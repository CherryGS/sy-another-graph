import type { GraphDataset, GraphEdge } from "../../core/graph/types";
import { workSlices } from "../../shared/lib/work-slices";

// Source records are plain data. Check every field, including nested provenance
// and ordered containment paths. A matching endpoint pair alone is insufficient.
function sameFact(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameFact(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    if (left[key] === undefined && !Object.hasOwn(right, key)) return false;
    if (!sameFact(left[key], right[key])) return false;
  }
  return true;
}

function sameEdge(a: GraphEdge, b: GraphEdge) {
  if (a === b) return true;
  if (a.source !== b.source || a.target !== b.target || a.kind !== b.kind || a.weight !== b.weight)
    return false;
  // Native references and containment usually have exactly one four-field
  // provenance record. Extra fields always take the full comparison path.
  if (
    a.provenance?.length === 1 &&
    b.provenance?.length === 1 &&
    Object.keys(a).length === 5 &&
    Object.keys(b).length === 5
  ) {
    const left = a.provenance[0],
      right = b.provenance[0];
    if (Object.keys(left).length === 4 && Object.keys(right).length === 4)
      return (
        left.sourceId === right.sourceId &&
        left.targetId === right.targetId &&
        left.kind === right.kind &&
        left.weight === right.weight
      );
  }
  return sameFact(a, b);
}

/** Keep fresh read diagnostics and timestamps even if all the graph facts match. */
export async function reuseSnapshotInputs(
  previous: GraphDataset,
  next: GraphDataset,
  signal: AbortSignal,
) {
  const visit = workSlices(signal);
  async function reuse<T>(
    before: T[],
    after: T[],
    same: (left: T, right: T) => boolean = sameFact,
  ) {
    if (before === after || before.length !== after.length) return after;
    let equal = true;
    await visit(after.length, (i) => {
      if (equal && !same(before[i], after[i])) equal = false;
    });
    return equal ? before : after;
  }
  const nodes = await reuse(previous.nodes, next.nodes);
  const edges = await reuse(previous.edges, next.edges, sameEdge);
  const notebooks = await reuse(previous.notebooks, next.notebooks);
  const mentionBlocks =
    previous.mentionBlocks && next.mentionBlocks
      ? await reuse(previous.mentionBlocks, next.mentionBlocks)
      : next.mentionBlocks;
  signal.throwIfAborted();
  return { ...next, nodes, edges, notebooks, mentionBlocks };
}
