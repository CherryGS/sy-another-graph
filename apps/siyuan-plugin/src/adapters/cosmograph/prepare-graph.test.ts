import { describe, expect, it } from "vitest";
import { tableFromIPC } from "apache-arrow";
import { DEFAULT_GRAPH_SETTINGS } from "../../workbench/presentation/settings";
import { restoreGraphIPC, prepareGraph as prepareWithEncoder } from "./prepare-graph";
import { encodeGraph } from "./encode-graph";
import type { SearchOrigins } from "../../modules/search/origins";
import type { CanvasEdge, CanvasNode } from "../../workbench/presentation/types";
import { nodeColor } from "../../workbench/presentation/node-colors";
import { getGraphLookups, pairEdges } from "../../core/graph/graph-lookups";

const prepareGraph = async (
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  signal: AbortSignal,
  origins?: SearchOrigins,
) => {
  const prepared = await prepareWithEncoder(
    nodes,
    edges,
    signal,
    async (columns) => encodeGraph(columns),
    origins,
  );
  if (!prepared.ipc) throw new Error("Expected encoded graph before upload");
  return { ...prepared, ipc: prepared.ipc };
};

function node(id: string, index: number): CanvasNode {
  return {
    id,
    index,
    label: id,
    degree: 1,
    notebook: "test",
    path: "",
    color: "#abcdef",
  };
}

