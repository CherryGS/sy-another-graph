export type GraphDirection = "both" | "in" | "out";
export type GraphTransport = "shared" | "transfer";

/** Only transport loss or a stalled engine warrants rebuilding the graph. */
export class EngineInterrupted extends Error {}

export interface EngineStats {
  nodes: number;
  edges: number;
  components: number;
  largestComponent: number;
  buildMs: number;
  backend: string;
  /** This describes Worker buffer transport, not multithreaded WASM. */
  transport: GraphTransport;
}

export interface Neighborhood {
  indices: Uint32Array;
  truncated: boolean;
}

export interface GraphEngine {
  load(nodeCount: number, edges: Uint32Array): Promise<EngineStats>;
  neighborhood(
    seeds: number[],
    direction: GraphDirection,
    depth: number,
    limit: number,
    current?: () => boolean,
  ): Promise<Neighborhood>;
  shortestPath(
    source: number,
    target: number,
    direction: GraphDirection,
    current?: () => boolean,
  ): Promise<Uint32Array>;
  /** Complete dense-indexed hop distances; 0xffffffff means unreachable. */
  distances(
    seeds: number[],
    direction: GraphDirection,
    current?: () => boolean,
  ): Promise<Uint32Array>;
  dispose(): void;
}
