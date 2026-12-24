import type { GraphDirection, GraphEngine, Neighborhood } from "./graph-engine";
import { LatestQuery } from "./latest-query";

/** Request ownership also changes inside one topology revision. */
export class ExplorationRequest {
  private sequence = 0;
  private neighbors = new LatestQuery<Neighborhood>();
  private paths = new LatestQuery<Uint32Array>();

  get currentToken() {
    return this.sequence;
  }

  cancel() {
    this.sequence++;
    this.neighbors.cancel();
    this.paths.cancel();
  }

  async neighborhood(
    engine: GraphEngine,
    seeds: number[],
    direction: GraphDirection,
    depth: number,
  ) {
    const request = ++this.sequence;
    try {
      this.paths.cancel();
      const result = await this.neighbors.run(engine, () =>
        engine.neighborhood(seeds, direction, depth, Math.max(10_000, seeds.length)),
      );
      return request === this.sequence ? result : null;
    } catch (failure) {
      if (request === this.sequence) throw failure;
      return null;
    }
  }

  async path(engine: GraphEngine, source: number, target: number, direction: GraphDirection) {
    const request = ++this.sequence;
    try {
      this.neighbors.cancel();
      const result = await this.paths.run(engine, () =>
        engine.shortestPath(source, target, direction),
      );
      return request === this.sequence ? result : null;
    } catch (failure) {
      if (request === this.sequence) throw failure;
      return null;
    }
  }
}