describe("prepareGraph", () => {
  it("warms lookups before first interaction and shares unfiltered visible edges", async () => {
    const nodes = [node("a", 4), node("b", 9)];
    const edges: CanvasEdge[] = [{ source: 4, target: 9, kind: "reference", weight: 1 }];
    const prepared = await prepareGraph(nodes, edges, new AbortController().signal);
    expect(prepared.indexToEdge).toBe(edges);
    const graph = { nodes: prepared.indexToNode, edges: prepared.indexToEdge };
    for (const list of [nodes, edges])
      Object.defineProperty(list, Symbol.iterator, {
        value: () => {
          throw new Error("Interaction scanned the graph");
        },
      });
    expect(getGraphLookups(graph).byIndex.get(4)).toBe(nodes[0]);
    expect(pairEdges(graph, 9, 4)[0]).toBe(edges[0]);
  });

  it("sizes by distinct visible neighbors and preserves appearance across partial encodes and restore", async () => {
    const signal = new AbortController().signal;
    const nodes = [node("a", 4), node("b", 9), node("c", 13)];
    const edges: CanvasEdge[] = [
      { source: 4, target: 9, kind: "reference", weight: 100 },
      { source: 9, target: 4, kind: "reference", weight: 1 },
      { source: 4, target: 9, kind: "hierarchy", weight: 999 },
      { source: 9, target: 9, kind: "reference", weight: 1 },
      { source: 9, target: 13, kind: "database-relation", weight: 3 },
      { source: 4, target: 42, kind: "reference", weight: 1 },
    ];
    const first = await prepareGraph(nodes, edges, signal);
    expect(first.config.pointSizeBy).toBe("neighbors");
    expect(Array.from(tableFromIPC(first.ipc.points).getChild("neighbors")!)).toEqual([1, 2, 1]);
    const settings = { ...DEFAULT_GRAPH_SETTINGS, typeColors: { d: "#abcd00" } };
    const colored = await prepareWithEncoder(
      nodes,
      first.indexToEdge,
      signal,
      async (c) => encodeGraph(c),
      undefined,
      first,
      settings,
    );
    expect(colored.linkKey).toBe(first.linkKey);
    expect(tableFromIPC(colored.ipc!.points).getChild("typeColor")!.get(0)).toBe("#abcd00");
    const fixed = await prepareWithEncoder(
      nodes,
      first.indexToEdge,
      signal,
      async (c) => encodeGraph(c),
      undefined,
      colored,
      { ...settings, weightWidths: false },
    );
    expect(fixed.pointKey).toBe(colored.pointKey);
    expect(fixed.linkKey).not.toBe(colored.linkKey);
    const restored = await restoreGraphIPC(fixed, signal, async (c) => encodeGraph(c));
    expect(tableFromIPC(restored.points).getChild("typeColor")!.get(0)).toBe("#abcd00");
    const widths = tableFromIPC(restored.links).getChild("width")!;
    expect(widths.get(0)).toBe(widths.get(1));
    expect(widths.get(2)).toBeCloseTo(0.95);
  });

  it("reuses dense rows after source renumbering while replacing all UI evidence", async () => {
    const signal = new AbortController().signal;
    const edge = { source: 4, target: 9, kind: "reference" as const, weight: 2 };
    const previous = await prepareGraph([node("a", 4), node("b", 9)], [edge], signal);
    const nodes = [node("a", 9), node("b", 12)];
    const edges = [
      {
        ...edge,
        source: 9,
        target: 12,
        provenance: [{ sourceId: "changed", targetId: "b", kind: edge.kind, weight: 2 }],
      },
    ];
    const fail = async () => {
      throw new Error("unexpected encode");
    };
    const current = await prepareWithEncoder(nodes, edges, signal, fail, undefined, previous);
    expect(current.ipc).toBeNull();
    expect(current.indexToNode).toBe(nodes);
    expect(current.indexToEdge).toBe(edges);
    expect(pairEdges({ edges: current.indexToEdge }, 9, 12)[0]).toBe(edges[0]);
    expect(current.pointKey).toBe(previous.pointKey);
    expect(current.linkKey).toBe(previous.linkKey);
    await expect(
      prepareWithEncoder([nodes[0], node("b", 9)], edges, signal, fail, undefined, current),
    ).rejects.toThrow(/duplicate/i);
    const reversed = await prepareWithEncoder(
      nodes,
      [{ ...edge, source: 12, target: 9 }],
      signal,
      async (columns) => encodeGraph(columns),
      undefined,
      current,
    );
    expect(reversed.pointKey).toBe(previous.pointKey);
    expect(tableFromIPC(reversed.ipc!.links).getChild("source")!.get(0)).toBe("b");
  });

  it("invalidates exactly the affected streams for changed visual inputs", async () => {
    const signal = new AbortController().signal;
    const nodes = [node("a", 4), node("b", 9)];
    const edges: CanvasEdge[] = [
      { source: 4, target: 9, kind: "reference", weight: 2 },
      { source: 9, target: 9, kind: "hierarchy", weight: 1 },
    ];
    const previous = await prepareGraph(nodes, edges, signal);
    const update = async (points: CanvasNode[], links: CanvasEdge[], origins?: SearchOrigins) => {
      const next = await prepareWithEncoder(
        points,
        links,
        signal,
        async (columns) => encodeGraph(columns),
        origins,
        previous,
      );
      const full = await prepareGraph(points, links, signal, origins);
      for (const key of ["points", "links"] as const) {
        const bytes = next.ipc?.[key].length ? next.ipc[key] : previous.ipc[key];
        const rows = (ipc: Uint8Array) =>
          tableFromIPC(ipc)
            .toArray()
            .map((row) => row.toJSON());
        expect(rows(bytes)).toEqual(rows(full.ipc[key]));
      }
      return [next.pointKey !== previous.pointKey, next.linkKey !== previous.linkKey];
    };
    for (const change of [
      { label: "renamed" },
      { degree: 3 },
      { color: "#123456" },
      { blockType: "p" },
      { path: "/new.sy" },
      { notebook: "other" },
    ])
      expect(await update([{ ...nodes[0], ...change }, nodes[1]], edges)).toEqual([true, false]);
    expect(await update(nodes, edges, { matches: new Set(["b"]), projected: new Map() })).toEqual([
      true,
      false,
    ]);
    expect(await update(nodes, [...edges].reverse())).toEqual([false, true]);
    expect(await update(nodes, [edges[0], { ...edges[1], kind: "text-mention" }])).toEqual([
      false,
      true,
    ]);
    expect(await update(nodes, [edges[0], { ...edges[1], source: 99 }])).toEqual([false, true]);
    expect(await update(nodes, [])).toEqual([true, true]);
    expect(await update([...nodes].reverse(), edges)).toEqual([true, true]);
    expect(await update([node("c", 4), nodes[1]], edges)).toEqual([true, true]);
  });
  it("preserves the immutable input identity used to accept current community results", async () => {
    const nodes = Object.freeze([node("a", 7), node("b", 12)]);
    const prepared = await prepareGraph(nodes, [], new AbortController().signal);
    expect(prepared.indexToNode).toBe(nodes);
    expect(prepared.indexToId).toEqual(["a", "b"]);
    // Equal IDs in a replacement input must not make an old preparation current.
    expect(prepared.indexToNode).not.toBe([...nodes]);
  });
  it("marks dense search indices without changing labels, shapes, colors, identities, or interactions", async () => {
    const nodes = [
      { ...node("ancestor", 30), degree: 500 },
      { ...node("hit", 4), label: '<img src="https://invalid.example/pixel"> & Hit' },
      node("projection", 90),
    ];
    const edges = [{ source: 30, target: 4, kind: "hierarchy" as const, weight: 1 }];
    const origins = { matches: new Set(["hit"]), projected: new Map([["projection", 2]]) };
    const marked = await prepareGraph(nodes, edges, new AbortController().signal, origins);
    const ordinary = await prepareGraph(nodes, edges, new AbortController().signal);
    const markedPoints = tableFromIPC(marked.ipc.points);
    const ordinaryPoints = tableFromIPC(ordinary.ipc.points);
    expect(marked.config.pointShapeBy).toBeUndefined();
    expect(marked.config.accentedPointIndices).toEqual([1, 2]);
    expect(ordinary.config.accentedPointIndices).toEqual([]);
    expect(marked.config.pointLabelWeightBy).toBe("labelWeight");
    expect(markedPoints.getChild("labelWeight")!.get(1)).toBeGreaterThan(
      markedPoints.getChild("labelWeight")!.get(0),
    );
    expect(Array.from(ordinaryPoints.getChild("labelWeight")!)).toEqual(
      Array.from(ordinaryPoints.getChild("degree")!),
    );
    expect(markedPoints.getChild("label")!.get(1)).toBe(
      "&lt;img src=&quot;https://invalid.example/pixel&quot;&gt; &amp; Hit",
    );
    expect(markedPoints.getChild("label")!.get(2)).toBe("projection");
    expect(marked.indexToLabel).toEqual(nodes.map((node) => node.label));
    expect(marked.indexToId).toEqual(ordinary.indexToId);
    expect(marked.indexToEdge).toEqual(ordinary.indexToEdge);
    for (const column of ["label", "color", "branchColor", "neighbors", "typeColor", "degree"])
      expect(Array.from(markedPoints.getChild(column)!)).toEqual(
        Array.from(ordinaryPoints.getChild(column)!),
      );
    expect(marked.config.outlinedPointIndices).toBeUndefined();
    expect(marked.searchOrigins).toBe(origins);
    expect(ordinary.searchOrigins).toBeUndefined();
  });
  it("remaps filtered stable indices to dense points and removes dangling links", async () => {
    const result = await prepareGraph(
      [node("gamma", 18), node("alpha", 3)],
      [
        { source: 3, target: 18, kind: "reference", weight: 2 },
        { source: 4, target: 18, kind: "hierarchy", weight: 1 },
        { source: 18, target: 3, kind: "hierarchy", weight: 1 },
      ],
      new AbortController().signal,
    );
    expect(result.indexToId).toEqual(["gamma", "alpha"]);
    expect(result.idToIndex.get("alpha")).toBe(1);
    expect(result.linksCount).toBe(2);
    const points = tableFromIPC(result.ipc.points);
    const links = tableFromIPC(result.ipc.links);
    expect(Array.from(points.getChild("index")!)).toEqual([0, 1]);
    expect(Array.from(links.getChild("sourceIndex")!)).toEqual([1, 0]);
    expect(Array.from(links.getChild("targetIndex")!)).toEqual([0, 1]);
    expect(Array.from(links.getChild("source")!)).toEqual(["alpha", "gamma"]);
    expect(Array.from(links.getChild("target")!)).toEqual(["gamma", "alpha"]);
    expect(Array.from(links.getChild("color")!)).toEqual(["#91b7df", "#60728d"]);
    expect(Array.from(links.getChild("style")!)).toEqual([0, 1]);
    const widths = Array.from(links.getChild("width")!) as number[];
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(widths[0]).toBeGreaterThanOrEqual(1.55);
    expect(widths[0]).toBeLessThanOrEqual(2.35);
    expect(result.config.linkWidthStrategy).toBe("direct");
    expect(result.config.linkStyleBy).toBe("style");
  });

  it("shares one endpoint dictionary on dense graphs and omits isolated IDs on sparse ones", async () => {
    const nodes = Array.from({ length: 256 }, (_, i) => node(`document-${i}`, i));
    const edges = nodes.map((_, i) => ({
      source: i,
      target: (i + 1) % nodes.length,
      kind: "reference" as const,
      weight: 1,
    }));
    const signal = new AbortController().signal;
    const dense = tableFromIPC((await prepareGraph(nodes, edges, signal)).ipc.links);
    const dictionary = dense.getChild("source")!.data[0].dictionary;
    expect(dictionary).toBeDefined();
    expect(dense.getChild("target")!.data[0].dictionary).toBe(dictionary);
    const sparse = tableFromIPC((await prepareGraph(nodes, edges.slice(0, 128), signal)).ipc.links);
    expect(sparse.getChild("source")!.type.toString()).toBe("Utf8");
    expect(sparse.getChild("target")!.get(127)).toBe("document-128");
  });

  it("supports a graph containing nodes without any visible edges", async () => {
    const result = await prepareGraph([node("alpha", 3)], [], new AbortController().signal);
    expect(result.pointsCount).toBe(1);
    expect(result.linksCount).toBe(0);
    const links = tableFromIPC(result.ipc.links);
    expect(links.numRows).toBe(0);
    expect(links.getChild("source")?.type.toString()).toBe("Utf8");
    expect(links.getChild("sourceIndex")?.type.toString()).toBe("Uint32");
    expect(links.getChild("width")?.type.toString()).toBe("Float32");
    expect(links.getChild("style")?.type.toString()).toBe("Uint8");
  });

  it("renders text mentions with the dotted style while retaining their exact provenance", async () => {
    const mention = {
      source: 3,
      target: 18,
      kind: "text-mention" as const,
      weight: 2,
      provenance: [
        { sourceId: "paragraph", targetId: "beta", kind: "text-mention" as const, weight: 2 },
      ],
    };
    const result = await prepareGraph(
      [node("alpha", 3), node("beta", 18)],
      [mention],
      new AbortController().signal,
    );
    const links = tableFromIPC(result.ipc.links);
    expect(Array.from(links.getChild("style")!)).toEqual([2]);
    expect(Array.from(links.getChild("color")!)).toEqual(["#d6b670"]);
    expect(result.indexToEdge[0]).toBe(mention);
  });

  it("does not publish preparation that was cancelled while yielding to the browser", async () => {
    const controller = new AbortController();
    const pending = prepareGraph([node("alpha", 3)], [], controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects duplicate IDs or source indices instead of misdirecting navigation", async () => {
    await expect(
      prepareGraph([node("alpha", 3), node("alpha", 4)], [], new AbortController().signal),
    ).rejects.toThrow("text.theGraphContainsEmptyOrDuplicateNodeIds");
    await expect(
      prepareGraph([node("alpha", 3), node("beta", 3)], [], new AbortController().signal),
    ).rejects.toThrow("text.theGraphContainsEmptyOrDuplicateNodeIds");
  });

  it("encodes HTML-capable note titles as literal label text", async () => {
    const input = {
      ...node("alpha", 3),
      label: '<img src="https://example.invalid/pixel"> A & B',
    };
    const result = await prepareGraph([input], [], new AbortController().signal);
    const points = tableFromIPC(result.ipc.points);
    expect(points.getChild("label")!.get(0)).toBe(
      "&lt;img src=&quot;https://example.invalid/pixel&quot;&gt; A &amp; B",
    );
    expect(input.label).toBe('<img src="https://example.invalid/pixel"> A & B');
  });

  it("prepares all color modes once so display controls can reuse the uploaded topology", async () => {
    const input = { ...node("alpha", 3), path: "/root/branch.sy", degree: 20 };
    const result = await prepareGraph([input], [], new AbortController().signal);
    const points = tableFromIPC(result.ipc.points);
    expect(points.getChild("color")!.get(0)).toBe(input.color);
    expect(points.getChild("branchColor")!.get(0)).toBe(nodeColor(input, "branch"));
    expect(points.getChild("degreeColor")).toBeNull();
    expect(points.getChild("typeColor")!.get(0)).toBe(nodeColor(input, "type"));
    expect(result.config.pointColorBy).toBe("typeColor");
  });

  it("keeps an exact edge-index map for filtered, projected, database and self-loop edges", async () => {
    const selfLoop = {
      source: 3,
      target: 3,
      kind: "reference" as const,
      weight: 2,
      provenance: [
        {
          sourceId: "hidden-a",
          targetId: "hidden-b",
          kind: "reference" as const,
          weight: 2,
        },
      ],
    };
    const database = {
      source: 3,
      target: 18,
      kind: "database-relation" as const,
      weight: 1,
    };
    const result = await prepareGraph(
      [node("doc", 3), node("item", 18)],
      [{ source: 99, target: 3, kind: "hierarchy", weight: 1 }, selfLoop, database],
      new AbortController().signal,
    );
    expect(result.indexToEdge).toHaveLength(2);
    expect(result.indexToEdge[0]).toBe(selfLoop);
    expect(result.indexToEdge[1]).toBe(database);
    expect(result.indexToNode[1].id).toBe("item");
    expect(Array.from(tableFromIPC(result.ipc.links).getChild("sourceIndex")!)).toEqual([0, 0]);
    expect(Array.from(tableFromIPC(result.ipc.links).getChild("targetIndex")!)).toEqual([0, 1]);
    expect(result.linksCount).toBe(2);
  });
});
