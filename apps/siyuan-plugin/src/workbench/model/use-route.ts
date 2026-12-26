import { useEffect, useMemo, useState } from "react";
import { ExplorationRequest } from "../../application/sessions/exploration-request";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import { message, failureOf, type Failure } from "../../core/diagnostics/message";
import type { LoadedGraphEngine } from "./use-graph-engine";
import type { CurrentGraph } from "../../core/scope/graph-model";
import { getGraphLookups } from "../../core/graph/graph-lookups";

export function pathTargets(graph: CurrentGraph, input: string) {
  const exact = getGraphLookups(graph).byId.get(input);
  return exact ? [exact] : graph.nodes.filter((node) => node.label === input);
}

interface RouteIntent {
  from: string;
  to: string;
}

/** Route ownership is independent of the chosen set, inspection and neighborhood depth. */
export function useRoute(
  loaded: LoadedGraphEngine | null,
  direction: GraphDirection,
  report: (failure: Failure) => void,
) {
  const [intent, setIntent] = useState<RouteIntent | null>(null);
  const [request] = useState(() => new ExplorationRequest());
  const query = useMemo(
    () => (intent && loaded ? { intent, loaded, direction } : null),
    [intent, loaded, direction],
  );
  const [result, setResult] = useState<{ query: typeof query; ids: string[] | null } | null>(null);
  if (result && result.query !== query) setResult(null);
  useEffect(() => {
    if (!query) return;
    const { engine, topology, graph } = query.loaded;
    const { from, to } = query.intent;
    const a = topology.idToDense.get(from);
    const b = topology.idToDense.get(to);
    let active = true;
    async function run() {
      try {
        const path =
          a === undefined || b === undefined ? [] : await request.path(engine, a, b, direction);
        if (!active || !path) return;
        if (!path.length) {
          report(message("text.noPathExistsUnderTheCurrentRelationshipSettings"));
          setIntent(null);
          return;
        }
        setResult({ query, ids: Array.from(path, (index) => graph.nodes[index].id) });
      } catch (error) {
        if (!active) return;
        report(failureOf(error));
        setResult({ query, ids: null });
      }
    }
    void run();
    return () => {
      active = false;
      request.cancel();
    };
  }, [query, direction, request, report]);
  return {
    ids: query && result?.query === query ? result.ids : null,
    pending: !!query && result?.query !== query,
    retry:
      query && result?.query === query && result.ids === null
        ? () => setIntent((current) => (current === query.intent ? { ...current } : current))
        : undefined,
    setIntent,
  };
}
