// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CurrentGraph } from "../../core/scope/graph-model";
import { numericTopology } from "../../core/scope/graph-model";
import { EngineInterrupted } from "../../application/sessions/graph-engine";
import { useGraphEngine } from "./use-graph-engine";
import { useLayeredLayout } from "./use-layered-layout";

const createEngine = vi.hoisted(() => vi.fn());
vi.mock("./services", () => ({ useWorkbenchServices: () => ({ createEngine }) }));
afterEach(cleanup);

function graph(): CurrentGraph {
  return {
    nodes: ["a", "b", "c"].map((id, index) => ({ id, index, label: id, notebook: "", path: "" })),
    edges: [],
    eligibleIds: new Set(),
    excludedIds: new Set(),
    sourceIds: new Set(),
    representatives: new Map(),
  };
}

it("disposes replaced engines and forgets prior failures across removal and retry", async () => {
  const a = graph(),
    b = graph();
  const first = { load: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
  const failed = { load: vi.fn().mockRejectedValue(new Error("broken")), dispose: vi.fn() };
  let resolve!: () => void;
  const retry = {
    load: () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
    dispose: vi.fn(),
  };
  createEngine.mockReturnValueOnce(first).mockReturnValueOnce(failed).mockReturnValueOnce(retry);
  const report = vi.fn();
  const hook = renderHook((g: CurrentGraph | null) => useGraphEngine(g, report), {
    initialProps: a as CurrentGraph | null,
  });
  await act(async () => {});
  expect(hook.result.current.loaded?.graph).toBe(a);
  await act(async () => hook.rerender(b));
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(hook.result.current.loaded).toBeNull();
  expect(hook.result.current.error).toBe("broken");
  hook.rerender(null);
  expect(failed.dispose).toHaveBeenCalledOnce();
  hook.rerender(b);
  expect(hook.result.current).toMatchObject({ error: "", loading: true, loaded: null });
  hook.rerender(null);
  await act(async () => resolve());
  expect(hook.result.current.current.current).toBeNull();
  expect(hook.result.current.loaded).toBeNull();
  expect(report).toHaveBeenCalledOnce();
});

it("offers a manual retry with the same topology after a failed automatic replacement", async () => {
  const g = graph();
  const first = {
    load: vi.fn().mockResolvedValue({}),
    dispose: vi.fn(),
    shortestPath: vi.fn().mockRejectedValue(new EngineInterrupted("crash")),
  };
  const second = {
    load: vi.fn().mockRejectedValue(new EngineInterrupted("broken")),
    dispose: vi.fn(),
  };
  const manual = { load: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
  createEngine.mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(manual);
  const report = vi.fn();
  const hook = renderHook(() => useGraphEngine(g, report));
  await act(async () => {});
  const original = hook.result.current.loaded!;
  await act(async () => {
    await expect(original.engine.shortestPath(0, 2, "both")).rejects.toThrow("broken");
  });
  expect(hook.result.current.error).toBe("broken");
  expect(hook.result.current.current.current).toBeNull();
  expect(report).toHaveBeenCalledOnce();
  await act(async () => hook.result.current.retry());
  expect(hook.result.current.loaded?.topology).toBe(original.topology);
  expect(manual.load.mock.calls[0][1]).toBe(original.topology.endpoints);
  expect(hook.result.current.error).toBe("");
});

it("runs the latest layer request only and drops queued work on disable", async () => {
  const g = graph();
  const finish: ((value: Uint32Array) => void)[] = [];
  const distances = vi.fn(() => new Promise<Uint32Array>((resolve) => finish.push(resolve)));
  const loaded = {
    graph: g,
    topology: numericTopology(g),
    engine: {
      distances,
      load: vi.fn(),
      neighborhood: vi.fn(),
      shortestPath: vi.fn(),
      dispose: vi.fn(),
    },
  };
  const hook = renderHook(
    (seed: string) => useLayeredLayout(g, loaded, !!seed, [seed], "both", false),
    { initialProps: "a" },
  );
  hook.rerender("b");
  hook.rerender("c");
  expect(distances).toHaveBeenCalledOnce();
  await act(async () => finish[0](Uint32Array.of(0, 1, 2)));
  expect(distances).toHaveBeenLastCalledWith([2], "both", expect.any(Function));
  expect(hook.result.current.layers).toBeUndefined();
  hook.rerender("a");
  hook.rerender("");
  await act(async () => finish[1](Uint32Array.of(2, 1, 0)));
  expect(distances).toHaveBeenCalledTimes(2);
  expect(hook.result.current.pending).toBe(false);
});
