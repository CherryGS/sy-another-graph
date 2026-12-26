import { describe, expect, it } from "vitest";
import { NODE_TYPE_COLORS, nodeColor, nodeTypeColor } from "./node-colors";

const node = {
  id: "a",
  index: 0,
  label: "Node",
  notebook: "book",
  path: "/root/concepts.sy",
  degree: 4,
  color: "#abcdef",
};

describe("node colors", () => {
  it("assigns stable type colors across filtering, notebooks, and degree changes", () => {
    expect(new Set(Object.values(NODE_TYPE_COLORS)).size).toBe(
      Object.keys(NODE_TYPE_COLORS).length,
    );
    expect(nodeColor({ ...node, blockType: "p" }, "type")).toBe(NODE_TYPE_COLORS.p);
    expect(nodeColor({ ...node, blockType: "h" }, "type")).toBe(NODE_TYPE_COLORS.h);
    expect(nodeColor({ ...node, blockType: "p", notebook: "other", degree: 2000 }, "type")).toBe(
      NODE_TYPE_COLORS.p,
    );
    expect(nodeColor({ ...node, entity: "database", blockType: "p" }, "type")).toBe(
      NODE_TYPE_COLORS.database,
    );
    expect(nodeColor({ ...node, entity: "database-item" }, "type")).toBe(
      NODE_TYPE_COLORS["database-item"],
    );
    expect(nodeTypeColor("future-type")).toMatch(/^#[\da-f]{6}$/);
    expect(nodeTypeColor("constructor")).toMatch(/^#[\da-f]{6}$/);
  });
  it("groups descendants by the first branch below their root", () => {
    const concept = nodeColor(node, "branch");
    expect(nodeColor({ ...node, path: "/root/concepts/nested/note.sy" }, "branch")).toBe(concept);
    expect(nodeColor({ ...node, path: "/root/projects.sy" }, "branch")).not.toBe(concept);
    expect(nodeColor({ ...node, path: "" }, "branch")).toBe(node.color);
  });

  it("keeps overrides independent of notebook and branch assignments", () => {
    expect(nodeColor(node, "notebook", { d: "#000000" })).toBe(node.color);
    expect(nodeColor(node, "type", { d: "#000000" })).toBe("#000000");
    const colors = Array.from({ length: 100 }, (_, i) =>
      nodeColor({ ...node, path: "/root/" + i + ".sy" }, "branch"),
    );
    expect(new Set(colors).size).toBeGreaterThan(95);
  });
});
