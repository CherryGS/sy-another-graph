import { afterEach, expect, it, vi } from "vitest";
import { overlayGeometry } from "./overlay-geometry";
import type { AsyncPointGeometry } from "./geometry";

function harness() {
  const reads: {
    resolve: (positions: Float32Array) => void;
    reject: (failure: Error) => void;
    signal: AbortSignal;
  }[] = [];
  const graph = {
    is3D: false,
    zoom: 1,
    getPointPositionsAsync({ signal }: { signal: AbortSignal }) {
      return new Promise<Float32Array>((resolve, reject) =>
        reads.push({ resolve, reject, signal }),
      );
    },
    spaceToScreenPosition([x, y]: number[]) {
      return [x * this.zoom, y * this.zoom];
    },
    getPointScreenRadiusByIndex() {
      return this.zoom;
    },
  };
  const geometry = overlayGeometry(graph as unknown as AsyncPointGeometry);
  return { reads, geometry, graph };
}

afterEach(() => vi.unstubAllGlobals());

it("shares only overlapping reads and keeps current camera projection and independent cancellation", async () => {
  const { reads, geometry, graph } = harness();
  const route = new AbortController();
  const first = geometry.getPointPositionsAsync({ signal: route.signal });
  const labels = geometry.getPointPositionsAsync();
  const background = geometry.getPointPositionsAsync();
  route.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect(reads).toHaveLength(1);
  expect(reads[0].signal.aborted).toBe(false);
  const result = new Float32Array([10, 20]);
  reads[0].resolve(result);
  expect(await labels).toBe(result);
  expect(await background).toBe(result);
  graph.zoom = 3;
  expect(geometry.spaceToScreenPosition([10, 20])).toEqual([30, 60]);
  expect(geometry.getPointScreenRadiusByIndex(0)).toBe(3);
  expect(reads).toHaveLength(1);
  const last = new AbortController();
  const next = geometry.getPointPositionsAsync({ signal: last.signal });
  expect(reads).toHaveLength(2);
  last.abort();
  expect(reads[1].signal.aborted).toBe(true);
  await expect(next).rejects.toMatchObject({ name: "AbortError" });
});

it("discards late reads across replacement, dimension changes and disposal", async () => {
  const { reads, geometry, graph } = harness();
  const previous = geometry.getPointPositionsAsync();
  geometry.invalidate();
  const flat = geometry.getPointPositionsAsync();
  graph.is3D = true;
  const current = geometry.getPointPositionsAsync({ dimensions: 3 });
  reads[0].resolve(new Float32Array([1, 2]));
  reads[1].resolve(new Float32Array([3, 4]));
  await expect(previous).rejects.toMatchObject({ name: "AbortError" });
  await expect(flat).rejects.toMatchObject({ name: "AbortError" });
  const again = geometry.getPointPositionsAsync({ dimensions: 3 });
  expect(reads).toHaveLength(3);
  geometry.dispose();
  expect(reads[2].signal.aborted).toBe(true);
  await expect(current).rejects.toMatchObject({ name: "AbortError" });
  await expect(again).rejects.toMatchObject({ name: "AbortError" });
  await expect(geometry.getPointPositionsAsync({ dimensions: 3 })).rejects.toMatchObject({
    name: "AbortError",
  });
});

it("shares a single bounded retry when paused and accepts later demand after failure", async () => {
  const { reads, geometry } = harness();
  const frames: FrameRequestCallback[] = [];
  const frame = vi.fn((callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("requestAnimationFrame", frame);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const first = geometry.getPointPositionsAsync();
  reads[0].reject(new Error("busy"));
  await Promise.resolve();
  const second = geometry.getPointPositionsAsync();
  frames[0](0);
  expect(reads).toHaveLength(2);
  reads[1].reject(new Error("failed"));
  await expect(first).rejects.toThrow("failed");
  await expect(second).rejects.toThrow("failed");
  expect(frame).toHaveBeenCalledTimes(1);
  const later = geometry.getPointPositionsAsync();
  const result = new Float32Array([5, 6]);
  reads[2].resolve(result);
  expect(await later).toBe(result);
});

it("cancels queued retries before releasing the renderer", async () => {
  const { reads, geometry } = harness();
  const frame = vi.fn((_callback: FrameRequestCallback) => 7);
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", frame);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const first = geometry.getPointPositionsAsync();
  reads[0].reject(new Error("busy"));
  await Promise.resolve();
  geometry.dispose();
  expect(cancel).toHaveBeenCalledWith(7);
  frame.mock.calls[0][0](0);
  expect(reads).toHaveLength(1);
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
});
