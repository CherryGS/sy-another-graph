import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION, retainSelection, selectNode } from "../../application/sessions/selection";
import {
  containedIds,
  createViewProjector,
  numericTopology,
  projectGraph,
  resolveOpenBlock,
  scopeBackground,
  scopeGraph,
  searchAncestorIds,
  type GraphView,
} from "./graph-model";
import { type GraphDataset, type GraphEdgeKind, type GraphNode } from "../graph/types";
import { DEFAULT_FILTERS, type GraphFilters } from "../../modules/presets/filters";

function node(id: string, index: number, fields: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    index,
    label: id,
    entity: "block",
    blockType: "d",
    rootId: id,
    notebook: "book",
    path: `/${id}.sy`,
    ...fields,
  };
}

it.each([7, Number.MAX_SAFE_INTEGER])(
  "maps arbitrary source order, holes and loops at index %i",
  (index) => {
    const view: GraphView = {
      nodes: [node("first", index), node("second", 0)],
      edges: [
        { source: 0, target: index, weight: 1, kind: "reference" },
        { source: index, target: index, weight: 1, kind: "reference" },
      ],
    };
    const first = numericTopology(view);
    expect([...first.endpoints]).toEqual([1, 0, 0, 0]);
    expect(first.denseToSource).toEqual([index, 0]);
    expect(numericTopology(structuredClone(view), first)).toBe(first);
    for (const missing of [1, index + 1]) {
      const invalid = { ...view, edges: [view.edges[0], { ...view.edges[1], target: missing }] };
      expect(() => numericTopology(invalid, first)).toThrow(/unavailableRelationshipEndpoints/i);
    }
  },
);

function block(
  id: string,
  index: number,
  type: string,
  rootId: string,
  parentId = rootId,
): GraphNode {
  return node(id, index, {
    blockType: type,
    rootId,
    parentId,
    path: `/${rootId}.sy`,
  });
}

type EdgeSpec = [source: string, target: string, kind?: GraphEdgeKind, weight?: number];

function dataset(nodes: GraphNode[], specs: EdgeSpec[]): GraphDataset {
  const byId = new Map(nodes.map((item) => [item.id, item.index]));
  return {
    nodes,
    edges: specs.map(([sourceId, targetId, kind = "reference", weight = 1]) => ({
      source: byId.get(sourceId)!,
      target: byId.get(targetId)!,
      kind,
      weight,
      provenance: [{ sourceId, targetId, kind, weight }],
    })),
    notebooks: [{ id: "book", name: "Book" }],
    source: "siyuan",
    loadedAt: "2026-09-09T00:00:00Z",
    loadMs: 0,
    referenceCount: specs.length,
    skippedReferences: 0,
    warnings: [],
  };
}

const filters = (overrides: Partial<GraphFilters> = {}): GraphFilters => ({
  ...DEFAULT_FILTERS,
  hierarchy: false,
  documentsOnly: false,
  ...overrides,
});

it("opens native blocks without scanning relations and reuses logical targets across metadata changes", () => {
  const data = dataset(
    [
      node("carrier", 0, { blockType: "av" }),
      node("db", 1, { entity: "database", databaseId: "db" }),
    ],
    [["carrier", "db", "database-embedding"]],
  );
  const graph = projectGraph(data, filters());
  let scans = 0;
  const edges = new Proxy(data.edges, {
    get(target, key, receiver) {
      if (key === Symbol.iterator) scans++;
      return Reflect.get(target, key, receiver);
    },
  });
  expect(resolveOpenBlock("carrier", { ...data, edges }, graph)).toBe("carrier");
  expect(scans).toBe(0);
  expect(resolveOpenBlock("db", { ...data, edges }, graph)).toBe("carrier");
  expect(resolveOpenBlock("db", { ...data, edges, loadMs: 42 }, graph)).toBe("carrier");
  expect(scans).toBe(1);
  expect(resolveOpenBlock("db", { ...data, edges: [] }, graph)).toBeNull();
});

it("groups directed pairs by kind in encounter order even for very sparse indices", () => {
  const high = Number.MAX_SAFE_INTEGER - 1;
  const data = dataset(
    [node("a", high), node("b", 0), block("p", 100, "p", "a"), node("c", 1)],
    [
      ["a", "b"],
      ["a", "b", "database-binding"],
      ["p", "c"],
      ["b", "a"],
      ["p", "a"],
      ["p", "b", "reference", 3],
    ],
  );
  const graph = projectGraph(data, DEFAULT_FILTERS);
  expect(
    graph.edges.map(({ source, target, kind, weight }) => [source, target, kind, weight]),
  ).toEqual([
    [high, 0, "reference", 4],
    [high, 0, "database-binding", 1],
    [high, 1, "reference", 1],
    [0, high, "reference", 1],
    [high, high, "reference", 1],
  ]);
  expect(graph.edges[0].provenance?.map((fact) => fact.sourceId)).toEqual(["a", "p"]);
  expect(data.edges[0].provenance).toHaveLength(1);
});

describe("temporary search result boundaries", () => {
  const data = dataset(
    [node("A", 0), node("B", 1), block("hit", 2, "p", "A"), block("outside", 3, "p", "A")],
    [
      ["hit", "B"],
      ["outside", "B"],
      ["A", "B"],
    ],
  );
  it("keeps only matched sources and their actual relationships", () => {
    const graph = projectGraph(data, filters(), new Set(["hit", "B"]));
    expect([...graph.sourceIds].sort()).toEqual(["B", "hit"]);
    expect(graph.nodes.map((node) => node.id).sort()).toEqual(["B", "hit"]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0].provenance?.map((item) => item.sourceId)).toEqual(["hit"]);
  });
  it("does not admit document siblings through document-only projection", () => {
    const graph = projectGraph(data, filters({ documentsOnly: true }), new Set(["hit", "B"]));
    expect(graph.nodes.map((node) => node.id).sort()).toEqual(["A", "B"]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0].provenance?.map((item) => item.sourceId)).toEqual(["hit"]);
    expect(graph.sourceIds.has("outside")).toBe(false);
  });
  it("intersects scope and exclusions and treats an empty snapshot as empty", () => {
    expect(projectGraph(data, filters(), new Set()).nodes).toEqual([]);
    expect(
      projectGraph(data, filters({ excludeIds: ["A"] }), new Set(["hit", "B"])).nodes.map(
        (node) => node.id,
      ),
    ).toEqual(["B"]);
    expect(
      projectGraph(data, filters({ scopeId: "A" }), new Set(["hit", "B"])).nodes.map(
        (node) => node.id,
      ),
    ).toEqual(["hit"]);
  });
});

