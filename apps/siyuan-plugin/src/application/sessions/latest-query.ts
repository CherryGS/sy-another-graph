import type { GraphEngine } from "./graph-engine";

/** A running WASM call cannot be interrupted. Keep only the newest waiting call per consumer. */
export class LatestQuery<T> {
  private running: GraphEngine | null = null;
  private waiting: { start: () => void; cancel: () => void } | null = null;

  cancel() {
    this.waiting?.cancel();
    this.waiting = null;
  }

  run(engine: GraphEngine, query: () => Promise<T>): Promise<T | null> {
    this.cancel();
    if (this.running !== engine) return this.execute(engine, query);
    return new Promise((resolve) => {
      this.waiting = {
        start: () => resolve(this.execute(engine, query)),
        cancel: () => resolve(null),
      };
    });
  }

  private async execute(engine: GraphEngine, query: () => Promise<T>) {
    this.running = engine;
    try {
      return await query();
    } finally {
      if (this.running === engine) {
        this.running = null;
        const next = this.waiting;
        this.waiting = null;
        next?.start();
      }
    }
  }
}
