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

it.each([2, 8500])(
  "keeps projection, explanation, discovery and renderer inputs on a metadata-only refresh with %i nodes",
  async (count) => {
    const original: GraphDataset = {
      source: "siyuan",
      loadedAt: "first",
      loadMs: 10,
      referenceCount: 1,
      skippedReferences: 0,
      warnings: [],
      nodes: Array.from({ length: count }, (_, i) =>
        i === 0 ? "a" : i === 1 ? "b" : String(i),
      ).map((id, index) => ({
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
      neighborhood: vi.fn().mockResolvedValue({ indices: Uint32Array.of(0), truncated: false }),
      shortestPath: vi.fn().mockResolvedValue(Uint32Array.of(0, 1)),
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
    await waitFor(() => expect(hook.result.current.view.nodes).toHaveLength(count));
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
      hook.result.current.discovery.setOpen(false);
      hook.result.current.setSelectedId("a");
    });
    await act(async () => hook.result.current.findPath("b"));
    expect(hook.result.current.routeIds).toEqual(["a", "b"]);
    act(() => hook.result.current.inspectEdge(hook.result.current.view.edges[0]));
    const oldEdge = hook.result.current.inspectedEdge;
    expect(oldEdge).toBeTruthy();
    await act(async () => {
      hook.result.current.setDepth(2);
    });
    expect(hook.result.current.routeIds).toEqual(["a", "b"]);
    expect(engine.shortestPath).toHaveBeenCalledOnce();
    expect(hook.result.current.focus).toEqual(new Set([0]));
    await act(async () => {
      await workspace.refresh();
    });
    await waitFor(() => expect(hook.result.current.view.nodes[0]?.label).toBe("New title"));
    expect(hook.result.current.projecting).toBe(false);
    expect(hook.result.current.chosenIds).toEqual(["a"]);
    await waitFor(() => expect(hook.result.current.routeIds).toEqual(["a", "b"]));
    expect(hook.result.current.inspectedEdge).toBe(hook.result.current.view.edges[0]);
    expect(hook.result.current.inspectedEdge).not.toBe(oldEdge);
    await act(async () => {
      hook.result.current.addChosen("b");
    });
    expect(hook.result.current.routeIds).toEqual(["a", "b"]);
    act(() => hook.result.current.clearRoute());
    expect(hook.result.current.routeIds).toBeNull();
    expect(engine.dispose).not.toHaveBeenCalled();
    expect(hook.result.current.currentGraph).not.toBe(before.currentGraph);
    expect(engine.load).toHaveBeenCalledOnce();
    expect(reader).toHaveBeenCalledTimes(3);
  },
);