describe("search ancestor context", () => {
  const tree = () =>
    dataset(
      [
        node("top", 0),
        node("D", 1, { parentId: "top" }),
        block("heading", 2, "h", "D"),
        block("list", 3, "l", "D", "heading"),
        block("item", 4, "i", "D", "list"),
        block("hitA", 5, "p", "D", "item"),
        node("D2", 6, { parentId: "top" }),
        block("hitB", 7, "p", "D2"),
        block("sibling", 8, "p", "D", "heading"),
        node("unrelated", 9),
      ],
      [
        ["hitA", "hitB"],
        ["sibling", "hitB"],
        ["list", "unrelated"],
      ],
    );

  it("adds complete block and document ancestry without expanding siblings or descendants", () => {
    const data = tree();
    const hits = new Set(["hitA", "hitB", "heading"]);
    const context = searchAncestorIds(data, hits);
    expect(context).toEqual(new Set(["hitA", "hitB", "heading", "item", "list", "D", "D2", "top"]));
    expect(hits).toEqual(new Set(["hitA", "hitB", "heading"]));
    expect(searchAncestorIds(data, new Set(["D"]))).toEqual(new Set(["D", "top"]));
    expect(searchAncestorIds(data, new Set())).toEqual(new Set());
  });

  it("joins hits through shared ancestors in the actual traversal topology", () => {
    const data = tree();
    const context = searchAncestorIds(data, new Set(["hitA", "hitB"]));
    const graph = projectGraph(data, filters({ hierarchy: true }), context);
    expect(graph.sourceIds).toEqual(context);
    expect(new Set(ids(graph))).toEqual(context);
    expect(pairs(graph, "hierarchy")).toEqual([
      "D2>hitB",
      "D>heading",
      "heading>list",
      "item>hitA",
      "list>item",
      "top>D",
      "top>D2",
    ]);
    expect(pairs(graph, "reference")).toEqual(["hitA>hitB"]);
    expect(shortestPath(graph, "top", "hitA", "out")).toEqual([
      "top",
      "D",
      "heading",
      "list",
      "item",
      "hitA",
    ]);
    expect(reached(graph, ["top"], 8)).toEqual(new Set(graph.nodes.map((node) => node.index)));
    expect(resolveOpenBlock("item", data, graph)).toBe("item");
    expect(resolveOpenBlock("sibling", data, graph)).toBeNull();
    const background = scopeBackground(data, graph, "", true);
    expect(ids(scopeGraph(graph, background, new Set(["hitA"]), false))).toEqual(ids(graph));
  });

  it("keeps expanded context subject to ordinary scope, exclusions and type filters", () => {
    const data = tree();
    const context = searchAncestorIds(data, new Set(["hitA", "hitB"]));
    expect(ids(projectGraph(data, filters({ scopeId: "D" }), context))).toEqual([
      "D",
      "heading",
      "hitA",
      "item",
      "list",
    ]);
    expect(ids(projectGraph(data, filters({ excludeIds: ["D"] }), context))).toEqual([
      "D2",
      "hitB",
      "top",
    ]);
    expect(ids(projectGraph(data, filters({ documentsOnly: true }), context))).toEqual([
      "D",
      "D2",
      "top",
    ]);
    const disabled = projectGraph(data, filters({ hierarchy: false }), context);
    expect(new Set(ids(disabled))).toEqual(context);
    expect(pairs(disabled, "hierarchy")).toEqual([]);
  });

  it("deduplicates cycles and stops at missing, non-native or cross-notebook parents", () => {
    const data = dataset(
      [
        node("root", 0),
        block("leaf", 1, "p", "root", "missing"),
        block("a", 2, "l", "root", "b"),
        block("b", 3, "i", "root", "a"),
        block("cross", 4, "p", "root", "foreign"),
        node("foreign", 5, { notebook: "other" }),
        block("carrier", 6, "av", "root", "database"),
        node("database", 7, { entity: "database" }),
      ],
      [],
    );
    expect(
      searchAncestorIds(data, new Set(["leaf", "unavailable-hit", "a", "cross", "carrier"])),
    ).toEqual(new Set(["leaf", "unavailable-hit", "a", "b", "cross", "carrier"]));
  });

  it("recomputes context after source movement and does not share mutable result sets", () => {
    const data = tree();
    const hits = new Set(["hitA"]);
    const before = searchAncestorIds(data, hits);
    const moved = {
      ...data,
      nodes: data.nodes.map((node) =>
        node.id === "hitA" ? { ...node, parentId: "D2", rootId: "D2" } : node,
      ),
    };
    expect(searchAncestorIds(moved, hits)).toEqual(new Set(["hitA", "D2", "top"]));
    before.clear();
    expect(searchAncestorIds(data, hits)).toEqual(
      new Set(["hitA", "item", "list", "heading", "D", "top"]),
    );
  });

  it("visits a long shared ancestor chain once across thousands of matches", () => {
    let notebookReads = 0;
    const nodes = [node("root", 0)];
    for (let i = 1; i <= 5_000; i++)
      nodes.push(block(`parent${i}`, i, "s", "root", i === 1 ? "root" : `parent${i - 1}`));
    const hits = new Set<string>();
    for (let i = 1; i <= 5_000; i++) {
      const id = `hit${i}`;
      nodes.push(block(id, nodes.length, "p", "root", "parent5000"));
      hits.add(id);
    }
    for (const node of nodes)
      Object.defineProperty(node, "notebook", {
        get: () => {
          notebookReads++;
          return "book";
        },
      });
    expect(searchAncestorIds(dataset(nodes, []), hits).size).toBe(10_001);
    expect(notebookReads).toBeLessThan(40_000);
  });
});

