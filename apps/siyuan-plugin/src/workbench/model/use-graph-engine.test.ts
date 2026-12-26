// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CurrentGraph } from "../../core/scope/graph-model";
import { numericTopology } from "../../core/scope/graph-model";
import { EngineInterrupted } from "../../application/sessions/graph-engine";
import { useGraphEngine } from "./use-graph-engine";
import { useLayeredLayout } from "./use-layered-layout";
import { pathTargets, useRoute } from "./use-route";

const createEngine = vi.hoisted(() => vi.fn());
vi.mock("./services", () => ({ useWorkbenchServices: () => ({ createEngine }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

it("resolves exact IDs before titles and offers every exact duplicate by ID", () => {
  const g = graph();
  g.nodes[0].label = "b";
  g.nodes[1].label = "Shared";
  g.nodes[2].label = "Shared";
  expect(pathTargets(g, "b")).toEqual([g.nodes[1]]);
  expect(pathTargets(g, "Shared")).toEqual(g.nodes.slice(1));
  expect(pathTargets(g, "shared")).toEqual([]);
  expect(pathTargets(g, "c")).toEqual([g.nodes[2]]);
  const replacement = graph();
  replacement.nodes[0].label = "Shared";
  expect(pathTargets(replacement, "Shared")).toEqual([replacement.nodes[0]]);
});

it("retries failed paths with current direction and ignores a superseded retry", async () => {
  const g = graph();
  const report = vi.fn();
  let finish!: (ids: Uint32Array) => void;
  const shortestPath = vi
    .fn()
    .mockRejectedValueOnce(new Error("failed"))
    .mockImplementationOnce(
      () =>
        new Promise<Uint32Array>((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("failed again"))
    .mockResolvedValueOnce(Uint32Array.of(0, 2));
  const loaded = {
    graph: g,
    topology: numericTopology(g),
    engine: { shortestPath, neighborhood: vi.fn(), distances: vi.fn() },
  };
  const { result, rerender } = renderHook(
    (direction: "out" | "in") => useRoute(loaded, direction, report),
    { initialProps: "out" as "out" | "in" },
  );
  await act(async () => result.current.setIntent({ from: "a", to: "c" }));
  expect(result.current.pending).toBe(false);
  act(() => result.current.retry!());
  expect(result.current.pending).toBe(true);
  expect(result.current.retry).toBeUndefined();
  await act(async () => rerender("in"));
  await act(async () => finish(Uint32Array.of(0, 1, 2)));
  expect(result.current.ids).toBeNull();
  await act(async () => result.current.retry!());
  expect(shortestPath).toHaveBeenLastCalledWith(0, 2, "in", expect.any(Function));
  expect(result.current.ids).toEqual(["a", "c"]);
  expect(result.current.retry).toBeUndefined();
  expect(report).toHaveBeenCalledTimes(2);
});

it("ignores a late route from a previous graph and clears a confirmed missing endpoint", async () => {
  const g = graph(),
    replacement = graph();
  replacement.nodes.reverse();
  const report = vi.fn();
  let finish!: (value: Uint32Array) => void;
  const stale = vi.fn(
    () =>
      new Promise<Uint32Array>((resolve) => {
        finish = resolve;
      }),
  );
  const current = vi.fn().mockResolvedValue(Uint32Array.of(2, 1, 0));
  const make = (graph: CurrentGraph, shortestPath: typeof stale) => ({
    graph,
    topology: numericTopology(graph),
    engine: { neighborhood: vi.fn(), distances: vi.fn(), shortestPath },
  });
  const { result, rerender } = renderHook((input) => useRoute(input, "both", report), {
    initialProps: make(g, stale),
  });
  act(() => result.current.setIntent({ from: "a", to: "c" }));
  await act(async () => rerender(make(replacement, current)));
  expect(current).toHaveBeenCalledWith(2, 0, "both", expect.any(Function));
  expect(result.current.ids).toEqual(["a", "b", "c"]);
  await act(async () => finish(Uint32Array.of(0, 2)));
  expect(result.current.ids).toEqual(["a", "b", "c"]);
  const missing = graph();
  missing.nodes.pop();
  await act(async () => rerender(make(missing, current)));
  expect(result.current.ids).toBeNull();
  expect(report).toHaveBeenCalledOnce();
  await act(async () => rerender(make(g, current)));
  expect(current).toHaveBeenCalledOnce();
});

it("disposes replaced engines and forgets prior failures across removal and retry", async () => {
  const a = graph(),
    b = graph();
  b.nodes[0].index = 17;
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

it("reuses the idle traversal index only for identical IDs, mappings and directed endpoints", async () => {
  const initial = graph();
  initial.edges = [{ source: 0, target: 1, kind: "reference", weight: 1 }];
  const engines = Array.from({ length: 4 }, () => ({
    load: vi.fn().mockResolvedValue({}),
    dispose: vi.fn(),
  }));
  for (const engine of engines) createEngine.mockReturnValueOnce(engine);
  const report = vi.fn();
  const hook = renderHook((g: CurrentGraph) => useGraphEngine(g, report), {
    initialProps: initial,
  });
  await act(async () => {});
  const first = hook.result.current.loaded!;
  const fresh = structuredClone(initial);
  fresh.nodes[1].label = "new title";
  fresh.edges[0].weight = 4;
  fresh.edges[0].provenance = [{ kind: "reference", weight: 4, sourceId: "other", targetId: "b" }];
  await act(async () => hook.rerender(fresh));
  expect(hook.result.current.loaded?.graph).toBe(fresh);
  expect(hook.result.current.loaded?.engine).toBe(first.engine);
  expect(hook.result.current.loaded?.topology).toBe(first.topology);
  expect(engines[0].dispose).not.toHaveBeenCalled();
  const reversed = structuredClone(fresh);
  reversed.edges[0].source = 1;
  reversed.edges[0].target = 0;
  await act(async () => hook.rerender(reversed));
  expect(engines[1].load).toHaveBeenCalledWith(3, Uint32Array.of(1, 0));
  const renamed = structuredClone(reversed);
  renamed.nodes[2].id = "new-id";
  await act(async () => hook.rerender(renamed));
  expect(engines[2].load).toHaveBeenCalledOnce();
  const remapped = structuredClone(renamed);
  remapped.nodes[2].index = 37;
  await act(async () => hook.rerender(remapped));
  expect(engines[3].load).toHaveBeenCalledOnce();
});

function largeGraph() {
  const g = graph();
  g.edges = Array.from({ length: 8500 }, () => ({
    source: 0,
    target: 1,
    kind: "reference",
    weight: 1,
  }));
  return g;
}

it("hides the idle engine during verification and drops a superseded topology", async () => {
  const initial = largeGraph();
  const first = { load: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
  const second = { load: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
  createEngine.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const report = vi.fn();
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (time += 5));
  const pause = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("scheduler", { yield: pause });
  const hook = renderHook((g: CurrentGraph) => useGraphEngine(g, report), {
    initialProps: initial,
  });
  await act(async () => {});
  const original = hook.result.current.loaded!;
  expect(original.graph).toBe(initial);
  let resume!: () => void;
  pause.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resume = resolve;
      }),
  );
  const obsolete = largeGraph();
  obsolete.edges.at(-1)!.target = 2;
  hook.rerender(obsolete);
  expect(hook.result.current.current.current).toBeNull();
  expect(hook.result.current).toMatchObject({ loading: true, loaded: null });
  const fresh = largeGraph();
  fresh.nodes[0].label = "new title";
  await act(async () => hook.rerender(fresh));
  expect(hook.result.current.loaded?.engine).toBe(original.engine);
  expect(hook.result.current.loaded?.graph).toBe(fresh);
  await act(async () => resume());
  expect(first.dispose).not.toHaveBeenCalled();
  expect(second.load).not.toHaveBeenCalled();
  const changed = largeGraph();
  changed.edges.at(-1)!.target = 2;
  await act(async () => hook.rerender(changed));
  expect(hook.result.current.loaded?.topology.endpoints.at(-1)).toBe(2);
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(second.load).toHaveBeenCalledOnce();
  expect(report).not.toHaveBeenCalled();
});

it("retries a failed topology pass without installing partial endpoints", async () => {
  const initial = largeGraph();
  const engine = { load: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
  createEngine.mockReturnValueOnce(engine);
  const report = vi.fn();
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (time += 5));
  const pause = vi
    .fn()
    .mockRejectedValueOnce(new Error("scheduling failed"))
    .mockResolvedValue(undefined);
  vi.stubGlobal("scheduler", { yield: pause });
  const hook = renderHook(() => useGraphEngine(initial, report));
  await act(async () => {});
  expect(hook.result.current).toMatchObject({
    loading: false,
    loaded: null,
    error: "scheduling failed",
  });
  expect(report).toHaveBeenCalledOnce();
  expect(engine.load).not.toHaveBeenCalled();
  await act(async () => hook.result.current.retry());
  expect(hook.result.current.loaded?.graph).toBe(initial);
  expect(engine.load).toHaveBeenCalledOnce();
});

it("retires pending work even when a replacement graph has identical endpoints", async () => {
  const initial = graph();
  let interrupt!: (error: Error) => void;
  const first = {
    load: vi.fn().mockResolvedValue({}),
    shortestPath: () =>
      new Promise((_, reject) => {
        interrupt = reject;
      }),
    dispose: vi.fn(() => interrupt(new EngineInterrupted("retired"))),
  };
  const second = { load: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
  createEngine.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const report = vi.fn();
  const hook = renderHook((g: CurrentGraph) => useGraphEngine(g, report), {
    initialProps: initial,
  });
  await act(async () => {});
  const pending = hook.result.current.loaded!.engine.shortestPath(0, 2, "both");
  const rejected = expect(pending).rejects.toThrow("retired");
  const fresh = structuredClone(initial);
  fresh.nodes[0].label = "updated";
  await act(async () => hook.rerender(fresh));
  await rejected;
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(second.load).toHaveBeenCalledOnce();
  expect(hook.result.current.loaded?.graph).toBe(fresh);
  expect(report).not.toHaveBeenCalled();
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

it("stops showing pending layers after engine failure until a retry starts", () => {
  const g = graph();
  const hook = renderHook(
    (error: string) => useLayeredLayout(g, null, true, ["a"], "both", false, error),
    { initialProps: "broken" },
  );
  expect(hook.result.current).toMatchObject({ pending: false, error: "broken" });
  hook.rerender("");
  expect(hook.result.current).toMatchObject({ pending: true, error: undefined });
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

it("keeps hop origins on Shift toggles and promotes the entire selection on rearrange", async () => {
  const g = graph();
  g.eligibleIds = new Set(["a", "b", "c"]);
  const distances = vi.fn().mockResolvedValue(Uint32Array.of(0, 1, 2));
  const loaded = {
    graph: g,
    topology: numericTopology(g),
    engine: { distances, neighborhood: vi.fn(), shortestPath: vi.fn() },
  };
  const initialProps = { ids: ["a"], multiple: false, request: 0, out: false, enabled: true };
  const hook = renderHook(
    ({ ids, multiple, request, out, enabled }) =>
      useLayeredLayout(g, loaded, enabled, ids, out ? "out" : "both", false, "", multiple, request),
    { initialProps },
  );
  await act(async () => {});
  const first = hook.result.current.layers;
  const multi = { ...initialProps, ids: ["a", "c"], multiple: true };
  hook.rerender(multi);
  hook.rerender({ ...multi, ids: ["c"] });
  expect(hook.result.current.layers).toBe(first);
  expect(first?.distanceById.get("c")).toBe(2);
  expect(distances).toHaveBeenCalledOnce();
  hook.rerender({ ...multi, out: true });
  await act(async () => {});
  expect(distances).toHaveBeenLastCalledWith([0], "out", expect.any(Function));
  distances.mockResolvedValue(Uint32Array.of(0, 1, 0));
  hook.rerender({ ...multi, request: 1 });
  await act(async () => {});
  expect(distances).toHaveBeenLastCalledWith([0, 2], "both", expect.any(Function));
  expect(hook.result.current.layers?.distanceById.get("c")).toBe(0);
  hook.rerender({ ...multi, request: 1, ids: [], multiple: false });
  expect(hook.result.current.layers).toBeUndefined();
  hook.rerender({ ...multi, request: 1, ids: ["b"] });
  await act(async () => {});
  expect(distances).toHaveBeenLastCalledWith([1], "both", expect.any(Function));
  hook.rerender({ ...multi, request: 1, enabled: false });
  hook.rerender({ ...multi, request: 1 });
  await act(async () => {});
  expect(distances).toHaveBeenLastCalledWith([0, 2], "both", expect.any(Function));
});

it("keeps finished layer results through a refresh with unchanged inputs", async () => {
  const g = graph();
  const distances = vi.fn().mockResolvedValue(Uint32Array.of(0, 1, 2));
  const loaded = {
    graph: g,
    topology: numericTopology(g),
    engine: { distances, neighborhood: vi.fn(), shortestPath: vi.fn() },
  };
  const hook = renderHook(
    (waiting: boolean) => useLayeredLayout(g, loaded, true, ["a"], "both", waiting),
    { initialProps: false },
  );
  await act(async () => {});
  const previous = hook.result.current.layers;
  expect(previous?.maxDistance).toBe(2);
  hook.rerender(true);
  hook.rerender(false);
  expect(hook.result.current.layers).toBe(previous);
  expect(distances).toHaveBeenCalledOnce();
});
