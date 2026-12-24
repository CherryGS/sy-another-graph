import { failureOf, type Failure } from "../../core/diagnostics/message";
import { userMessage } from "../presentation/errors";
import { useLocale } from "../../shared/i18n/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { engineSession, type GraphQueries } from "../../application/sessions/engine-session";
import { useWorkbenchServices } from "./services";
import {
  topologySteps,
  numericTopology,
  type NumericTopology,
  type CurrentGraph,
} from "../../core/scope/graph-model";
import { runSliced } from "../../shared/lib/work-slices";

export interface LoadedGraphEngine {
  graph: CurrentGraph;
  engine: GraphQueries;
  topology: NumericTopology;
}

interface Binding {
  graph: CurrentGraph | null;
  topology: NumericTopology | null;
  pending: boolean;
  failure?: Failure;
}

function bindGraph(graph: CurrentGraph | null, previous: NumericTopology | null): Binding {
  if (!graph) return { graph, topology: previous, pending: false };
  if (graph.nodes.length + graph.edges.length > 8192)
    return { graph, topology: previous, pending: true };
  return { graph, topology: numericTopology(graph, previous), pending: false };
}

export function useGraphEngine(
  graph: CurrentGraph | null,
  reportError: (message: Failure) => void,
  awaitingProjection = false,
) {
  useLocale();
  const { createEngine } = useWorkbenchServices();
  const [retry, setRetry] = useState(0);
  const [binding, setBinding] = useState(() => bindGraph(graph, null));
  const { topology } = binding;
  const input = useMemo(() => ({ topology, retry }), [topology, retry]);
  const [state, setState] = useState<{
    input: typeof input;
    engine?: GraphQueries;
    idle?: () => boolean;
    failure?: Failure;
  }>({ input });
  if (binding.graph !== graph || (!graph && topology && !awaitingProjection)) {
    // An idle engine may wait for verification, but cannot serve queries
    // against a replacement graph while its mapping is being checked.
    const candidate =
      (graph || awaitingProjection) && state.input === input && state.idle?.() ? topology : null;
    setBinding(bindGraph(graph, candidate));
  }
  if (state.input !== input) setState({ input });
  useEffect(() => {
    const { graph, topology, pending } = binding;
    if (!pending || !graph) return;
    const controller = new AbortController();
    const { signal } = controller;
    void runSliced(topologySteps(graph, topology), signal).then(
      (result) => {
        if (!signal.aborted) setBinding({ graph, topology: result, pending: false });
      },
      (error) => {
        if (signal.aborted) return;
        const failure = failureOf(error);
        setBinding({ graph, topology: null, pending: false, failure });
        reportError(failure);
      },
    );
    return () => controller.abort();
  }, [binding, reportError]);
  const current = useRef<LoadedGraphEngine | null>(null);
  const loaded = useMemo(() => {
    if (binding.pending || !graph || !topology || state.input !== input || !state.engine)
      return null;
    return { graph, topology, engine: state.engine };
  }, [binding.pending, graph, topology, input, state]);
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
  const failure = binding.failure ?? state.failure;
  return {
    loaded,
    current,
    loading: graph !== null && !loaded && failure === undefined,
    error: failure !== undefined ? userMessage(failure) : "",
    retry: () => {
      if (binding.failure) setBinding(bindGraph(graph, null));
      else setRetry((value) => value + 1);
    },
  };
}