describe("source containment index reuse", () => {
  it("shares the native parent index between scope membership and background projection", () => {
    let parentReads = 0;
    const child = block("child", 1, "p", "A");
    Object.defineProperty(child, "parentId", {
      get: () => {
        parentReads++;
        return "A";
      },
      enumerable: true,
    });
    const data = dataset([node("A", 0), child, node("other", 2)], []);
    const current = projectGraph(data, filters({ hierarchy: true }));
    const initialReads = parentReads;
    expect(initialReads).toBeGreaterThan(0);
    const first = containedIds(data, "A");
    expect(first).toEqual(new Set(["A", "child"]));
    first.clear();
    expect(scopeBackground(data, current, "A", false)).toEqual(new Set(["A", "child"]));
    expect(containedIds({ nodes: data.nodes, edges: data.edges }, "A")).toEqual(
      new Set(["A", "child"]),
    );
    expect(parentReads).toBe(initialReads);
  });

  it("rebuilds containment after either the native nodes or fallback hierarchy edges change", () => {
    const data = dataset(
      [node("A", 0), node("B", 1), node("child-doc", 2)],
      [["A", "child-doc", "hierarchy"]],
    );
    expect(containedIds(data, "A")).toEqual(new Set(["A", "child-doc"]));
    const moved = {
      ...data,
      edges: [{ source: 1, target: 2, kind: "hierarchy" as const, weight: 1 }],
    };
    expect(containedIds(moved, "A")).toEqual(new Set(["A"]));
    expect(containedIds(moved, "B")).toEqual(new Set(["B", "child-doc"]));
    const nativeParent = {
      ...data,
      nodes: [data.nodes[0], data.nodes[1], { ...data.nodes[2], parentId: "B" }],
    };
    expect(containedIds(nativeParent, "A")).toEqual(new Set(["A"]));
    expect(containedIds(nativeParent, "B")).toEqual(new Set(["B", "child-doc"]));
    expect(containedIds(data, "A")).toEqual(new Set(["A", "child-doc"]));
  });
});

describe("stable views within one current graph revision", () => {
  it("reuses the entire view for equivalent background membership and avoids rescanning edges", () => {
    const data = dataset(
      [node("A", 0), node("B", 1), node("outside", 2)],
      [
        ["A", "B"],
        ["B", "outside"],
      ],
    );
    const graph = projectGraph(data, filters());
    let edgeReads = 0;
    for (const edge of graph.edges) {
      const source = edge.source;
      Object.defineProperty(edge, "source", {
        get: () => {
          edgeReads++;
          return source;
        },
      });
    }
    const projector = createViewProjector(graph);
    const first = projector.project(new Set(["A"]), new Set(["A"]), false);
    const reads = edgeReads;
    expect(reads).toBeGreaterThan(0);
    const repeated = projector.project(new Set(["A"]), new Set(["A", "B"]), false);
    expect(repeated).toBe(first);
    expect(repeated.nodes).toBe(first.nodes);
    expect(repeated.edges).toBe(first.edges);
    expect(edgeReads).toBe(reads);
  });

  it("keeps all of B and never admits outside choices", () => {
    const graph = projectGraph(
      dataset(
        [node("B", 0), node("S", 1), node("near", 2), node("far", 3)],
        [
          ["S", "near"],
          ["near", "far"],
        ],
      ),
      filters(),
    );
    const projector = createViewProjector(graph);
    const background = new Set(["B", "S", "near"]);
    const chosen = new Set(["S"]);
    const one = projector.project(background, chosen, false);
    expect(ids(one)).toEqual(["B", "S", "near"]);
    expect(projector.project(background, new Set(["S", "far"]), false)).toBe(one);
    expect(pairs(one, "reference")).toEqual(["S>near"]);
  });

  it("changes the display boundary while retaining node objects and an unchanged edge set", () => {
    const graph = projectGraph(
      dataset([node("A", 0), node("B", 1), node("unused", 2)], [["A", "B"]]),
      filters(),
    );
    const projector = createViewProjector(graph);
    const chosen = new Set(["A"]);
    const subset = projector.project(new Set(["A", "B"]), chosen, false);
    const full = projector.project(new Set(["A", "B", "unused"]), chosen, false);
    expect(full).not.toBe(subset);
    expect(full.nodes[0]).toBe(subset.nodes[0]);
    expect(full.nodes[1]).toBe(subset.nodes[1]);
    expect(full.edges).toBe(subset.edges);
    const narrowed = projector.project(new Set(["A"]), chosen, false);
    expect(ids(narrowed)).toEqual(["A"]);
    expect(narrowed.nodes[0]).toBe(subset.nodes[0]);
    expect(narrowed.edges).toEqual([]);
  });

  it("keeps self-loop evidence only for visible endpoints without treating loops as connections", () => {
    const graph = projectGraph(
      dataset(
        [node("a", 0), node("b", 1), node("c", 2)],
        [
          ["a", "a"],
          ["b", "b"],
          ["b", "c"],
        ],
      ),
      filters(),
    );
    const projector = createViewProjector(graph);
    const hidden = projector.project(graph.eligibleIds, new Set(), true);
    expect(ids(hidden)).toEqual(["b", "c"]);
    expect(hidden.edges).toHaveLength(2);
    expect(hidden.edges.every((edge) => edge.source === 1)).toBe(true);
    expect(projector.project(graph.eligibleIds, new Set(["a"]), true).edges).toEqual(graph.edges);
    expect(graph.edges).toHaveLength(3);
  });

  it("retains chosen isolates and reuses an unchanged isolated-node result", () => {
    const graph = projectGraph(
      dataset([node("a", 0), node("b", 1), node("isolate", 2)], [["a", "b"]]),
      filters(),
    );
    const projector = createViewProjector(graph);
    const background = new Set(["a", "b", "isolate"]);
    const chosen = new Set(["a"]);
    const hidden = projector.project(background, chosen, true);
    expect(ids(hidden)).toEqual(["a", "b"]);
    expect(projector.project(background, chosen, true)).toBe(hidden);
    const kept = projector.project(background, new Set(["a", "isolate"]), true);
    expect(ids(kept)).toEqual(["a", "b", "isolate"]);
    expect(kept.edges).toBe(hidden.edges);
    expect(projector.project(background, new Set(["a", "isolate"]), false)).toBe(kept);
  });

  it("does not reuse previous-revision labels, edge weights or provenance just because IDs match", () => {
    const before = projectGraph(
      dataset([node("a", 0, { label: "Before" }), node("b", 1)], [["a", "b", "reference", 1]]),
      filters(),
    );
    const after = projectGraph(
      dataset([node("a", 0, { label: "After" }), node("b", 1)], [["a", "b", "reference", 9]]),
      filters(),
    );
    const background = new Set(["a", "b"]);
    const chosen = new Set(["a"]);
    const oldView = createViewProjector(before).project(background, chosen, false);
    const newView = createViewProjector(after).project(background, chosen, false);
    expect(newView).not.toBe(oldView);
    expect(newView.nodes[0].label).toBe("After");
    expect(newView.edges[0].weight).toBe(9);
    expect(newView.edges[0].provenance?.[0].weight).toBe(9);
    expect(oldView.nodes[0].label).toBe("Before");
    expect(oldView.edges[0].weight).toBe(1);
  });
});
const ids = (graph: GraphView) => graph.nodes.map((item) => item.id).sort();
const pairs = (graph: GraphView, kind: GraphEdgeKind) => {
  const byIndex = new Map(graph.nodes.map((item) => [item.index, item.id]));
  return graph.edges
    .filter((edge) => edge.kind === kind)
    .map((edge) => `${byIndex.get(edge.source)}>${byIndex.get(edge.target)}`)
    .sort();
};

