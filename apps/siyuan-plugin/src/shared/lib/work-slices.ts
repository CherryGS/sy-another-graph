const BUDGET_MS = 4;

function timeBudget(signal: AbortSignal) {
  signal.throwIfAborted();
  let deadline = performance.now() + BUDGET_MS;
  async function pause() {
    const { scheduler } = globalThis as typeof globalThis & {
      scheduler?: { yield?: () => Promise<void> };
    };
    if (scheduler?.yield) await scheduler.yield();
    else await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
    deadline = performance.now() + BUDGET_MS;
  }
  return () => (performance.now() >= deadline ? pause() : undefined);
}

/** Advance a pure computation at its checkpoints, keeping partial state private. */
export async function runSliced<T>(steps: Generator<void, T>, signal: AbortSignal): Promise<T> {
  const checkpoint = timeBudget(signal);
  for (;;) {
    signal.throwIfAborted();
    const step = steps.next();
    if (step.done) {
      signal.throwIfAborted();
      return step.value;
    }
    const pending = checkpoint();
    if (pending) await pending;
  }
}

/** Share a deadline across sequential passes. Only yield when real work consumes the budget. */
export function workSlices(signal: AbortSignal) {
  const checkpoint = timeBudget(signal);
  return async (length: number, visit: (index: number) => void, interval = 256) => {
    signal.throwIfAborted();
    for (let start = 0; start < length; start += interval) {
      const pending = checkpoint();
      if (pending) await pending;
      const end = Math.min(length, start + interval);
      for (let i = start; i < end; i++) visit(i);
    }
    signal.throwIfAborted();
  };
}
