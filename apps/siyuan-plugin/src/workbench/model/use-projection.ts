import { useEffect, useMemo, useState } from "react";
import { failureOf, type Failure } from "../../core/diagnostics/message";
import type { GraphLike } from "../../core/graph/graph-lookups";
import { projectGraph, projectionSteps, type CurrentGraph } from "../../core/scope/graph-model";
import type { GraphProjectionRules } from "../../core/scope/rules";
import { runSliced } from "../../shared/lib/work-slices";

// Avoid a separate pending render for small graphs. Large projections publish
// one complete result, and never expose old scope facts during a replacement.
const SYNC_LIMIT = 8192;

export function useProjection(
  facts: GraphLike | null,
  rules: GraphProjectionRules,
  searchIds: ReadonlySet<string> | undefined,
  excludedIds: ReadonlySet<string> | null,
) {
  const [retry, setRetry] = useState(0);
  const input = useMemo(() => {
    if (!facts || !excludedIds) return null;
    const graph =
      facts.nodes.length + facts.edges.length <= SYNC_LIMIT
        ? projectGraph(facts, rules, searchIds, excludedIds)
        : null;
    return { facts, rules, searchIds, excludedIds, graph, retry };
  }, [facts, rules, searchIds, excludedIds, retry]);
  const [result, setResult] = useState<{
    input: typeof input;
    graph: CurrentGraph | null;
    error?: Failure;
  } | null>(null);
  if (result && result.input !== input) setResult(null);
  useEffect(() => {
    if (!input || input.graph) return;
    const controller = new AbortController();
    const { signal } = controller;
    const steps = projectionSteps(input.facts, input.rules, input.searchIds, input.excludedIds);
    void runSliced(steps, signal).then(
      (graph) => {
        if (!signal.aborted) setResult({ input, graph });
      },
      (error) => {
        if (!signal.aborted) setResult({ input, graph: null, error: failureOf(error) });
      },
    );
    return () => controller.abort();
  }, [input]);
  const current = result?.input === input ? result : null;
  return {
    graph: input?.graph ?? current?.graph ?? null,
    pending: !!input && !input.graph && !current,
    error: current?.error,
    retry: () => setRetry((v) => v + 1),
  };
}