// A small test-side traversal oracle exercises the actual numeric topology.
// Expected distances and memberships below come from the explicit source cases.
function reached(
  graph: GraphView,
  roots: string[],
  depth: number,
  direction: "out" | "in" | "both" = "out",
) {
  const topology = numericTopology(graph);
  let frontier = new Set(roots.map((id) => topology.idToDense.get(id)!));
  const found = new Set(frontier);
  for (let step = 0; step < depth; step++) {
    const next = new Set<number>();
    for (let index = 0; index < topology.endpoints.length; index += 2) {
      const from = topology.endpoints[index];
      const to = topology.endpoints[index + 1];
      if (direction !== "in" && frontier.has(from) && !found.has(to)) next.add(to);
      if (direction !== "out" && frontier.has(to) && !found.has(from)) next.add(from);
    }
    for (const member of next) found.add(member);
    frontier = next;
  }
  return new Set([...found].map((dense) => topology.denseToSource[dense]));
}

// Independent shortest-path oracle over the exact dense topology sent to the Worker.
function shortestPath(
  graph: GraphView,
  sourceId: string,
  targetId: string,
  direction: "out" | "in" | "both",
): string[] | null {
  const topology = numericTopology(graph);
  const source = topology.idToDense.get(sourceId);
  const target = topology.idToDense.get(targetId);
  if (source === undefined || target === undefined) return null;
  const previous = new Map<number, number | null>([[source, null]]);
  const queue = [source];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    if (current === target) {
      const path: string[] = [];
      for (let item: number | null = current; item !== null; item = previous.get(item)!)
        path.push(graph.nodes[item].id);
      return path.reverse();
    }
    const add = (next: number) => {
      if (previous.has(next)) return;
      previous.set(next, current);
      queue.push(next);
    };
    for (let index = 0; index < topology.endpoints.length; index += 2) {
      const from = topology.endpoints[index];
      const to = topology.endpoints[index + 1];
      if (direction !== "in" && from === current) add(to);
      if (direction !== "out" && to === current) add(from);
    }
  }
  return null;
}

describe("conservative document-only filters", () => {
  it("defaults to document references and projects native types without admitting database entities or future types", () => {
    const data = dataset(
      [
        node("A", 0),
        node("B", 1),
        block("paragraph", 2, "p", "A"),
        block("future", 3, "future-block-kind", "B"),
        block("carrier", 4, "av", "A"),
        node("database", 5, { entity: "database", rootId: undefined }),
        node("item", 6, { entity: "database-item", rootId: undefined }),
      ],
      [
        ["paragraph", "future", "reference", 2],
        ["A", "B", "hierarchy"],
        ["carrier", "database", "database-embedding"],
        ["database", "item", "database-membership"],
        ["item", "B", "database-binding"],
      ],
    );
    const graph = projectGraph(data, DEFAULT_FILTERS);
    expect(ids(graph)).toEqual(["A", "B"]);
    expect(graph.edges).toHaveLength(1);
    expect(pairs(graph, "reference")).toEqual(["A>B"]);
    expect(graph.edges[0]).toMatchObject({
      weight: 2,
      provenance: [{ sourceId: "paragraph", targetId: "future", kind: "reference", weight: 2 }],
    });
    expect(graph.representatives.get("future")).toBe("B");
    expect(graph.representatives.has("database")).toBe(false);
    expect(graph.representatives.has("item")).toBe(false);
    expect(DEFAULT_FILTERS.mentions).toBe("off");
    expect(ids(projectGraph(data, { ...DEFAULT_FILTERS, hiddenTypes: ["d"] }))).toEqual(["A", "B"]);

    const custom = projectGraph(data, filters({ hiddenTypes: ["p"] }));
    expect(ids(custom)).toEqual(["A", "B", "carrier", "database", "future", "item"]);
    expect(pairs(custom, "reference")).toEqual(["A>future"]);
    expect(pairs(custom, "database-membership")).toEqual(["database>item"]);
  });

  it("keeps only in-scope source facts when every content type projects onto the same document", () => {
    const data = dataset(
      [
        node("D", 0),
        block("scope", 1, "h", "D"),
        block("first", 2, "future-block-kind", "D", "scope"),
        block("second", 3, "p", "D", "scope"),
        block("sibling", 4, "future-block-kind", "D"),
        block("removed", 5, "p", "D", "scope"),
      ],
      [
        ["first", "second", "reference", 2],
        ["first", "sibling", "reference", 9],
        ["sibling", "second", "reference", 10],
        ["D", "first", "reference", 11],
        ["removed", "second", "reference", 12],
      ],
    );
    const scoped = { ...DEFAULT_FILTERS, scopeId: "scope", excludeIds: ["removed"] };
    const graph = projectGraph(data, scoped);
    expect(ids(graph)).toEqual(["D"]);
    expect(pairs(graph, "reference")).toEqual(["D>D"]);
    expect(graph.edges[0]).toMatchObject({
      weight: 2,
      provenance: [{ sourceId: "first", targetId: "second", kind: "reference", weight: 2 }],
    });
    expect(graph.sourceIds).toEqual(new Set(["scope", "first", "second"]));
    expect(scopeBackground(data, graph, "scope", true)).toEqual(new Set(["D"]));
    expect(resolveOpenBlock("first", data, graph)).toBe("first");
    expect(resolveOpenBlock("sibling", data, graph)).toBeNull();
    expect(resolveOpenBlock("removed", data, graph)).toBeNull();
    expect(projectGraph(data, { ...scoped, excludeIds: ["D"] }).nodes).toEqual([]);
  });
});

