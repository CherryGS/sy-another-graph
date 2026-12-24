import { useEffect, useMemo, useState } from "react";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import type { CurrentGraph } from "../../core/scope/graph-model";
import { failureOf, type Failure } from "../../core/diagnostics/message";
import { graphLayers, type GraphLayers } from "../../modules/layout/layers";
import type { LoadedGraphEngine } from "./use-graph-engine";
import { LatestQuery } from "../../application/sessions/latest-query";

/** Distance computation shares the revision-owned engine, never the truncated highlight result. */
export function useLayeredLayout(
  graph: CurrentGraph | null,
  loaded: LoadedGraphEngine | null,
  enabled: boolean,
  chosenIds: readonly string[],
  direction: GraphDirection,
  waiting: boolean,
  engineError = "",
) {
  const chosenKey = JSON.stringify([...chosenIds].sort());
  const [queries] = useState(() => new LatestQuery<Uint32Array>());
  const input = useMemo(
    () => ({ graph, loaded, enabled, chosenKey, direction }),
    [graph, loaded, enabled, chosenKey, direction],
  );
  const [result, setResult] = useState<{
    input: typeof input;
    layers?: GraphLayers;
    error?: Failure;
  } | null>(null);
  useEffect(() => {
    const { graph, loaded, enabled, chosenKey, direction } = input;
    if (result?.input === input) return;
    if (!enabled || !graph || !loaded || loaded.graph !== graph || waiting || chosenKey === "[]") {
      // eslint-disable-next-line react/set-state-in-effect -- Release an obsolete analysis when its source/seed request is unavailable.
      setResult(null);
      return;
    }
    let active = true;
    const seeds = (JSON.parse(chosenKey) as string[]).flatMap((id) => {
      const dense = loaded.topology.idToDense.get(id);
      return dense === undefined ? [] : [dense];
    });
    void queries
      .run(loaded.engine, (current) => loaded.engine.distances(seeds, direction, current))
      .then(
        (distances) => {
          if (active && distances) {
            try {
              setResult({ input, layers: graphLayers(graph, distances) });
            } catch (error) {
              setResult({ input, error: failureOf(error) });
            }
          }
        },
        (error: unknown) => {
          if (active) setResult({ input, error: failureOf(error) });
        },
      );
    return () => {
      active = false;
      queries.cancel();
    };
  }, [input, queries, waiting, result?.input]);
  const current = result?.input === input ? result : null;
  const requested = enabled && !!graph && chosenIds.length > 0;
  return {
    layers: current?.layers,
    error: requested && engineError ? engineError : current?.error,
    pending: requested && !current && !engineError,
  };
}
