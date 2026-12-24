import { workSlices } from "../../shared/lib/work-slices";
import { message, MessageError } from "../../core/diagnostics/message";
import type { GraphLike } from "../../core/graph/graph-lookups";
import type { GraphEdge, GraphNode } from "../../core/graph/types";
import { isBlock, nodeType } from "../../core/scope/filter-types";
import type { ContentExclusionRule } from "./rules";
import type { ContentExclusionResult } from "./matcher";
import type { ContentExclusionRequest, ContentExclusionResponse } from "./protocol";
import type { ExclusionContext } from "./pipeline-model";

export const CONTENT_EXCLUSION_TIMEOUT_MS = 10_000;
export interface ContentExclusionWorker {
  postMessage(message: ContentExclusionRequest): void;
  addEventListener(type: "message" | "error" | "messageerror", listener: EventListener): void;
  removeEventListener(type: "message" | "error" | "messageerror", listener: EventListener): void;
  terminate(): void;
}

/** Keep containment and database admission independent of reference connectivity. */
export async function compactExclusionSource(
  data: GraphLike,
  signal: AbortSignal,
  context?: ExclusionContext,
): Promise<GraphLike> {
  const topology = !!context;
  const needsReferences =
    context?.pipeline.enabled.empty &&
    context.pipeline.preserveConnections &&
    context.projection.references;
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const visit = workSlices(signal);
  await visit(data.nodes.length, (i) => {
    const node = data.nodes[i];

    if (!topology && !isBlock(node)) return;
    nodes.push({
      id: node.id,
      index: node.index,
      entity: topology ? node.entity : "block",
      blockType: node.blockType,
      label: nodeType(node) === "d" ? (node.content ?? node.label) : "",
      rootId: node.rootId,
      parentId: node.parentId,
      notebook: topology ? node.notebook : "",
      path: "",
      ...(topology ? { emptyDocument: node.emptyDocument, boundBlockId: node.boundBlockId } : {}),
    });
  });
  await visit(data.edges.length, (i) => {
    const edge = data.edges[i];
    if (edge.kind === "reference" && !needsReferences) return;
    if (topology || edge.kind === "hierarchy")
      edges.push({
        source: edge.source,
        target: edge.target,
        kind: edge.kind,
        weight: topology ? edge.weight : 1,
      });
  });
  signal.throwIfAborted();
  return { nodes, edges };
}

/** One worker per request makes abort, timeout and stale-source disposal exact. */
export async function resolveContentExclusions(
  source: GraphLike,
  rules: readonly ContentExclusionRule[],
  signal: AbortSignal,
  create: () => ContentExclusionWorker,
  context?: ExclusionContext,
): Promise<ContentExclusionResult> {
  const compact = await compactExclusionSource(source, signal, context);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = create();
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", onError);
      worker.terminate();
    };
    const fail = (error: unknown) => {
      cleanup();
      reject(error);
    };
    const onAbort = () => fail(signal.reason);
    const onError: EventListener = () =>
      fail(new MessageError(message("contentExclusions.failed")));
    const onMessage: EventListener = (event) => {
      const response = (event as MessageEvent<ContentExclusionResponse>).data;
      if (response.kind === "error") fail(new MessageError(response.error));
      else {
        cleanup();
        resolve(response.result);
      }
    };
    const timer = setTimeout(
      () =>
        fail(
          new MessageError(
            message("contentExclusions.timeout", { seconds: CONTENT_EXCLUSION_TIMEOUT_MS / 1000 }),
          ),
        ),
      CONTENT_EXCLUSION_TIMEOUT_MS,
    );
    signal.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.addEventListener("messageerror", onError);
    try {
      worker.postMessage({ source: compact, rules, context });
    } catch (error) {
      fail(error);
    }
  });
}