describe("source exclusion and current endpoint projection", () => {
  it.each([
    [[], "a>c"],
    [["l"], "A>c"],
    [["p"], "a>C"],
    [["l", "p"], "A>C"],
  ] as [string[], string][])(
    "projects hidden types %j directly to their owning documents",
    (hiddenTypes, expected) => {
      const data = dataset(
        [
          node("A", 10),
          node("C", 80),
          block("visible-parent", 25, "s", "A"),
          block("a", 40, "l", "A", "visible-parent"),
          block("c", 100, "p", "C"),
        ],
        [["a", "c"]],
      );
      const graph = projectGraph(data, filters({ hiddenTypes }));
      expect(pairs(graph, "reference")).toEqual([expected]);
      expect(graph.edges[0].provenance).toEqual([
        { sourceId: "a", targetId: "c", kind: "reference", weight: 1 },
      ]);
      expect(graph.eligibleIds.has("a")).toBe(!hiddenTypes.includes("l"));
      expect(pairs(graph, "reference")).not.toContain("visible-parent>c");
      expect(data.edges[0].source).toBe(40);
    },
  );

  it("excludes a subtree before its hidden references can return as document edges", () => {
    const data = dataset(
      [
        node("A", 0),
        node("C", 1),
        block("removed", 2, "l", "A"),
        block("removed-child", 3, "p", "A", "removed"),
        block("kept", 4, "l", "A"),
        block("target", 5, "p", "C"),
      ],
      [
        ["removed", "target", "reference", 2],
        ["removed-child", "target", "reference", 3],
        ["kept", "target"],
      ],
    );
    const graph = projectGraph(data, filters({ excludeIds: ["removed"], hiddenTypes: ["l"] }));
    expect(graph.excludedIds).toEqual(new Set(["removed", "removed-child"]));
    expect(pairs(graph, "reference")).toEqual(["A>target"]);
    expect(graph.edges[0].weight).toBe(1);
    expect(graph.edges[0].provenance).toEqual([
      { sourceId: "kept", targetId: "target", kind: "reference", weight: 1 },
    ]);
    expect(graph.representatives.has("removed")).toBe(false);
    expect(graph.representatives.has("removed-child")).toBe(false);
  });

  it("combines projected references once while retaining every original source relationship", () => {
    const data = dataset(
      [node("A", 0), node("C", 1), block("a1", 2, "l", "A"), block("a2", 3, "l", "A")],
      [
        ["a1", "C", "reference", 2],
        ["a2", "C", "reference", 3],
      ],
    );
    const graph = projectGraph(data, filters({ hiddenTypes: ["l"] }));
    expect(pairs(graph, "reference")).toEqual(["A>C"]);
    expect(graph.edges[0].weight).toBe(5);
    expect(graph.edges[0].provenance).toEqual([
      { sourceId: "a1", targetId: "C", kind: "reference", weight: 2 },
      { sourceId: "a2", targetId: "C", kind: "reference", weight: 3 },
    ]);
    expect(data.edges.map((edge) => edge.weight)).toEqual([2, 3]);
    expect(pairs(projectGraph(data, filters()), "reference")).toEqual(["a1>C", "a2>C"]);
  });

  it("keeps the source facts when both endpoints project to the same document", () => {
    const data = dataset(
      [node("A", 0), block("a", 1, "l", "A"), block("b", 2, "l", "A")],
      [["a", "b"]],
    );
    const graph = projectGraph(data, filters({ hiddenTypes: ["l"] }));
    expect(pairs(graph, "reference")).toEqual(["A>A"]);
    expect(graph.edges[0].provenance?.[0]).toEqual({
      sourceId: "a",
      targetId: "b",
      kind: "reference",
      weight: 1,
    });
  });

  it("removes a hidden original selection even though its document now represents its references", () => {
    const data = dataset(
      [node("A", 0), block("a", 1, "l", "A"), node("target", 2)],
      [["a", "target"]],
    );
    const selection = selectNode(EMPTY_SELECTION, "a", true);
    const projected = projectGraph(data, filters({ hiddenTypes: ["l"] }));
    expect(projected.representatives.get("a")).toBe("A");
    expect(retainSelection(selection, projected.eligibleIds)).toEqual(EMPTY_SELECTION);
    expect(pairs(projected, "reference")).toEqual(["A>target"]);
  });

  it("allows a two-hop route through a current document representative despite disconnected raw members", () => {
    const data = dataset(
      [
        node("x", 10),
        node("A", 25),
        node("y", 80),
        block("a1", 100, "l", "A"),
        block("a2", 120, "l", "A"),
      ],
      [
        ["x", "a1"],
        ["a2", "y"],
      ],
    );
    const raw = projectGraph(data, filters());
    expect(reached(raw, ["x"], 10)).toEqual(new Set([10, 100]));
    const current = projectGraph(data, filters({ hiddenTypes: ["l"] }));
    expect(pairs(current, "reference")).toEqual(["A>y", "x>A"]);
    expect(reached(current, ["x"], 1)).toEqual(new Set([10, 25]));
    expect(reached(current, ["x"], 2)).toEqual(new Set([10, 25, 80]));
    expect(reached(current, ["A"], 1)).toEqual(new Set([25, 80]));
    const topology = numericTopology(current);
    expect(topology.denseToSource).toEqual([10, 25, 80]);
    expect([...topology.endpoints]).toEqual([0, 1, 1, 2]);
  });
});

