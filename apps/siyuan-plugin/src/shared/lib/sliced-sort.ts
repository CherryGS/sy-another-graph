import type { workSlices } from "./work-slices";

/** Sort an owned array in bounded runs and merge ties in input order. */
export async function slicedSort<T>(
  items: T[],
  compare: (a: T, b: T) => number,
  visit: ReturnType<typeof workSlices>,
) {
  const run = 2048;
  if (items.length <= run) return items.sort(compare);
  await visit(
    Math.ceil(items.length / run),
    (i) => {
      const start = i * run;
      const sorted = items.slice(start, start + run).sort(compare);
      for (let j = 0; j < sorted.length; j++) items[start + j] = sorted[j];
    },
    1,
  );
  let scratch = new Array<T>(items.length);
  for (let width = run; width < items.length; width *= 2) {
    let left = 0,
      right = 0,
      middle = 0,
      end = 0;
    await visit(items.length, (i) => {
      if (i === end) {
        left = i;
        middle = right = Math.min(i + width, items.length);
        end = Math.min(i + 2 * width, items.length);
      }
      scratch[i] =
        right === end || (left < middle && compare(items[left], items[right]) <= 0)
          ? items[left++]
          : items[right++];
    });
    [items, scratch] = [scratch, items];
  }
  return items;
}
