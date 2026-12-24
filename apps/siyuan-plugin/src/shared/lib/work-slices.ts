const BUDGET_MS = 4;

/** Share a deadline across sequential passes. Only yield when real work consumes the budget. */
export function workSlices(signal: AbortSignal) {
  signal.throwIfAborted();
  let deadline = performance.now() + BUDGET_MS;
  return async (length: number, visit: (index: number) => void, interval = 256) => {
    signal.throwIfAborted();
    for (let start = 0; start < length; start += interval) {
      if (performance.now() >= deadline) {
        const { scheduler } = globalThis as typeof globalThis & {
          scheduler?: { yield?: () => Promise<void> };
        };
        if (scheduler?.yield) await scheduler.yield();
        else await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        deadline = performance.now() + BUDGET_MS;
      }
      const end = Math.min(length, start + interval);
      for (let i = start; i < end; i++) visit(i);
    }
    signal.throwIfAborted();
  };
}
