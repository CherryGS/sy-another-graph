import { describe, expect, it } from "vitest";
import { canvasClick } from "./canvas-click";

describe("canvas click meaning", () => {
  it.each([1, 2])("does not change selection or navigate for mouse button %s", (button) => {
    for (const detail of [1, 2])
      expect(canvasClick("a", { button, shiftKey: false, detail })).toEqual({ kind: "none" });
    expect(canvasClick(null, { button, shiftKey: true, detail: 1 })).toEqual({ kind: "none" });
  });
  it("opens a double-clicked node without sending a second selection mutation", () => {
    expect(canvasClick("a", { shiftKey: false, detail: 2 })).toEqual({
      kind: "open",
      id: "a",
    });
  });
  it("keeps both Shift clicks on a node even when the browser counts a double-click", () => {
    for (const detail of [1, 2]) {
      const event = { shiftKey: true, detail };
      expect(canvasClick("a", event)).toEqual({ kind: "inspect", id: "a", event });
    }
  });
  it("leaves Shift-double-click exit to the guarded blank-canvas listener", () => {
    expect(canvasClick(null, { shiftKey: true, detail: 2 })).toEqual({
      kind: "none",
    });
  });
});
