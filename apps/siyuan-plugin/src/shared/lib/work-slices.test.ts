import { afterEach, expect, it, vi } from "vitest";
import { workSlices } from "./work-slices";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shares time across short passes without yielding for an item count alone", async () => {
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  const pause = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("scheduler", { yield: pause });
  const visit = workSlices(new AbortController().signal);
  await visit(16384, () => {});
  expect(pause).not.toHaveBeenCalled();
  time = 5;
  await visit(10, () => {});
  expect(pause).toHaveBeenCalledOnce();
});

it("stops before visiting another batch after cancellation during a yield", async () => {
  const controller = new AbortController();
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  vi.stubGlobal("scheduler", { yield: async () => controller.abort() });
  const seen: number[] = [];
  const visit = workSlices(controller.signal);
  await expect(
    visit(
      10,
      (i) => {
        seen.push(i);
        time += 5;
      },
      2,
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(seen).toEqual([0, 1]);
});
