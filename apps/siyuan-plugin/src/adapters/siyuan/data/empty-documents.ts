import { workSlices } from "../../../shared/lib/work-slices";
import type { BlockRow } from "./source";

/** Document titles and child documents do not count as a document's own body.
 * Unknown/media/widget types are content, even when their plain text is empty. */
export async function emptyDocumentIds(
  blocks: readonly BlockRow[],
  visit = workSlices(new AbortController().signal),
): Promise<Set<string>> {
  const empty = new Set<string>();
  await visit(blocks.length, (i) => {
    const block = blocks[i];
    if (!block.type || block.type === "d") empty.add(block.id);
  });
  await visit(blocks.length, (i) => {
    const block = blocks[i];
    if (!block.type || block.type === "d" || !block.root_id || !empty.has(block.root_id)) return;
    if (/[^\s\u200b\ufeff]/u.test(block.content)) {
      empty.delete(block.root_id);
      return;
    }
    const container = ["l", "i", "b", "s"].includes(block.type);
    const blankText =
      ["p", "h"].includes(block.type) &&
      typeof block.markdown === "string" &&
      !/[^\s\u200b\ufeff]/u.test(block.markdown);
    if (!container && !blankText) empty.delete(block.root_id);
  });
  return empty;
}
