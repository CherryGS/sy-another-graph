import { describe, expect, it, vi } from "vitest";
import { SourceStore, type GraphSource } from "./source-store";
import type { GraphDataset } from "../../core/graph/types";
import type { SourceProgress } from "../../core/diagnostics/progress";

function dataset(loadedAt: string): GraphDataset {
  return {
    nodes: [],
    edges: [],
    notebooks: [],
    source: "siyuan",
    loadedAt,
    loadMs: 0,
    referenceCount: 0,
    skippedReferences: 0,
    warnings: [],
  };
}
function scheduling() {
  const callbacks = new Map<number, () => void>();
  let next = 0;
  return {
    delay(callback: () => void) {
      callbacks.set(++next, callback);
      return next;
    },
    cancel(id: number) {
      callbacks.delete(id);
    },
    flush() {
      const queued = [...callbacks.values()];
      callbacks.clear();
      queued.forEach((callback) => callback());
    },
    get count() {
      return callbacks.size;
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("workspace source ownership", () => {
  it("publishes fresh read metadata but shares only equivalent graph and text inputs", async () => {
    const first = dataset("first");
    first.nodes = [
      { id: "a", index: 0, label: "A", path: "", notebook: "book" },
      { id: "b", index: 1, label: "B", path: "", notebook: "book" },
    ];
    first.notebooks = [{ id: "book", name: "Book" }];
    first.mentionBlocks = [
      { id: "a", rootId: "a", type: "p", title: "", ial: "", markdown: "text" },
    ];
    first.edges = [
      {
        kind: "reference",
        source: 0,
        target: 1,
        weight: 1,
        provenance: [{ sourceId: "p", targetId: "b", kind: "reference", weight: 1 }],
      },
    ];
    const next = {
      ...structuredClone(first),
      loadedAt: "second",
      loadMs: 17,
      skippedReferences: 3,
    };
    const evidence = structuredClone(next);
    evidence.edges[0].provenance![0].sourceId = "other";
    evidence.mentionBlocks![0].markdown = "new text";
    const fields = structuredClone(evidence);
    fields.nodes[0].emptyDocument = true;
    fields.notebooks[0].name = "Updated";
    fields.edges[0].provenance![0].viaIds = ["x", "y"];
    const reordered = structuredClone(fields);
    reordered.edges[0].provenance![0].viaIds!.reverse();
    delete reordered.mentionBlocks;
    const reader = vi.fn<GraphSource>();
    for (const item of [first, next, evidence, fields, reordered])
      reader.mockResolvedValueOnce(item);
    const store = new SourceStore(reader, scheduling());
    await store.refresh();
    const same = (await store.refresh())!;
    expect(same).toMatchObject({ loadedAt: "second", loadMs: 17, skippedReferences: 3 });
    for (const key of ["nodes", "edges", "notebooks", "mentionBlocks"] as const)
      expect(same[key]).toBe(first[key]);
    const changed = (await store.refresh())!;
    expect(changed.nodes).toBe(first.nodes);
    expect(changed.edges).toBe(evidence.edges);
    expect(changed.mentionBlocks).toBe(evidence.mentionBlocks);
    const added = (await store.refresh())!;
    expect(added.nodes).toBe(fields.nodes);
    expect(added.edges).toBe(fields.edges);
    expect(added.notebooks).toBe(fields.notebooks);
    expect(added.mentionBlocks).toBe(changed.mentionBlocks);
    const last = (await store.refresh())!;
    expect(last.edges).toBe(reordered.edges);
    expect(last.mentionBlocks).toBeUndefined();
    expect(store.getSnapshot().revision).toBe(5);
    expect(reader).toHaveBeenCalledTimes(5);
    store.dispose();
  });

  it("does not publish a partially compared snapshot after disposal", async () => {
    const schedule = scheduling();
    const first = dataset("first");
    first.nodes = Array.from({ length: 600 }, (_, index) => ({
      id: String(index),
      index,
      label: "",
      path: "",
      notebook: "",
    }));
    const store = new SourceStore(
      vi
        .fn<GraphSource>()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(structuredClone(first)),
      schedule,
    );
    await store.refresh();
    let time = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (time += 5));
    const pause = vi.fn(async () => store.dispose());
    vi.stubGlobal("scheduler", { yield: pause });
    try {
      await expect(store.refresh()).resolves.toBeUndefined();
      expect(pause).toHaveBeenCalledOnce();
      expect(store.getSnapshot().data).toBeNull();
      expect(store.getSnapshot().revision).toBe(1);
    } finally {
      clock.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("coalesces parallel view refreshes and survives one view unsubscribing", async () => {
    const read = deferred<GraphDataset>();
    const reader = vi.fn(() => read.promise);
    const store = new SourceStore(reader, scheduling());
    const firstView = vi.fn(),
      secondView = vi.fn();
    const detach = store.subscribe(firstView);
    store.subscribe(secondView);
    const first = store.refresh(),
      second = store.refresh();
    expect(first).toBe(second);
    detach();
    const previousNotifications = firstView.mock.calls.length;
    const next = dataset("new");
    read.resolve(next);
    expect(await first).toBe(next);
    expect(reader).toHaveBeenCalledOnce();
    expect(firstView).toHaveBeenCalledTimes(previousNotifications);
    expect(secondView).toHaveBeenCalled();
    expect(store.dataRef.current).toBe(next);
    expect(store.getSnapshot()).toMatchObject({ data: next, revision: 1, refreshing: false });
    store.dispose();
  });

  it("retains the ready source on failure and publishes the next success coherently", async () => {
    const first = dataset("first"),
      next = dataset("next");
    const failure = new Error("source unavailable");
    const reader = vi
      .fn<GraphSource>()
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(next);
    const store = new SourceStore(reader, scheduling());
    await store.refresh();
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({
      data: first,
      revision: 1,
      error: failure,
      refreshing: false,
    });
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ data: next, revision: 2, error: null });
    store.dispose();
  });

  it("discards late progress after completion and after a later refresh", async () => {
    const reports: Array<(progress: SourceProgress) => void> = [];
    const reader: GraphSource = async (_signal, report) => {
      reports.push(report);
      return dataset(String(reports.length));
    };
    const store = new SourceStore(reader, scheduling());
    await store.refresh();
    const ready = store.getSnapshot();
    reports[0]({ phase: "blocks", completed: 99, total: 100 });
    expect(store.getSnapshot()).toBe(ready);
    const next = store.refresh();
    reports[0]({ phase: "notebooks" });
    expect(store.getSnapshot().progress).toEqual({ phase: "preparing" });
    await next;
    store.dispose();
  });

  it("coalesces source events during acquisition into one subsequent read", async () => {
    const read = deferred<GraphDataset>();
    const schedule = scheduling();
    const reader = vi
      .fn<GraphSource>()
      .mockImplementationOnce(() => read.promise)
      .mockResolvedValue(dataset("latest"));
    const store = new SourceStore(reader, schedule);
    const pending = store.refresh();
    store.sourceChanged(1);
    store.sourceChanged(2);
    read.resolve(dataset("first"));
    await pending;
    expect(schedule.count).toBe(1);
    schedule.flush();
    await store.refresh();
    expect(reader).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toMatchObject({ revision: 2, data: { loadedAt: "latest" } });
    store.dispose();
  });

  it("aborts application-owned work and never publishes after application disposal", async () => {
    const read = deferred<GraphDataset>();
    let signal: AbortSignal | undefined;
    const store = new SourceStore((input) => {
      signal = input;
      return read.promise;
    }, scheduling());
    const listener = vi.fn();
    store.subscribe(listener);
    const pending = store.refresh();
    await Promise.resolve();
    store.dispose();
    const notifications = listener.mock.calls.length;
    expect(signal?.aborted).toBe(true);
    read.resolve(dataset("obsolete"));
    await pending;
    expect(store.getSnapshot().data).toBeNull();
    expect(listener).toHaveBeenCalledTimes(notifications);
  });
});
