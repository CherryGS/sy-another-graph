import type { GraphDirection, Neighborhood } from "./graph-engine";
import type { GraphQueries } from "./engine-session";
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
    engine: GraphQueries,
    seeds: number[],
    direction: GraphDirection,
    depth: number,
  ) {
    const request = ++this.sequence;
    try {
      this.paths.cancel();
      const result = await this.neighbors.run(engine, (current) =>
        engine.neighborhood(seeds, direction, depth, Math.max(10_000, seeds.length), current),
      );
      return request === this.sequence ? result : null;
    } catch (failure) {
      if (request === this.sequence) throw failure;
      return null;
    }
  }

  async path(engine: GraphQueries, source: number, target: number, direction: GraphDirection) {
    const request = ++this.sequence;
    try {
      this.neighbors.cancel();
      const result = await this.paths.run(engine, (current) =>
        engine.shortestPath(source, target, direction, current),
      );
      return request === this.sequence ? result : null;
    } catch (failure) {
      if (request === this.sequence) throw failure;
      return null;
    }
  }
}
