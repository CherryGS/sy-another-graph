// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_PROJECTION_RULES } from "../../core/scope/rules";
import { projectGraph } from "../../core/scope/graph-model";
import { useProjection } from "./use-projection";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const large = {
  nodes: Array.from({ length: 8500 }, (_, index) => ({
    index,
    id: String(index),
    label: String(index),
    notebook: "book",
    path: "",
    parentId: index ? "0" : undefined,
  })),
  edges: [{ source: 1, target: 2, kind: "reference" as const, weight: 1 }],
};
const excluded = new Set(["3"]);
const rules = { ...DEFAULT_PROJECTION_RULES, scopeId: "0", hierarchy: true };

it("discards a suspended projection after a new filter and matches synchronous containment", async () => {
  let resume!: () => void;
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (time += 5));
  const pause = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resume = resolve;
        }),
    )
    .mockResolvedValue(undefined);
  vi.stubGlobal("scheduler", { yield: pause });
  const hook = renderHook((ids: Set<string>) => useProjection(large, rules, ids, excluded), {
    initialProps: new Set(["0", "1", "2"]),
  });
  expect(pause).toHaveBeenCalledOnce();
  expect(hook.result.current).toMatchObject({ graph: null, pending: true });
  const next = new Set(["0", "2", "3"]);
  hook.rerender(next);
  await waitFor(() => expect(hook.result.current.pending).toBe(false));
  const current = hook.result.current.graph;
  expect(current).toEqual(projectGraph(large, rules, next, excluded));
  expect(current?.nodes.map((n) => n.id)).toEqual(["0", "2"]);
  await act(async () => resume());
  expect(hook.result.current.graph).toBe(current);
});

it("can retry interrupted preparation without changing source data", async () => {
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (time += 5));
  const pause = vi
    .fn()
    .mockRejectedValueOnce(new Error("scheduler failed"))
    .mockResolvedValue(undefined);
  vi.stubGlobal("scheduler", { yield: pause });
  const hook = renderHook(() =>
    useProjection(large, DEFAULT_PROJECTION_RULES, undefined, excluded),
  );
  await waitFor(() => expect(hook.result.current.error).toBe("scheduler failed"));
  expect(hook.result.current.pending).toBe(false);
  act(() => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.graph?.nodes).toHaveLength(8499));
  expect(hook.result.current.error).toBeUndefined();
});
