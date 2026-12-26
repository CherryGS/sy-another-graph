import { useEffect, useMemo, useState } from "react";
import { failureOf, type Failure } from "../../core/diagnostics/message";
import type { GraphDataset, GraphEdgeKind } from "../../core/graph/types";
import { runSliced } from "../../shared/lib/work-slices";
import {
  compareMentionScopes,
  mentionsEnabled,
  type ComparisonSettings,
} from "../mentions/compare-scopes";
import { compareImpact, emptyImpact, impactProjections, type ImpactDisplay } from "./impact";
import type { ContentExclusionResult } from "./matcher";
import type { ExclusionImpact } from "./pipeline";
import type { ExclusionContext } from "./pipeline-model";

export interface ImpactOptions extends ImpactDisplay, ComparisonSettings {
  context: ExclusionContext;
  result: ContentExclusionResult | null;
  labels: Record<GraphEdgeKind, string>;
}

async function resolveImpact(
  data: GraphDataset,
  options: ImpactOptions,
  result: ContentExclusionResult,
  step: ExclusionImpact | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const partial = !!data.warnings.length || data.skippedReferences > 0;
  // Enabled mentions still need one query to disclose errors or truncation.
  if ((step ? step.start === step.end : !result.ids.length) && !mentionsEnabled(options))
    return { details: emptyImpact(), mentionError: "", partial };
  const native = await impactProjections(data, options.context, result, step, signal);
  let mentionError: Failure = "";
  const { mode, chosenIds, excludedPhrases, excludedPatterns } = options;
  const pair = await compareMentionScopes(
    data,
    native,
    { mode, chosenIds, excludedPhrases, excludedPatterns },
    signal,
  ).catch((error: unknown) => {
    signal.throwIfAborted();
    mentionError = failureOf(error);
    return { ...native, partial: false };
  });
  const details = await runSliced(compareImpact(data, pair.before, pair.after, options), signal);
  return {
    details,
    mentionError,
    partial: pair.partial || partial,
  };
}

export function useImpact(
  open: boolean,
  data: GraphDataset | null,
  options: ImpactOptions,
  step?: ExclusionImpact,
) {
  const [retry, setRetry] = useState(0);
  const input = useMemo(
    () =>
      open && data && options.result
        ? { data, options, result: options.result, step, retry }
        : null,
    [open, data, options, step, retry],
  );
  const [snapshot, setSnapshot] = useState<{
    input: typeof input;
    value?: Awaited<ReturnType<typeof resolveImpact>>;
    error?: Failure;
  } | null>(null);
  if (snapshot && snapshot.input !== input) setSnapshot(null);
  useEffect(() => {
    if (!input) return;
    const controller = new AbortController();
    const { signal } = controller;
    void resolveImpact(input.data, input.options, input.result, input.step, signal).then(
      (value) => {
        if (!signal.aborted) setSnapshot({ input, value });
      },
      (error: unknown) => {
        if (!signal.aborted) setSnapshot({ input, error: failureOf(error) });
      },
    );
    return () => controller.abort();
  }, [input]);
  const current = snapshot?.input === input ? snapshot : null;
  return {
    ...current?.value,
    error: current?.error,
    pending: !!input && !current,
    retry: () => setRetry((v) => v + 1),
  };
}
