import { failureOf, type Failure } from "../../core/diagnostics/message";
import { userMessage } from "../presentation/errors";
import { useLocale } from "../../shared/i18n/react";
import { useEffect, useRef, useState } from "react";
import type { GraphEngine } from "../../application/sessions/graph-engine";
import { useWorkbenchServices } from "./services";
import { numericTopology, type CurrentGraph } from "../../core/scope/graph-model";

export interface LoadedGraphEngine {
  graph: CurrentGraph;
  engine: GraphEngine;
  topology: ReturnType<typeof numericTopology>;
}

export function useGraphEngine(
  graph: CurrentGraph | null,
  reportError: (message: Failure) => void,
) {
  useLocale();
  const { createEngine } = useWorkbenchServices();
  const [state, setState] = useState<{
    graph: CurrentGraph | null;
    loaded?: LoadedGraphEngine;
    failure?: Failure;
  }>({ graph });
  // A returning graph must load again even if the last attempt at this identity failed.
  if (state.graph !== graph) setState({ graph });
  const current = useRef<LoadedGraphEngine | null>(null);
  useEffect(() => {
    if (!graph) return;
    const engine = createEngine();
    const topology = numericTopology(graph);
    let active = true;
    current.current = null;
    void engine
      .load(graph.nodes.length, topology.endpoints)
      .then(() => {
        if (!active) return;
        const result = { graph, engine, topology };
        current.current = result;
        setState({ graph, loaded: result });
      })
      .catch((error: unknown) => {
        if (active) {
          const message = failureOf(error);
          setState({ graph, failure: message });
          reportError(message);
        }
      });
    return () => {
      active = false;
      current.current = null;
      engine.dispose();
    };
  }, [graph, reportError, createEngine]);
  return {
    loaded: state.graph === graph ? (state.loaded ?? null) : null,
    current,
    loading: graph !== null && !state.loaded && state.failure === undefined,
    error: state.failure !== undefined ? userMessage(state.failure) : "",
  };
}
