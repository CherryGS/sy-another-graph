import type { GraphQueries } from "./engine-session";

/** A running WASM call cannot be interrupted. Keep only the newest waiting call per consumer. */
export class LatestQuery<T> {
  private running: GraphQueries | null = null;
  private revision = 0;
  private waiting: { start: () => void; cancel: () => void } | null = null;

  cancel() {
    this.revision++;
    this.waiting?.cancel();
    this.waiting = null;
  }

  run(engine: GraphQueries, query: (current: () => boolean) => Promise<T>): Promise<T | null> {
    this.cancel();
    const revision = this.revision;
    const start = () => this.execute(engine, () => query(() => this.revision === revision));
    if (this.running !== engine) return start();
    return new Promise((resolve) => {
      this.waiting = {
        start: () => resolve(start()),
        cancel: () => resolve(null),
      };
    });
  }

  private async execute(engine: GraphQueries, query: () => Promise<T>) {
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