describe("optional virtual containment", () => {
  const searchTree = () =>
    dataset(
      [
        node("D", 0),
        block("H", 1, "h", "D"),
        block("list", 2, "l", "D", "H"),
        block("item", 3, "i", "D", "list"),
        block("child", 4, "p", "D", "item"),
        node("target", 5),
      ],
      [
        ["list", "target"],
        ["item", "target"],
      ],
    );

  it("connects search hits through unmatched containers without importing their nodes or references", () => {
    const data = searchTree();
    const hits = new Set(["D", "H", "child", "target"]);
    const disabled = projectGraph(data, filters(), hits);
    const graph = projectGraph(data, filters({ hierarchy: true }), hits);
    expect(ids(graph)).toEqual(ids(disabled));
    expect(graph.sourceIds).toEqual(hits);
    expect(pairs(graph, "reference")).toEqual([]);
    expect(pairs(disabled, "hierarchy")).toEqual([]);
    expect(pairs(graph, "hierarchy")).toEqual(["D>H", "H>child"]);
    expect(graph.edges.find((edge) => edge.target === 4)?.provenance).toEqual([
      { sourceId: "H", targetId: "child", kind: "hierarchy", weight: 1, viaIds: ["list", "item"] },
    ]);
    expect(reached(graph, ["H"], 1)).toEqual(new Set([1, 4]));
    expect(shortestPath(graph, "H", "child", "out")).toEqual(["H", "child"]);
  });

  it("stops at the nearest visible hit and composes with type-hidden matched containers", () => {
    const data = searchTree();
    const hits = new Set(["H", "list", "child"]);
    const graph = projectGraph(data, filters({ hierarchy: true }), hits);
    expect(pairs(graph, "hierarchy")).toEqual(["H>list", "list>child"]);
    expect(graph.edges.find((edge) => edge.target === 4)?.provenance?.[0]?.viaIds).toEqual([
      "item",
    ]);
    const hidden = projectGraph(data, filters({ hierarchy: true, hiddenTypes: ["l"] }), hits);
    expect(pairs(hidden, "hierarchy")).toEqual(["H>child"]);
    expect(hidden.edges[0].provenance?.[0]?.viaIds).toEqual(["list", "item"]);
  });

  it("keeps scope, child-document, notebook and exclusion boundaries while tracing unmatched ancestors", () => {
    const data = searchTree();
    const hits = new Set(["H", "child"]);
    expect(
      pairs(projectGraph(data, filters({ hierarchy: true, scopeId: "list" }), hits), "hierarchy"),
    ).toEqual([]);
    expect(
      ids(projectGraph(data, filters({ hierarchy: true, excludeIds: ["item"] }), hits)),
    ).toEqual(["H"]);
    const otherNotebook = {
      ...data,
      nodes: data.nodes.map((node) => (node.id === "item" ? { ...node, notebook: "other" } : node)),
    };
    expect(
      pairs(
        projectGraph(otherNotebook, filters({ hierarchy: true, notebook: "book" }), hits),
        "hierarchy",
      ),
    ).toEqual([]);
    const documents = dataset(
      [node("D", 0), node("subdoc", 1), block("child", 2, "p", "subdoc")],
      [["D", "subdoc", "hierarchy"]],
    );
    expect(
      ids(
        projectGraph(
          documents,
          filters({ hierarchy: true, scopeId: "D", includeChildDocuments: false }),
          new Set(["D", "child"]),
        ),
      ),
    ).toEqual(["D"]);
  });

  it("does not use an unmatched document representative as a containment source", () => {
    const graph = projectGraph(
      searchTree(),
      filters({ hierarchy: true, hiddenTypes: ["p"] }),
      new Set(["H", "child"]),
    );
    expect(ids(graph)).toEqual(["D", "H"]);
    expect(pairs(graph, "hierarchy")).toEqual([]);
    expect(graph.sourceIds.has("D")).toBe(false);
  });

  it("terminates a cycle through unmatched parents without inventing a connection", () => {
    const data = searchTree();
    data.nodes.find((node) => node.id === "list")!.parentId = "item";
    const graph = projectGraph(data, filters({ hierarchy: true }), new Set(["H", "child"]));
    expect(pairs(graph, "hierarchy")).toEqual([]);
  });

  it("includes each parent-to-child edge as one hop only while containment is enabled", () => {
    const data = dataset(
      [
        node("x", 0),
        node("D", 1),
        block("B", 2, "s", "D"),
        block("c", 3, "p", "D", "B"),
        node("y", 4),
      ],
      [
        ["x", "B"],
        ["c", "y"],
      ],
    );
    const disabled = projectGraph(data, filters({ hierarchy: false }));
    const enabled = projectGraph(data, filters({ hierarchy: true }));
    expect(ids(disabled)).toEqual(ids(enabled));
    expect(pairs(disabled, "hierarchy")).toEqual([]);
    expect(pairs(enabled, "hierarchy")).toEqual(["B>c", "D>B"]);
    expect(reached(disabled, ["x"], 10)).toEqual(new Set([0, 2]));
    expect(reached(enabled, ["x"], 2)).toEqual(new Set([0, 2, 3]));
    expect(reached(enabled, ["x"], 3)).toEqual(new Set([0, 2, 3, 4]));
    expect(reached(enabled, ["y"], 3, "in")).toEqual(new Set([4, 3, 2, 0, 1]));
    expect(pairs(enabled, "reference")).toEqual(["c>y", "x>B"]);
  });

  it("keeps visible children and reconnects containment through hidden parents with structural provenance", () => {
    const data = dataset(
      [
        node("D", 0),
        block("H", 1, "h", "D"),
        block("outer", 2, "s", "D", "H"),
        block("inner", 3, "l", "D", "outer"),
        block("child", 4, "p", "D", "inner"),
        node("target", 5),
      ],
      [
        ["inner", "target"],
        ["child", "target"],
      ],
    );
    const graph = projectGraph(data, filters({ hierarchy: true, hiddenTypes: ["s", "l"] }));
    expect(ids(graph)).toEqual(["D", "H", "child", "target"]);
    expect(pairs(graph, "reference")).toEqual(["D>target", "child>target"]);
    expect(pairs(graph, "hierarchy")).toEqual(["D>H", "H>child"]);
    const connection = graph.edges.find((edge) => edge.kind === "hierarchy" && edge.target === 4)!;
    expect(connection.provenance).toEqual([
      {
        sourceId: "H",
        targetId: "child",
        kind: "hierarchy",
        weight: 1,
        viaIds: ["outer", "inner"],
      },
    ]);
    expect(reached(graph, ["H"], 1)).toEqual(new Set([1, 4]));
  });
});

