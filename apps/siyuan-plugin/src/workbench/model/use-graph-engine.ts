import { failureOf, type Failure } from "../../core/diagnostics/message";
import { userMessage } from "../presentation/errors";
import { useLocale } from "../../shared/i18n/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { engineSession, type GraphQueries } from "../../application/sessions/engine-session";
import { useWorkbenchServices } from "./services";
import {
  matchesNumericTopology,
  numericTopology,
  type CurrentGraph,
} from "../../core/scope/graph-model";

export interface LoadedGraphEngine {
  graph: CurrentGraph;
  engine: GraphQueries;
  topology: ReturnType<typeof numericTopology>;
}

export function useGraphEngine(
  graph: CurrentGraph | null,
  reportError: (message: Failure) => void,
  awaitingProjection = false,
) {
  useLocale();
  const { createEngine } = useWorkbenchServices();
  const [retry, setRetry] = useState(0);
  const [binding, setBinding] = useState(() => ({
    graph,
    topology: graph && numericTopology(graph),
  }));
  const { topology } = binding;
  const input = useMemo(() => ({ topology, retry }), [topology, retry]);
  const [state, setState] = useState<{
    input: typeof input;
    engine?: GraphQueries;
    idle?: () => boolean;
    failure?: Failure;
  }>({ input });
  if (binding.graph !== graph || (!graph && topology && !awaitingProjection)) {
    // Keep only idle topology while a projection is pending. A null graph
    // hides the engine from consumers until the new mapping has been checked.
    const reusable =
      topology &&
      state.input === input &&
      state.idle?.() &&
      (graph ? matchesNumericTopology(graph, topology) : awaitingProjection);
    setBinding({ graph, topology: reusable ? topology : graph && numericTopology(graph) });
  }
  if (state.input !== input) setState({ input });
  const current = useRef<LoadedGraphEngine | null>(null);
  const loaded = useMemo(() => {
    if (!graph || !topology || state.input !== input || !state.engine) return null;
    return { graph, topology, engine: state.engine };
  }, [graph, topology, input, state]);
  useLayoutEffect(() => {
    current.current = loaded;
    return () => {
      current.current = null;
    };
  }, [loaded]);
  useEffect(() => {
    const { topology } = input;
    if (!topology) return;
    let active = true;
    const session = engineSession(
      createEngine,
      topology.denseToSource.length,
      topology.endpoints,
      (error) => {
        if (!active) return;
        const message = failureOf(error);
        current.current = null;
        setState({ input, failure: message });
        reportError(message);
      },
    );
    void session.initialize().then(
      () => {
        if (active) setState({ input, engine: session.queries, idle: session.idle });
      },
      () => {
        // The session reports terminal failures through the same callback as queries.
      },
    );
    return () => {
      active = false;
      session.dispose();
    };
  }, [input, reportError, createEngine]);
  return {
    loaded,
    current,
    loading: graph !== null && !loaded && state.failure === undefined,
    error: state.failure !== undefined ? userMessage(state.failure) : "",
    retry: () => setRetry((value) => value + 1),
  };
}
