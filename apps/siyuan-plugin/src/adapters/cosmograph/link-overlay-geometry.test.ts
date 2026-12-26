import { expect, it } from "vitest";
import { chosenStrokes, overlayStrokes, strokePath } from "./link-overlay-geometry";
import type { GraphLike } from "../../core/graph/graph-lookups";

const graph: GraphLike = {
  nodes: ["a", "b", "c"].map((id, index) => ({
    id,
    index: index * 3,
    label: id,
    path: "",
    notebook: "",
  })),
  edges: [
    { source: 0, target: 3, kind: "reference", weight: 3 },
    { source: 3, target: 0, kind: "reference", weight: 1 },
    { source: 0, target: 3, kind: "hierarchy", weight: 1 },
    { source: 6, target: 3, kind: "reference", weight: 1 },
  ],
};

it("accents only directly connected choices once, independent of order and direction", () => {
  expect(chosenStrokes(graph, ["a", "missing", "c"])).toEqual([]);
  expect(chosenStrokes(graph, ["c", "b", "a"]).map((s) => [s.a, s.b])).toEqual([
    [3, 6],
    [0, 3],
  ]);
  expect(chosenStrokes(graph, ["b"])).toEqual([]);
  expect(strokePath([0, 0], [20, 0], 0, 2, 3, true)).toBe("M2 0L17 0");
});

it("draws one ordered step per traversal and distinct curves for every visible direction and kind", () => {
  const strokes = overlayStrokes(graph, ["a", "b", "c"], graph.edges[1]);
  const route = strokes.filter((s) => s.route);
  expect(route.map((s) => [s.a, s.b])).toEqual([
    [0, 3],
    [3, 6],
  ]);
  const curves = strokes.filter((s) => !s.route);
  expect(curves.map((c) => c.edge)).toEqual(graph.edges.slice(0, 3));
  expect(new Set(curves.map((c) => (c.a === 0 ? c.bend : -c.bend))).size).toBe(3);
  expect(overlayStrokes(graph, ["a", "missing", "b"])).toEqual([]);
});

it("opens evidence supporting outgoing and incoming traversal without hiding siblings", () => {
  for (const [ids, direction] of [
    [["b", "a"], "out"],
    [["a", "b"], "in"],
  ] as const) {
    const route = overlayStrokes(graph, ids, null, direction);
    expect(route).toHaveLength(1);
    expect(route[0].edge).toBe(graph.edges[1]);
    expect(route[0].relationships).toEqual(graph.edges.slice(0, 3));
    expect(overlayStrokes(graph, ids, null, "both")[0].edge).toBe(graph.edges[0]);
  }
  expect(overlayStrokes(graph, ["b", "c"], null, "out")).toEqual([]);
});

it("keeps the path outside endpoint hit areas and skips collapsed projections", () => {
  expect(strokePath([0, 0], [100, 0], 0, 8, 10)).toMatch(/^M8 0Q50 0 90 0/);
  expect(strokePath([0, 0], [2, 0], 30, 8, 10)).toBe("");
  expect(strokePath([0, 0], [NaN, 0], 0, 8, 10)).toBe("");
});
