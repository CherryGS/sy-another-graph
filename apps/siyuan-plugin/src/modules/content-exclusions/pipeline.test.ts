import { describe, expect, it } from "vitest";
import type { GraphDataset, GraphNode } from "../../core/graph/types";
import { DEFAULT_PROJECTION_RULES } from "../../core/scope/rules";
import { projectGraph } from "../../core/scope/graph-model";
import { defaultExclusionPipeline, type ExclusionContext } from "./pipeline-model";
import { runExclusionPipeline } from "./pipeline";
import { removableEmptyDocuments } from "./empty-forest";
import { compactExclusionSource } from "./client";
import { compareImpact, impactProjections } from "./impact";
import { runSliced } from "../../shared/lib/work-slices";

const doc = (
  id: string,
  index: number,
  emptyDocument = false,
  extra: Partial<GraphNode> = {},
): GraphNode => ({
  id,
  index,
  label: id,
  content: id,
  blockType: "d",
  rootId: id,
  notebook: "book",
  path: "",
  emptyDocument,
  ...extra,
});
const graph = (nodes: GraphNode[], pairs: [number, number][] = []): GraphDataset => ({
  nodes,
  edges: pairs.map(([source, target]) => ({ source, target, kind: "reference", weight: 1 })),
  notebooks: [],
  source: "siyuan",
  loadedAt: "",
  loadMs: 0,
  referenceCount: pairs.length,
  skippedReferences: 0,
  warnings: [],
});
const context = (): ExclusionContext => ({
  pipeline: {
    ...defaultExclusionPipeline(),
    enabled: { subtree: true, document: true, empty: true },
  },
  projection: { ...DEFAULT_PROJECTION_RULES },
});
const diamond = graph(
  [doc("a", 0), doc("b", 1), doc("x", 2, true), doc("y", 3, true)],
  [
    [0, 2],
    [2, 1],
    [0, 3],
    [3, 1],
  ],
);
describe("empty-document minimum spanning forest", () => {
  it.each(["disabled", "unprotected", "references off"])(
    "omits unused references when %s without changing stage counts",
    async (mode) => {
      const settings = context();
      settings.pipeline.order = ["document", "empty", "subtree"];
      settings.pipeline.enabled.empty = mode !== "disabled";
      settings.pipeline.preserveConnections = mode !== "unprotected";
      settings.projection.references = mode !== "references off";
      settings.projection.notebook = "book";
      settings.searchIds = ["a", "b", "x", "y", "db"];
      const data = graph([
        ...diamond.nodes,
        doc("db", 4, false, { entity: "database", databaseId: "db" }),
      ]);
      data.edges = [
        ...diamond.edges,
        { source: 0, target: 1, kind: "hierarchy", weight: 1 },
        { source: 0, target: 4, kind: "database-embedding", weight: 1 },
      ];
      const rules = [{ kind: "id", value: "a", scope: "document" }] as const;
      const compact = await compactExclusionSource(data, new AbortController().signal, settings);
      expect(compact.edges.map((edge) => edge.kind)).toEqual(["hierarchy", "database-embedding"]);
      expect(runExclusionPipeline(compact, rules, settings)).toEqual(
        runExclusionPipeline(data, rules, settings),
      );
    },
  );
  it("keeps one of two alternative empty routes and retains all surviving original edges", () => {
    const result = runExclusionPipeline(diamond, [], context());
    expect(result.ids).toEqual(["y"]);
    expect(result.steps?.at(-1)?.retainedIds).toEqual(["x"]);
    const kept = projectGraph(diamond, context().projection, undefined, new Set(result.ids));
    expect(kept.edges).toHaveLength(2);
  });
  it("prefers a direct nonempty route, prunes whole empty branches and disconnected empty components", () => {
    const data = graph(
      [
        doc("a", 0),
        doc("b", 1),
        doc("x", 2, true),
        doc("y", 3, true),
        doc("z", 4, true),
        doc("alone", 5, true),
      ],
      [
        [0, 1],
        [0, 2],
        [2, 1],
        [2, 3],
        [4, 5],
      ],
    );
    expect(new Set(runExclusionPipeline(data, [], context()).ids)).toEqual(
      new Set(["x", "y", "z", "alone"]),
    );
    expect(runExclusionPipeline(data, [], context()).steps?.at(-1)?.retainedIds).toEqual([]);
  });
  it("keeps unknown content and blocks, and never follows excluded relationship kinds", () => {
    const data = graph([doc("a", 0), doc("unknown", 1, undefined), doc("empty", 2, true)]);
    data.nodes[1].emptyDocument = undefined;
    data.edges = [
      { source: 0, target: 2, kind: "hierarchy", weight: 1 },
      { source: 2, target: 1, kind: "hierarchy", weight: 1 },
    ];
    expect(runExclusionPipeline(data, [], context()).ids).toEqual(["empty"]);
    const settings = context();
    settings.projection.hierarchy = true;
    expect(runExclusionPipeline(data, [], settings).ids).toEqual([]);
  });
  it("uses stable IDs despite input order, index renumbering, directions, parallel edges and self loops", () => {
    const reversed = graph(
      [doc("y", 20, true), doc("x", 40, true), doc("b", 60), doc("a", 80)],
      [
        [20, 80],
        [60, 20],
        [40, 80],
        [60, 40],
        [80, 40],
        [20, 20],
      ],
    );
    expect([...removableEmptyDocuments(reversed, new Set(["x", "y"]))]).toEqual(["y"]);
  });
  it("handles long branches iteratively", () => {
    const data = graph(
      Array.from({ length: 10000 }, (_, index) => doc(String(index), index, index !== 0)),
      Array.from({ length: 9999 }, (_, index) => [index, index + 1]),
    );
    expect(
      removableEmptyDocuments(data, new Set(data.nodes.slice(1).map((node) => node.id))).size,
    ).toBe(9999);
  });
});
describe("ordered exclusion impact", () => {
  const display = { chosenIds: [], manualPinIds: new Set<string>(), hideIsolated: true };
  it("skips identical graphs and still observes cancellation during a sliced comparison", async () => {
    const data = graph(Array.from({ length: 512 }, (_, i) => doc(String(i), i)));
    const before = projectGraph(data, context().projection);
    expect(compareImpact(data, before, before, display).next()).toMatchObject({
      done: true,
      value: { lost: [], weaker: [], added: [], isolated: [], references: 0 },
    });
    const controller = new AbortController();
    const steps = compareImpact(data, before, { ...before }, display);
    expect(steps.next().done).toBe(false);
    controller.abort();
    await expect(runSliced(steps, controller.signal)).rejects.toBe(controller.signal.reason);
  });

  it.each([true, false])(
    "preserves directed changes and isolate order across sparse handles (remapped %s)",
    async (remap) => {
      const a = Number.MAX_SAFE_INTEGER;
      const b = a - 1;
      const data = graph([doc("C", 3), doc("A", a), doc("B", b), doc("D", 4)]);
      const before = projectGraph(data, context().projection);
      before.edges = [
        { source: b, target: a, kind: "reference", weight: 5 },
        { source: a, target: b, kind: "reference", weight: 4 },
        { source: a, target: b, kind: "text-mention", weight: 3 },
        { source: 4, target: 3, kind: "hierarchy", weight: 1 },
      ];
      const from = remap ? b : a,
        to = remap ? a : b;
      const after = projectGraph(
        graph([doc("B", to), doc("A", from), doc("D", 4), doc("C", 3)]),
        context().projection,
      );
      after.edges = [
        { source: from, target: from, kind: "reference", weight: 1 },
        { source: from, target: to, kind: "text-mention", weight: 2 },
        { source: 3, target: 3, kind: "hierarchy", weight: 1 },
        { source: from, target: to, kind: "reference", weight: 1 },
      ];
      const diff = await runSliced(
        compareImpact(data, before, after, display),
        new AbortController().signal,
      );
      expect(diff).toMatchObject({
        lost: [
          { source: "B", target: "A", kind: "reference", before: 5, after: 0 },
          { source: "D", target: "C", kind: "hierarchy" },
        ],
        weaker: [
          { source: "A", target: "B", kind: "reference", before: 4, after: 1 },
          { source: "A", target: "B", kind: "text-mention", before: 3, after: 2 },
        ],
        added: [
          { source: "A", target: "A", kind: "reference", before: 0, after: 1 },
          { source: "C", target: "C", kind: "hierarchy" },
        ],
        isolated: ["C", "D"],
        references: 8,
        lostByKind: new Map([
          ["reference", 1],
          ["hierarchy", 1],
        ]),
      });
    },
  );
  it("distinguishes source losses from indirectly lost document representatives", async () => {
    const data = graph([doc("A", 0), doc("P", 1, false, { blockType: "p", rootId: "A" })]);
    const settings = context();
    settings.searchIds = ["P"];
    const result = runExclusionPipeline(
      data,
      [{ kind: "id", scope: "subtree", value: "P" }],
      settings,
    );
    const { signal } = new AbortController();
    const { before, after } = await impactProjections(data, settings, result, undefined, signal);
    expect(await runSliced(compareImpact(data, before, after, display), signal)).toMatchObject({
      documents: [],
      blocks: ["P"],
      removedIds: ["A"],
      indirect: ["A"],
      isolated: [],
    });
  });
  it("compares scoped hidden sources, weights and newly hidden survivors per step and overall", async () => {
    const data = graph(
      [
        doc("A", 0),
        doc("B", 1),
        doc("unrelated", 2),
        ...["P", "Q", "outside"].map((id, i) =>
          doc(id, 3 + i, false, { blockType: "p", rootId: "A" }),
        ),
      ],
      [
        [3, 1],
        [4, 1],
        [5, 1],
        [0, 0],
      ],
    );
    const settings = context();
    settings.searchIds = ["A", "B", "P", "Q", "unrelated"];
    const result = runExclusionPipeline(
      data,
      [
        { kind: "id", scope: "subtree", value: "P" },
        { kind: "id", scope: "document", value: "P" },
        { kind: "id", scope: "document", value: "Q" },
      ],
      settings,
    );
    expect(result.steps?.[1]).toMatchObject({
      matchedIds: ["P", "Q"],
      previousIds: ["P"],
      removedIds: [],
    });
    const check = async (i?: number) => {
      const { signal } = new AbortController();
      const { before, after } = await impactProjections(
        data,
        settings,
        result,
        i === undefined ? undefined : result.steps![i],
        signal,
      );
      return runSliced(compareImpact(data, before, after, display), signal);
    };
    expect(await check(0)).toMatchObject({
      blocks: ["P"],
      documents: [],
      removedIds: [],
      isolated: [],
      references: 1,
      lost: [],
      weaker: [{ source: "A", target: "B", kind: "reference", before: 2, after: 1 }],
    });
    expect(await check(1)).toMatchObject({
      blocks: ["Q"],
      isolated: ["A", "B"],
      references: 1,
      lost: [{ source: "A", target: "B", before: 1 }],
      weaker: [],
    });
    expect(await check()).toMatchObject({
      blocks: ["P", "Q"],
      removedIds: [],
      isolated: ["A", "B"],
      references: 2,
      lost: [{ source: "A", target: "B", before: 2 }],
      weaker: [],
    });
  });
  it("protects only surviving chosen and pinned identities and never double-counts isolates", async () => {
    const data = graph(
      ["A", "B", "C", "D", "E"].map((id, i) => doc(id, i)),
      [
        [0, 1],
        [1, 2],
        [1, 3],
      ],
    );
    const settings = context();
    const result = runExclusionPipeline(
      data,
      [{ kind: "id", scope: "document", value: "B" }],
      settings,
    );
    const { signal } = new AbortController();
    const { before, after } = await impactProjections(data, settings, result, undefined, signal);
    expect(
      await runSliced(
        compareImpact(data, before, after, {
          ...display,
          chosenIds: ["C"],
          manualPinIds: new Set(["A", "B"]),
        }),
        signal,
      ),
    ).toMatchObject({ documents: ["B"], removedIds: ["B"], isolated: ["D"], references: 3 });
  });
  it("retains native anchors required by logical database/item terminals", () => {
    const data = graph([
      doc("anchor", 0, true),
      doc("item", 1, false, { entity: "database-item", boundBlockId: "anchor" }),
    ]);
    data.edges = [{ source: 0, target: 1, kind: "database-binding", weight: 1 }];
    const settings = context();
    settings.projection.documentsOnly = false;
    expect(runExclusionPipeline(data, [], settings).ids).toEqual([]);
  });
  it("counts overlaps only once and changes attribution on reorder", () => {
    const data = graph([
      doc("category", 0, true),
      doc("child", 1, false, { parentId: "category" }),
    ]);
    const rules = [
      { kind: "id", value: "category", scope: "subtree" },
      { kind: "id", value: "category", scope: "document" },
    ] as const;
    const first = runExclusionPipeline(data, rules, context());
    expect(first.steps?.map((step) => step.removedIds.length)).toEqual([2, 0, 0]);
    expect(first.steps?.[1].previousIds).toEqual(["category"]);
    const reordered = context();
    reordered.pipeline.order = ["document", "subtree", "empty"];
    expect(
      runExclusionPipeline(data, rules, reordered).steps?.map((step) => step.removedIds.length),
    ).toEqual([1, 1, 0]);
  });
  it("evaluates empty connectivity after earlier steps and never restores a later exclusion", () => {
    const data = graph(
      [doc("a", 0), doc("b", 1), doc("x", 2, true)],
      [
        [0, 2],
        [2, 1],
      ],
    );
    const rules = [{ kind: "id", value: "b", scope: "document" }] as const;
    expect(new Set(runExclusionPipeline(data, rules, context()).ids)).toEqual(new Set(["b", "x"]));
    const reordered = context();
    reordered.pipeline.order = ["empty", "subtree", "document"];
    expect(runExclusionPipeline(data, rules, reordered).ids).toEqual(["b"]);
  });
  it("can exclude all empty documents while retaining child documents and respects toggles and scope", () => {
    const data = graph([
      doc("category", 0, true),
      doc("child", 1, false, { parentId: "category" }),
      doc("outside", 2, true, { notebook: "other" }),
    ]);
    const settings = context();
    settings.pipeline.preserveConnections = false;
    settings.projection.notebook = "book";
    expect(runExclusionPipeline(data, [], settings).ids).toEqual(["category"]);
    settings.pipeline.enabled.empty = false;
    expect(runExclusionPipeline(data, [], settings).ids).toEqual([]);
  });
  it("compact Worker inputs preserve scope, emptiness and enabled graph relationships without bodies", async () => {
    const compact = await compactExclusionSource(diamond, new AbortController().signal, context());
    expect(compact.nodes.every((node) => !node.content)).toBe(true);
    expect(runExclusionPipeline(compact, [], context())).toEqual(
      runExclusionPipeline(diamond, [], context()),
    );
  });
});
