import type { BlockRow } from "./source";

export interface IndexedBlockRow extends BlockRow {
  indexRows: number;
  indexRowid: string;
}

export const MAX_BLOCKS = 1000;
const TARGET_BYTES = 512 * 1024;
const MAX_BYTES = 2 * TARGET_BYTES;

// Wrap the ordinary keyset query so grouping and whole-row selection are identical.
// Count UTF-8 bytes including separators before packing the longest fitting prefix.
// The envelope's outer JSON escaping is separate from this inner payload budget.
export function packedBlockSql(page: string) {
  return `SELECT count(*) AS ids, sum(indexRows) AS copies, max(id) AS last,
    max(used) + 1 AS bytes, '[' || group_concat(entry) || ']' AS payload
    FROM (
      SELECT id, indexRows, entry,
        sum(length(CAST(entry AS BLOB)) + 1) OVER (ORDER BY id ROWS UNBOUNDED PRECEDING) AS used
      FROM (
        SELECT id, indexRows, json_array(id, box, path, hpath, content, type,
          root_id, parent_id, ial, markdown, indexRows, indexRowid) AS entry
        FROM (${page}) AS selected
      ) AS encoded ORDER BY id
    ) AS sized WHERE used < ${MAX_BYTES} LIMIT 1`;
}

export interface PackedPage {
  ids: number;
  copies: number;
  last: string;
  bytes: number;
  payload: string;
}

/** Check the entire batch before committing a cursor, progress or a duplicate warning. */
export function decodePackedBlocks(
  result: PackedPage[],
  cursor: string,
  high: string,
  limit: number,
) {
  if (result.length !== 1) return;
  const batch = result[0];
  if (
    typeof batch?.payload !== "string" ||
    batch.payload.length > MAX_BYTES ||
    batch.bytes > MAX_BYTES ||
    new TextEncoder().encode(batch.payload).byteLength !== batch.bytes
  )
    return;
  const rows: unknown = JSON.parse(batch.payload);
  if (!Array.isArray(rows) || !rows.length || rows.length > limit || rows.length !== batch.ids)
    return;
  const page: IndexedBlockRow[] = [];
  let copies = 0;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 12) return;
    const [
      id,
      box,
      path,
      hpath,
      content,
      type,
      root_id,
      parent_id,
      ial,
      markdown,
      indexRows,
      indexRowid,
    ] = row;
    if (
      typeof id !== "string" ||
      id <= cursor ||
      id > high ||
      typeof box !== "string" ||
      typeof path !== "string" ||
      typeof content !== "string" ||
      ![hpath, type, root_id, parent_id, ial, markdown].every(
        (value) => value === null || typeof value === "string",
      ) ||
      !Number.isSafeInteger(indexRows) ||
      indexRows < 1 ||
      typeof indexRowid !== "string" ||
      !/^-?\d{1,19}$/.test(indexRowid)
    )
      return;
    copies += indexRows;
    cursor = id;
    page.push({
      id,
      box,
      path,
      hpath,
      content,
      type,
      root_id,
      parent_id,
      ial,
      markdown,
      indexRows,
      indexRowid,
    });
  }
  if (cursor !== batch.last || !Number.isSafeInteger(copies) || copies !== batch.copies) return;
  const nextLimit = Math.min(MAX_BLOCKS, Math.floor((TARGET_BYTES * page.length) / batch.bytes));
  return { page, nextLimit };
}
