// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { SourceStore } from "../../application/workspace/source-store";
import type { GraphDataset } from "../../core/graph/types";
import { explainNode } from "../../core/scope/graph-explanation";
import { WorkbenchServicesProvider } from "./services";
import { useWorkbenchState } from "./use-workbench-state";

afterEach(cleanup);

it("keeps projection, explanation, discovery and renderer inputs on a metadata-only refresh", async () => {
  const original: GraphDataset = {
    source: "siyuan",
    loadedAt: "first",
    loadMs: 10,
    referenceCount: 1,
    skippedReferences: 0,
    warnings: [],
    nodes: ["a", "b"].map((id, index) => ({
      id,
      index,
      label: id,
      blockType: "d",
      entity: "block",
      path: "/" + id + ".sy",
      notebook: "book",
    })),
    edges: [
      {
        source: 0,
        target: 1,
        kind: "reference",
        weight: 1,
        provenance: [{ sourceId: "a", targetId: "b", kind: "reference", weight: 1 }],
      },
    ],
    notebooks: [{ id: "book", name: "Test" }],
    mentionBlocks: [],
  };
  const updated = structuredClone(original);
  updated.nodes[0].label = "New title";
  const reader = vi
    .fn()
    .mockResolvedValueOnce(original)
    .mockResolvedValueOnce({ ...structuredClone(original), loadedAt: "second", loadMs: 25 })
    .mockResolvedValueOnce(updated);
  const workspace = new SourceStore(reader, { delay: vi.fn(), cancel: vi.fn() });
  const engine = {
    load: vi.fn().mockResolvedValue({}),
    dispose: vi.fn(),
    neighborhood: vi.fn(),
    shortestPath: vi.fn(),
    distances: vi.fn(),
  };
  const services = {
    workspace,
    createEngine: () => engine,
    connectSource: () => () => {},
    Renderer: () => null,
    exportGraph: vi.fn(),
  };
  const hook = renderHook(useWorkbenchState, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WorkbenchServicesProvider services={services}>{children}</WorkbenchServicesProvider>
    ),
  });
  await waitFor(() => expect(hook.result.current.view.nodes).toHaveLength(2));
  act(() => hook.result.current.discovery.setOpen(true));
  await waitFor(() => expect(hook.result.current.discovery.index).toBeDefined());
  const before = hook.result.current;
  await act(async () => {
    await workspace.refresh();
  });
  const after = hook.result.current;
  expect(after.data?.loadedAt).toBe("second");
  expect(after.currentGraph).toBe(before.currentGraph);
  expect(after.view).toBe(before.view);
  expect(after.discovery.index).toBe(before.discovery.index);
  expect(after.data?.notebooks).toBe(original.notebooks);
  expect(
    explainNode(after.facts!, after.currentGraph!, after.view, after.backgroundIds, "a").steps.at(
      -1,
    )?.message.code,
  ).toBe("graph.traceVisible");
  await act(async () => {
    await workspace.refresh();
  });
  expect(hook.result.current.view.nodes[0].label).toBe("New title");
  expect(hook.result.current.currentGraph).not.toBe(before.currentGraph);
  expect(engine.load).toHaveBeenCalledOnce();
  expect(reader).toHaveBeenCalledTimes(3);
});
