import type { AsyncPointGeometry, Dimensions } from "./geometry";

interface Capture {
  dimensions: Dimensions;
  controller: AbortController;
  subscribers: Set<(positions?: Float32Array, failure?: unknown) => void>;
  retry?: number;
}

function cancelled() {
  return new DOMException("Overlay coordinates invalidated", "AbortError");
}

/** One owner per renderer. Cosmos shares a GPU capture but copies its output
 * per caller. Our overlays only read the returned coordinates, so they can
 * also share that array. Never retain a completed frame for the next read. */
export function overlayGeometry(graph: AsyncPointGeometry, container?: HTMLElement) {
  let pending: Capture | undefined;
  let disposed = false;

  function finish(job: Capture, positions?: Float32Array, failure?: unknown) {
    if (pending !== job) return;
    pending = undefined;
    if (job.retry !== undefined) cancelAnimationFrame(job.retry);
    for (const notify of job.subscribers) notify(positions, failure);
    job.subscribers.clear();
  }

  function invalidate() {
    if (!pending) return;
    pending.controller.abort();
    finish(pending, undefined, cancelled());
  }

  async function read(job: Capture) {
    if (pending !== job) return;
    if (job.dimensions !== (graph.is3D ? 3 : 2)) {
      invalidate();
      return;
    }
    try {
      const positions = await graph.getPointPositionsAsync({
        dimensions: job.dimensions,
        signal: job.controller.signal,
      });
      if (pending !== job) return;
      if (job.dimensions !== (graph.is3D ? 3 : 2)) finish(job, undefined, cancelled());
      else finish(job, positions);
    } catch (failure) {
      if (pending !== job) return;
      // Paused layouts may never tick again. Give a transient failure one
      // more frame. Each overlay already bounds its own upload-abort retries.
      if (job.retry === undefined && !(failure instanceof Error && failure.name === "AbortError")) {
        job.retry = requestAnimationFrame(() => void read(job));
      } else finish(job, undefined, failure);
    }
  }

  const getPointPositionsAsync: AsyncPointGeometry["getPointPositionsAsync"] = ({
    dimensions = 2,
    signal,
  } = {}) => {
    if (disposed || signal?.aborted || dimensions !== (graph.is3D ? 3 : 2))
      return Promise.reject(cancelled());
    if (pending && pending.dimensions !== dimensions) invalidate();
    const start = !pending;
    const job: Capture = (pending ??= {
      dimensions,
      controller: new AbortController(),
      subscribers: new Set(),
    });
    return new Promise<Float32Array>((resolve, reject) => {
      const notify = (positions?: Float32Array, failure?: unknown) => {
        signal?.removeEventListener("abort", abort);
        if (positions) resolve(positions);
        else reject(failure);
      };
      const abort = () => {
        job.subscribers.delete(notify);
        reject(cancelled());
        if (!job.subscribers.size && pending === job) invalidate();
      };
      job.subscribers.add(notify);
      signal?.addEventListener("abort", abort, { once: true });
      if (start) void read(job);
    });
  };

  return {
    get aspect() {
      return container?.clientHeight && container.clientWidth
        ? container.clientWidth / container.clientHeight
        : undefined;
    },
    get is3D() {
      return graph.is3D;
    },
    getPointPositionsAsync,
    spaceToScreenPosition: graph.spaceToScreenPosition.bind(graph),
    getPointScreenRadiusByIndex: graph.getPointScreenRadiusByIndex.bind(graph),
    invalidate,
    dispose() {
      disposed = true;
      invalidate();
    },
  };
}