describe("contained background and chosen exploration roots", () => {
  it("retains the complete bounded background while depth changes only chosen-root highlights", () => {
    const data = dataset(
      [
        node("D", 0),
        block("seed", 1, "p", "D"),
        block("background", 2, "p", "D"),
        node("outside-choice", 3),
        node("near", 4),
        node("far", 5),
        node("other-near", 6),
        node("decoy", 7),
      ],
      [
        ["seed", "background"],
        ["seed", "near"],
        ["near", "far"],
        ["outside-choice", "other-near"],
        ["background", "decoy"],
      ],
    );
    const graph = projectGraph(data, filters({ scopeId: "D" }));
    const background = graph.eligibleIds;
    const chosen = new Set(["seed"]);
    expect(background).toEqual(new Set(["D", "seed", "background"]));
    const view = scopeGraph(graph, background, chosen, false);
    expect(ids(view)).toEqual(["D", "background", "seed"]);
    expect(chosen).toEqual(new Set(["seed"]));
    expect(reached(graph, ["seed"], 0)).toEqual(new Set([1]));
    expect(reached(graph, ["seed"], 1)).toEqual(new Set([1, 2]));
    expect(reached(graph, ["seed"], 100)).toEqual(new Set([1, 2]));
    expect(ids(view)).not.toContain("decoy");
    expect(pairs(view, "reference")).toEqual(["seed>background"]);
  });

  it("hides current isolates while retaining eligible chosen members", () => {
    const data = dataset(
      [node("background-isolate", 0), node("chosen-isolate", 1), node("u", 2), node("v", 3)],
      [["u", "v"]],
    );
    const graph = projectGraph(data, filters());
    const background = new Set(["background-isolate", "chosen-isolate", "u", "v"]);
    const chosen = new Set(["chosen-isolate"]);
    expect(ids(scopeGraph(graph, background, chosen, false))).toEqual([
      "background-isolate",
      "chosen-isolate",
      "u",
      "v",
    ]);
    const view = scopeGraph(graph, background, chosen, true);
    expect(ids(view)).toEqual(["chosen-isolate", "u", "v"]);
    expect(pairs(view, "reference")).toEqual(["u>v"]);
  });

  it.each([true, false])(
    "honors includeChildDocuments=%s independently of containment edge visibility",
    (includeChildDocuments) => {
      const data = dataset(
        [
          node("A", 0),
          block("a", 1, "p", "A"),
          node("B", 2, { parentId: "A" }),
          block("b", 3, "p", "B"),
          node("unrelated", 4),
        ],
        [],
      );
      const expected = includeChildDocuments ? ["A", "a", "B", "b"] : ["A", "a"];
      expect(containedIds(data, "A", includeChildDocuments)).toEqual(new Set(expected));
      const hidden = projectGraph(
        data,
        filters({ scopeId: "A", includeChildDocuments, hierarchy: false, hiddenTypes: ["p"] }),
      );
      expect(scopeBackground(data, hidden, "A", includeChildDocuments)).toEqual(
        new Set(includeChildDocuments ? ["A", "B"] : ["A"]),
      );
    },
  );

  it("does not import siblings when the owning document represents hidden content inside a block scope", () => {
    const data = dataset(
      [
        node("D", 0),
        block("scope", 1, "h", "D"),
        block("hidden", 2, "p", "D", "scope"),
        block("sibling", 3, "s", "D"),
      ],
      [],
    );
    const graph = projectGraph(data, filters({ scopeId: "scope", hiddenTypes: ["p"] }));
    const background = scopeBackground(data, graph, "scope", true);
    expect(background).toEqual(new Set(["scope", "D"]));
    expect(ids(scopeGraph(graph, background, new Set(), false))).toEqual(["D", "scope"]);
  });
});

