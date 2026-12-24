import { EngineInterrupted, type GraphEngine } from "./graph-engine";

/** One immutable numeric topology per session. All consumers share a single
 * replacement load, and only a successful operation ends a recovery episode. */
export function engineSession(
  create: () => GraphEngine,
  nodes: number,
  endpoints: Uint32Array,
  onFailure: (error: unknown) => void,
) {
  let engine: GraphEngine | undefined;
  let recovery: Promise<void> | undefined;
  let closed = false;
  let outstanding = 0;

  function dispose() {
    closed = true;
    engine?.dispose();
    engine = undefined;
  }

  function fail(error: unknown): never {
    if (!closed) {
      dispose();
      onFailure(error);
    }
    throw error;
  }

  async function start() {
    engine?.dispose();
    engine = create();
    await engine.load(nodes, endpoints);
  }

  function recover() {
    return (recovery ??= start().catch(fail));
  }

  async function initialize() {
    try {
      await start();
    } catch (error) {
      if (closed || !(error instanceof EngineInterrupted)) return fail(error);
      await recover();
      recovery = undefined;
    }
  }

  async function execute<T>(
    run: (worker: GraphEngine) => Promise<T>,
    current?: () => boolean,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const rebuilding = recovery;
      if (rebuilding) await rebuilding;
      if (closed || !engine || current?.() === false)
        throw new DOMException("Query cancelled", "AbortError");
      const owner = engine;
      try {
        const result = await run(owner);
        if (engine === owner) recovery = undefined;
        return result;
      } catch (error) {
        if (closed || !(error instanceof EngineInterrupted)) throw error;
        // Another caller may have started the replacement for this same crash.
        if (owner !== engine && !attempt) continue;
        if (attempt || rebuilding) return fail(error);
        await recover();
      }
    }
  }

  async function query<T>(run: (worker: GraphEngine) => Promise<T>, current?: () => boolean) {
    outstanding++;
    try {
      return await execute(run, current);
    } finally {
      outstanding--;
    }
  }

  const queries: GraphQueries = {
    neighborhood: (seeds, direction, depth, limit, current) =>
      query((e) => e.neighborhood(seeds, direction, depth, limit), current),
    shortestPath: (source, target, direction, current) =>
      query((e) => e.shortestPath(source, target, direction), current),
    distances: (seeds, direction, current) => query((e) => e.distances(seeds, direction), current),
  };
  return { initialize, queries, dispose, idle: () => !closed && !recovery && !outstanding };
}

export type GraphQueries = Pick<GraphEngine, "neighborhood" | "shortestPath" | "distances">;
