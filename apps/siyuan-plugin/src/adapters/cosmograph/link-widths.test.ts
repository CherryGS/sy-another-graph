import { expect, it } from "vitest";
import { LinkWidths } from "./link-widths";

it("caps logarithmic emphasis independently per kind and keeps containment fixed", () => {
  const widths = new LinkWidths();
  for (let i = 0; i < 40; i++) widths.sample("reference", 8);
  widths.sample("reference", 1_000_000);
  widths.sample("database-relation", 256);
  widths.sample("text-mention", 1024);
  expect(widths.width("reference", 1)).toBe(1.55);
  expect(widths.width("reference", 2)).toBeCloseTo(1.55 + 0.8 / 3);
  expect(widths.width("reference", 8)).toBeCloseTo(2.35);
  expect(widths.width("reference", 1_000_000)).toBeCloseTo(2.35);
  expect(widths.width("database-relation", 4)).toBeCloseTo(0.95 + 0.6 / 4);
  expect(widths.width("text-mention", 1024)).toBeCloseTo(1.3);
  expect(widths.width("hierarchy", 1024)).toBe(widths.width("hierarchy", 1));
});