describe("strict source scope before projection and traversal", () => {
  it.each(["out", "in", "both"] as const)(
    "does not leave and re-enter B during %s traversal or shortest paths",
    (direction) => {
      const data = dataset(
        [
          node("D", 0),
          block("a", 10, "p", "D"),
          block("b", 20, "p", "D"),
          node("child-doc", 30, { parentId: "D" }),
          block("child-bridge", 40, "p", "child-doc"),
          node("outside", 90),
        ],
        [
          ["a", "child-bridge"],
          ["child-bridge", "b"],
          ["a", "outside"],
          ["outside", "b"],
          ["b", "b"],
        ],
      );
      const source = direction === "in" ? "b" : "a";
      const target = direction === "in" ? "a" : "b";
      expect(shortestPath(projectGraph(data, filters()), source, target, direction)).not.toBeNull();
      const bounded = projectGraph(data, filters({ scopeId: "D", includeChildDocuments: false }));
      expect(ids(bounded)).toEqual(["D", "a", "b"]);
      expect([...numericTopology(bounded).endpoints]).toEqual([2, 2]);
      expect(shortestPath(bounded, source, target, direction)).toBeNull();
      expect(reached(bounded, [source], 100, direction)).toEqual(
        new Set([source === "a" ? 10 : 20]),
      );
      const expandedScope = projectGraph(
        data,
        filters({ scopeId: "D", includeChildDocuments: true }),
      );
      expect(shortestPath(expandedScope, source, target, direction)).toEqual(
        direction === "in" ? ["b", "child-bridge", "a"] : ["a", "child-bridge", "b"],
      );
      expect(ids(expandedScope)).not.toContain("outside");
    },
  );

  it("keeps a document representative openable while rejecting its outside facts and hidden siblings", () => {
    const data = dataset(
      [
        node("D", 0),
        block("scope", 1, "h", "D"),
        block("a", 10, "p", "D", "scope"),
        block("b", 20, "p", "D", "scope"),
        block("hidden-in", 30, "l", "D", "scope"),
        block("hidden-out", 40, "l", "D"),
        node("outside", 50),
      ],
      [
        ["hidden-in", "b", "reference", 2],
        ["a", "hidden-out", "reference", 3],
        ["hidden-out", "b", "reference", 4],
        ["D", "a", "reference", 100],
        ["a", "D", "reference", 200],
        ["a", "outside"],
        ["outside", "b"],
        ["D", "D", "reference", 300],
      ],
    );
    const scoped = filters({ scopeId: "scope", hiddenTypes: ["l"] });
    const graph = projectGraph(data, scoped);
    expect(ids(graph)).toEqual(["D", "a", "b", "scope"]);
    expect(scopeBackground(data, graph, "scope", true)).toEqual(graph.eligibleIds);
    expect(graph.representatives.get("hidden-in")).toBe("D");
    expect(graph.representatives.has("hidden-out")).toBe(false);
    expect(graph.eligibleIds.has("hidden-in")).toBe(false);
    expect(retainSelection(selectNode(EMPTY_SELECTION, "D"), graph.eligibleIds).chosenIds).toEqual([
      "D",
    ]);
    expect(resolveOpenBlock("D", data, graph)).toBe("D");
    expect(resolveOpenBlock("hidden-in", data, graph)).toBe("hidden-in");
    expect(resolveOpenBlock("hidden-out", data, graph)).toBeNull();
    expect(pairs(graph, "reference")).toEqual(["D>b"]);
    expect(graph.edges[0]).toMatchObject({
      weight: 2,
      provenance: [{ sourceId: "hidden-in", targetId: "b", kind: "reference", weight: 2 }],
    });
    for (const direction of ["out", "in", "both"] as const)
      expect(
        shortestPath(
          graph,
          direction === "in" ? "b" : "a",
          direction === "in" ? "a" : "b",
          direction,
        ),
      ).toBeNull();

    const insideReferences = dataset(data.nodes, [
      ["a", "hidden-in"],
      ["hidden-in", "b"],
    ]);
    expect(shortestPath(projectGraph(insideReferences, scoped), "a", "b", "out")).toEqual([
      "a",
      "D",
      "b",
    ]);
    const withHierarchy = projectGraph(data, { ...scoped, hierarchy: true });
    expect(pairs(withHierarchy, "hierarchy")).toEqual(["scope>a", "scope>b"]);
    expect(
      withHierarchy.edges
        .filter((edge) => edge.kind === "hierarchy")
        .every((edge) => edge.provenance?.every((origin) => origin.sourceId === "scope")),
    ).toBe(true);
    const excluded = projectGraph(data, { ...scoped, excludeIds: ["hidden-in"] });
    expect(ids(excluded)).toEqual(["a", "b", "scope"]);
    expect(excluded.edges).toEqual([]);
    expect(projectGraph(data, { ...scoped, excludeIds: ["scope"] }).nodes).toEqual([]);
    expect(projectGraph(data, { ...scoped, excludeIds: ["D"] }).nodes).toEqual([]);
  });

  it("preserves in-scope projected self references without importing an outside source with the same representative", () => {
    const data = dataset(
      [
        node("D", 0),
        block("scope", 1, "h", "D"),
        block("first", 2, "l", "D", "scope"),
        block("second", 3, "l", "D", "scope"),
        block("sibling", 4, "l", "D"),
      ],
      [
        ["first", "second", "reference", 2],
        ["first", "sibling", "reference", 9],
      ],
    );
    const graph = projectGraph(data, filters({ scopeId: "scope", hiddenTypes: ["l"] }));
    expect(pairs(graph, "reference")).toEqual(["D>D"]);
    expect(graph.edges[0]).toMatchObject({
      weight: 2,
      provenance: [{ sourceId: "first", targetId: "second", kind: "reference", weight: 2 }],
    });
  });

  it("does not invent database membership inside native scope and retains notebook-filtered databases without that scope", () => {
    const data = dataset(
      [
        node("D", 0),
        block("carrier", 1, "av", "D"),
        block("inside", 2, "p", "D"),
        node("other", 3, { notebook: "other-book" }),
        node("av:db", 4, { entity: "database", rootId: undefined, databaseId: "db", notebook: "" }),
        node("item:inside", 5, {
          entity: "database-item",
          rootId: undefined,
          databaseId: "db",
          boundBlockId: "inside",
          notebook: "",
        }),
        node("item:detached", 6, {
          entity: "database-item",
          rootId: undefined,
          databaseId: "db",
          notebook: "",
        }),
        node("item:other", 7, {
          entity: "database-item",
          rootId: undefined,
          databaseId: "db",
          boundBlockId: "other",
          notebook: "",
        }),
      ],
      [
        ["carrier", "av:db", "database-embedding"],
        ["av:db", "item:inside", "database-membership"],
        ["av:db", "item:detached", "database-membership"],
        ["av:db", "item:other", "database-membership"],
        ["item:inside", "inside", "database-binding"],
        ["item:other", "other", "database-binding"],
        ["item:inside", "item:detached", "database-relation"],
        ["item:detached", "item:other", "database-relation"],
        ["carrier", "inside"],
      ],
    );
    const scoped = projectGraph(data, filters({ scopeId: "D", notebook: "book", hierarchy: true }));
    expect(ids(scoped)).toEqual(["D", "carrier", "inside"]);
    expect(scopeBackground(data, scoped, "D", true)).toEqual(scoped.eligibleIds);
    expect(scoped.edges.map((edge) => edge.kind).sort()).toEqual([
      "hierarchy",
      "hierarchy",
      "reference",
    ]);
    expect(pairs(scoped, "hierarchy")).toEqual(["D>carrier", "D>inside"]);
    const notebook = projectGraph(data, filters({ notebook: "book" }));
    expect(ids(notebook)).toEqual([
      "D",
      "av:db",
      "carrier",
      "inside",
      "item:detached",
      "item:inside",
    ]);
    for (const kind of [
      "database-embedding",
      "database-membership",
      "database-binding",
      "database-relation",
    ] as const)
      expect(pairs(notebook, kind).length).toBeGreaterThan(0);
    expect(shortestPath(notebook, "carrier", "item:detached", "out")).toEqual([
      "carrier",
      "av:db",
      "item:detached",
    ]);
    expect(shortestPath(scoped, "carrier", "item:detached", "out")).toBeNull();
    expect(projectGraph(data, filters({ scopeId: "D", notebook: "other-book" })).nodes).toEqual([]);
    expect(projectGraph(data, filters({ scopeId: "missing" })).nodes).toEqual([]);
    expect(projectGraph(data, filters({ scopeId: "av:db" })).nodes).toEqual([]);
  });
});

describe("database items under source exclusions", () => {
  it("does not restore an excluded bound item through a shared database or item relation", () => {
    const data = dataset(
      [
        node("removed-doc", 0),
        block("removed-block", 1, "p", "removed-doc"),
        node("kept-doc", 2),
        node("av:db", 3, {
          entity: "database",
          blockType: undefined,
          rootId: undefined,
          databaseId: "db",
        }),
        node("item:removed", 4, {
          entity: "database-item",
          rootId: undefined,
          boundBlockId: "removed-block",
          databaseId: "db",
          itemId: "removed",
        }),
        node("item:kept", 5, {
          entity: "database-item",
          rootId: undefined,
          boundBlockId: "kept-doc",
          databaseId: "db",
          itemId: "kept",
        }),
        node("item:detached", 6, {
          entity: "database-item",
          rootId: undefined,
          databaseId: "db",
          itemId: "detached",
        }),
      ],
      [
        ["av:db", "item:removed", "database-membership"],
        ["av:db", "item:kept", "database-membership"],
        ["av:db", "item:detached", "database-membership"],
        ["item:removed", "removed-block", "database-binding"],
        ["item:kept", "kept-doc", "database-binding"],
        ["item:kept", "item:removed", "database-relation"],
      ],
    );
    const graph = projectGraph(data, filters({ excludeIds: ["removed-doc"], hiddenTypes: ["p"] }));
    expect(ids(graph)).toEqual(["av:db", "item:detached", "item:kept", "kept-doc"]);
    expect(pairs(graph, "database-relation")).toEqual([]);
    expect(pairs(graph, "database-binding")).toEqual(["item:kept>kept-doc"]);
    expect(pairs(graph, "database-membership")).toEqual(["av:db>item:detached", "av:db>item:kept"]);
    expect(graph.representatives.has("item:removed")).toBe(false);
    expect(graph.nodes.find((item) => item.id === "item:detached")?.rootId).toBeUndefined();
  });
});
