import { message as msg, MessageError } from "../../../core/diagnostics/message";
import type { SourceProgress } from "../../../core/diagnostics/progress";
import { api } from "./api";
import { workSlices } from "../../../shared/lib/work-slices";
import { slicedSort } from "../../../shared/lib/sliced-sort";
import { addDatabaseGraph } from "./database-source";
import { emptyDocumentIds } from "./empty-documents";
import {
  decodePackedBlocks,
  MAX_BLOCKS,
  packedBlockSql,
  type IndexedBlockRow,
  type PackedPage,
} from "./packed-blocks";
import { ReadIssueCollector } from "../../../core/diagnostics/read-issues";
import { type GraphDataset, type GraphNode, type GraphEdge } from "../../../core/graph/types";
export { api } from "./api";

/** Native SQL block identity; optional metadata also accepts legacy fixtures. */
export interface BlockRow {
  id: string;
  box: string;
  path: string;
  hpath?: string | null;
  content: string;
  type?: string;
  root_id?: string;
  parent_id?: string;
  ial?: string;
  markdown?: string;
}
interface ReferenceRow {
  source: string;
  target: string;
  weight: number;
}
interface BlockState {
  total: number;
  rows: number;
  last: string | null;
}
interface ReferenceState {
  total: number;
  high: string | null;
}
interface ReferenceWindow extends ReferenceState {
  groups: string;
}
type Progress = (message: SourceProgress) => void;

async function sql<T>(stmt: string, signal?: AbortSignal): Promise<T[]> {
  const rows = await api<T[]>("/api/query/sql", { stmt, mode: "readonly" }, signal);
  if (!Array.isArray(rows)) throw new MessageError(msg("text.theSiyuanQueryReturnedNoRows"));
  return rows;
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

const BLOCK_STATE_SQL =
  "SELECT count(DISTINCT id) AS total, count(*) AS rows, max(id) AS last FROM blocks";
const REFERENCE_STATE_SQL = "SELECT count(*) AS total, CAST(max(rowid) AS TEXT) AS high FROM refs";
const REFERENCE_BATCH_SIZE = 4096;

function checkedCount(value: unknown): number {
  const number = Number(value);
  if (value == null || !Number.isSafeInteger(number) || number < 0)
    throw new MessageError(msg("text.siyuanReturnedAnInvalidGraphCount"));
  return number;
}

async function blockState(signal: AbortSignal): Promise<BlockState> {
  const [state] = await sql<BlockState>(BLOCK_STATE_SQL, signal);
  if (!state) throw new MessageError(msg("text.cannotValidateTheBlockCount"));
  const total = checkedCount(state.total);
  const rows = checkedCount(state.rows);
  if (rows < total) throw new MessageError(msg("text.siyuanReturnedAnInvalidGraphCount"));
  if (total > 0 && (typeof state.last !== "string" || !state.last))
    throw new MessageError(msg("text.cannotDetermineTheBlockPaginationBoundary"));
  return { total, rows, last: total === 0 ? null : state.last };
}

function blockPageSql(cursor: string, high: string, pageSize: number): string {
  // Native block IDs can repeat in an inconsistent index. Page unique IDs, then
  // select one complete row deterministically; do not merge fields from copies.
  // Aggregate before LIMIT so even copies straddling a host page cap are counted.
  return `SELECT id, box, path, hpath, content, type, root_id, parent_id, ial,
    CASE WHEN type IN ('av','p','h','t') THEN markdown ELSE '' END AS markdown,
    picked.copies AS indexRows, CAST(blocks.rowid AS TEXT) AS indexRowid
    FROM blocks JOIN (
      SELECT max(rowid) AS chosenRowid, count(*) AS copies FROM blocks
      WHERE id > ${quote(cursor)} AND id <= ${quote(high)}
      GROUP BY id ORDER BY id LIMIT ${pageSize}
    ) AS picked ON blocks.rowid = picked.chosenRowid ORDER BY id`;
}

function blockPager(high: string, signal: AbortSignal) {
  let ordinaryLimit = MAX_BLOCKS;
  let packedLimit = 0;
  return async (cursor: string, remaining: number) => {
    const limit = Math.min(packedLimit, remaining);
    if (limit > ordinaryLimit) {
      const statement = packedBlockSql(blockPageSql(cursor, high, limit));
      try {
        const result = await sql<PackedPage>(statement, signal);
        signal.throwIfAborted();
        const decoded = decodePackedBlocks(result, cursor, high, limit);
        if (decoded) {
          packedLimit = decoded.nextLimit;
          return decoded.page;
        }
      } catch {
        signal.throwIfAborted();
      }
      // An unsupported query, oversized first row or corrupt envelope must not
      // advance the cursor. Stay on ordinary pages for the rest of this load.
      packedLimit = 0;
    }
    const page = await sql<IndexedBlockRow>(blockPageSql(cursor, high, ordinaryLimit), signal);
    if (!cursor && page.length && page.length < Math.min(remaining, ordinaryLimit)) {
      ordinaryLimit = page.length;
      packedLimit = Math.min(MAX_BLOCKS, Math.max(256, ordinaryLimit * 2));
    }
    return page;
  };
}

async function referenceState(signal: AbortSignal): Promise<ReferenceState> {
  const [state] = await sql<ReferenceState>(REFERENCE_STATE_SQL, signal);
  if (!state) throw new MessageError(msg("text.cannotValidateTheReferenceCount"));
  const total = checkedCount(state.total);
  return { total, high: total === 0 ? null : checkedRowId(state.high) };
}

function checkedRowId(value: unknown): string {
  // SQLite rowids are signed 64-bit integers; Number would round large values.
  if (typeof value !== "string" || !/^-?\d{1,19}$/.test(value))
    throw new MessageError(msg("text.cannotDetermineTheReferencePaginationBoundary"));
  const rowid = BigInt(value);
  if (rowid < -9223372036854775808n || rowid > 9223372036854775807n)
    throw new MessageError(msg("text.theReferencePaginationBoundaryExceedsSqliteSRange"));
  return rowid.toString();
}

function referenceWindowSql(cursor: string | null, high: string): string {
  const lower = cursor === null ? "" : `rowid > CAST(${quote(cursor)} AS INTEGER) AND `;
  // The inner LIMIT is applied before grouping, so each raw row is scanned once
  // through SQLite's rowid index. One bounded JSON result prevents host row caps
  // from dropping groups while advancing the raw cursor beyond them.
  return `SELECT json_group_array(json_array(source, target, weight)) AS groups,
    coalesce(sum(weight), 0) AS total, CAST(max(high) AS TEXT) AS high
    FROM (SELECT block_id AS source, def_block_id AS target, count(*) AS weight, max(seq) AS high
      FROM (SELECT rowid AS seq, block_id, def_block_id FROM refs
        WHERE ${lower}rowid <= CAST(${quote(high)} AS INTEGER) ORDER BY rowid LIMIT ${REFERENCE_BATCH_SIZE})
      GROUP BY block_id, def_block_id) AS pairs LIMIT 1`;
}

function decodeReferenceWindow(window: ReferenceWindow): ReferenceRow[] {
  let groups: unknown;
  try {
    groups = JSON.parse(window.groups);
  } catch {
    throw new MessageError(msg("text.siyuanReturnedAnInvalidReferenceBatch"));
  }
  if (!Array.isArray(groups))
    throw new MessageError(msg("text.siyuanReturnedAnInvalidReferenceBatch"));
  const rows: ReferenceRow[] = [];
  let total = 0;
  for (const group of groups) {
    if (
      !Array.isArray(group) ||
      group.length !== 3 ||
      typeof group[0] !== "string" ||
      typeof group[1] !== "string"
    )
      throw new MessageError(msg("text.siyuanReturnedAnInvalidReferenceBatch"));
    const weight = checkedCount(group[2]);
    if (weight === 0) throw new MessageError(msg("text.siyuanReturnedAnInvalidReferenceWeight"));
    total = checkedCount(total + weight);
    rows.push({ source: group[0], target: group[1], weight });
  }
  if (total !== checkedCount(window.total) || total > REFERENCE_BATCH_SIZE)
    throw new MessageError(msg("text.siyuanReturnedAnIncompleteReferenceBatch"));
  return rows;
}

// Keep the grouping index local to acquisition so it can retire before normalization.
async function readReferences(
  initialReferences: ReferenceState,
  signal: AbortSignal,
  progress: Progress,
) {
  // A source with a single destination needs no separate target index.
  // Keep global first-seen order even when later windows add new destinations.
  const bySource = new Map<string, ReferenceRow | Map<string, ReferenceRow>>();
  const references: ReferenceRow[] = [];
  let referenceCursor: string | null = null;
  let rawReferences = 0;
  while (initialReferences.high !== null && referenceCursor !== initialReferences.high) {
    const [window] = await sql<ReferenceWindow>(
      referenceWindowSql(referenceCursor, initialReferences.high),
      signal,
    );
    if (!window) throw new MessageError(msg("text.referencePaginationIsIncompleteRefreshAndRetry"));
    const rows = decodeReferenceWindow(window);
    const total = checkedCount(window.total);
    if (total === 0) {
      if (window.high !== null)
        throw new MessageError(msg("text.siyuanReturnedAnInvalidReferencePaginationBoundary"));
      break;
    }
    const next = checkedRowId(window.high);
    if (
      (referenceCursor !== null && BigInt(next) <= BigInt(referenceCursor)) ||
      BigInt(next) > BigInt(initialReferences.high)
    )
      throw new MessageError(msg("text.referencePaginationStalledOrCrossedTheReadBoundary"));
    for (const row of rows) {
      const entry = bySource.get(row.source);
      if (!entry) {
        bySource.set(row.source, row);
      } else if (entry instanceof Map) {
        const previous = entry.get(row.target);
        if (previous) {
          previous.weight = checkedCount(previous.weight + row.weight);
          continue;
        }
        entry.set(row.target, row);
      } else if (entry.target === row.target) {
        entry.weight = checkedCount(entry.weight + row.weight);
        continue;
      } else {
        const targets = new Map<string, ReferenceRow>();
        targets.set(entry.target, entry);
        targets.set(row.target, row);
        bySource.set(row.source, targets);
      }
      references.push(row);
    }
    referenceCursor = next;
    rawReferences = checkedCount(rawReferences + total);
    if (rawReferences > initialReferences.total)
      throw new MessageError(msg("text.referencesMovedOutsideTheInitialPaginationRangeDuring"));
    progress({
      phase: "references",
      completed: rawReferences,
      total: initialReferences.total,
      groups: references.length,
    });
  }
  return { references, rawReferences };
}

export async function normalizeGraph(
  blocks: BlockRow[],
  references: ReferenceRow[],
  signal = new AbortController().signal,
): Promise<
  Pick<GraphDataset, "nodes" | "edges" | "referenceCount" | "skippedReferences" | "warnings">
> {
  const visit = workSlices(signal);
  const emptyDocuments = await emptyDocumentIds(blocks, visit);
  // SQL order usually matches display order. Keep the original row order for mention inputs.
  const compare = (a: BlockRow, b: BlockRow) => a.id.localeCompare(b.id);
  let ordered = true;
  await visit(blocks.length, (i) => {
    if (i && ordered && compare(blocks[i - 1], blocks[i]) > 0) ordered = false;
  });
  const sorted = ordered ? blocks : await slicedSort(blocks.slice(), compare, visit);
  const nodes: GraphNode[] = [];
  const byId = new Map<string, number>();
  await visit(sorted.length, (index) => {
    const block = sorted[index];
    byId.set(block.id, index);
    nodes.push({
      id: block.id,
      label: blockLabel(block),
      notebook: block.box,
      path: block.path,
      humanPath: typeof block.hpath === "string" && block.hpath ? block.hpath : undefined,
      index,
      entity: "block",
      blockType: block.type || "d",
      ...(!block.type || block.type === "d" ? { emptyDocument: emptyDocuments.has(block.id) } : {}),
      rootId: block.type && block.type !== "d" ? block.root_id : block.id,
      parentId: block.parent_id || undefined,
      content: block.content,
      openBlockId: block.id,
    });
  });
  // Documents have their own root ID. Their parent document belongs to the
  // file tree, whereas non-document parent IDs come from SiYuan's block index.
  await visit(nodes.length, (i) => {
    const node = nodes[i];
    if (node.blockType === "d") {
      const segments = node.path.split("/").filter(Boolean);
      const parentId = segments.length > 1 ? segments.at(-2) : undefined;
      const parent = parentId === undefined ? undefined : byId.get(parentId);
      node.parentId =
        parent !== undefined &&
        nodes[parent].blockType === "d" &&
        nodes[parent].notebook === node.notebook
          ? parentId
          : undefined;
    }
    const documentIndex = node.rootId ? byId.get(node.rootId) : undefined;
    const document = documentIndex === undefined ? undefined : nodes[documentIndex];
    node.documentLabel =
      document?.blockType === "d" ? document.content || document.label : undefined;
  });
  await assignHeadingContext(nodes, byId, visit);
  const edges: GraphEdge[] = [];
  let referenceCount = 0;
  let skippedReferences = 0;
  const issues = new ReadIssueCollector();
  await visit(references.length, (i) => {
    const reference = references[i];
    const source = byId.get(reference.source);
    const target = byId.get(reference.target);
    const weight = Math.max(1, Number(reference.weight) || 1);
    referenceCount += weight;
    if (source === undefined || target === undefined) {
      skippedReferences += weight;
      const available =
        source !== undefined ? nodes[source] : target !== undefined ? nodes[target] : undefined;
      issues.add(
        "reference-endpoints",
        {
          fields: {
            "text.sourceBlockId": reference.source,
            "text.targetBlockId": reference.target,
            "text.missingEndpoints": msg(
              source === undefined && target === undefined
                ? "diagnostics.missingBothEndpoints"
                : source === undefined
                  ? "text.source"
                  : "text.target",
            ),
            "text.reason":
              !reference.source || !reference.target
                ? msg("text.theReferenceIndexContainsEmptyEndpointIds")
                : msg("text.theEndpointIsAbsentFromTheAcquiredBlock"),
            "text.referenceRecords": String(weight),
            ...(available
              ? {
                  "text.availableEndpoint": available.label,
                  "text.owningDocument": available.documentLabel ?? "",
                  "text.sourceLocation": available.humanPath || available.path,
                }
              : {}),
          },
          openBlockId: available?.id,
          openLabel:
            source !== undefined
              ? msg("text.openReferenceSource")
              : msg("text.openAvailableTarget"),
        },
        weight,
      );
      return;
    }
    edges.push({
      source,
      target,
      kind: "reference",
      weight,
      // The native reference index may deduplicate repeated inline references;
      // weight counts indexed block-reference rows, not character occurrences.
      provenance: [
        {
          // Share canonical IDs with the acquired nodes instead of retaining
          // two decoded strings per reference across successive snapshots.
          sourceId: nodes[source].id,
          targetId: nodes[target].id,
          kind: "reference",
          weight,
        },
      ],
    });
  });
  await visit(nodes.length, (i) => {
    const node = nodes[i];
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent !== undefined && parent !== node.index)
      edges.push({
        source: parent,
        target: node.index,
        kind: "hierarchy",
        weight: 1,
        provenance: [
          {
            sourceId: nodes[parent].id,
            targetId: node.id,
            kind: "hierarchy",
            weight: 1,
          },
        ],
      });
  });
  return { nodes, edges, referenceCount, skippedReferences, warnings: issues.finish() };
}

function blockLabel(block: BlockRow): string {
  const text = (block.content || "").replace(/\s+/g, " ").trim();
  if (!text) return block.id;
  return text.length > 100 ? `${text.slice(0, 100)}…` : text;
}

async function assignHeadingContext(
  nodes: GraphNode[],
  byId: Map<string, number>,
  visit: ReturnType<typeof workSlices>,
) {
  // null marks an invalid cyclic ancestry; undefined is a valid path containing
  // no headings. Descendants reuse the complete already-resolved parent path.
  const headingPaths = new Map<string, string | undefined | null>();
  await visit(nodes.length, (i) => {
    const node = nodes[i];
    if (node.blockType === "d") return;
    const trail: GraphNode[] = [];
    const visited = new Set<string>();
    let current: GraphNode | undefined = node;
    let heading: string | undefined | null;
    while (current && current.rootId === node.rootId && current.blockType !== "d") {
      if (headingPaths.has(current.id)) {
        heading = headingPaths.get(current.id);
        break;
      }
      if (visited.has(current.id)) {
        heading = null;
        break;
      }
      visited.add(current.id);
      trail.push(current);
      const parent: number | undefined = current.parentId ? byId.get(current.parentId) : undefined;
      current = parent === undefined ? undefined : nodes[parent];
    }
    for (let index = trail.length - 1; index >= 0; index--) {
      const member = trail[index];
      if (heading !== null && member.blockType === "h") {
        const title = member.content || member.label;
        heading = heading ? `${heading} › ${title}` : title;
      }
      headingPaths.set(member.id, heading);
      member.heading = heading ?? undefined;
    }
    node.heading = heading ?? undefined;
  });
}

export async function loadSiYuanGraph(
  signal: AbortSignal,
  progress: Progress,
): Promise<GraphDataset> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await loadSnapshot(controller.signal, progress);
  } finally {
    signal.removeEventListener("abort", abort);
    // Also cancel sibling requests if one member of a parallel read failed.
    controller.abort();
  }
}

async function loadSnapshot(signal: AbortSignal, progress: Progress): Promise<GraphDataset> {
  const started = performance.now();
  progress({ phase: "notebooks" });
  const [notebookResult, initialBlocks, initialReferences] = await Promise.all([
    api<{ notebooks: { id: string; name: string; closed?: boolean }[] }>(
      "/api/notebook/lsNotebooks",
      {},
      signal,
    ),
    blockState(signal),
    referenceState(signal),
  ]);
  const notebooks = (notebookResult.notebooks ?? [])
    .filter((book) => !book.closed)
    .map((book) => ({
      id: book.id,
      name: book.name,
    }));
  const blocks: BlockRow[] = [];
  const issues = new ReadIssueCollector();
  const readPage = blockPager(initialBlocks.last ?? "", signal);
  let cursor = "";
  let blockRows = 0;
  let hasDatabaseBlocks = false;
  while (initialBlocks.last !== null && cursor < initialBlocks.last) {
    const page = await readPage(cursor, initialBlocks.total - blocks.length);
    if (page.length === 0) break;
    // SiYuan or a proxy may return fewer rows than LIMIT. A short page is not
    // proof of exhaustion; always advance until the initial high watermark.
    for (const row of page) {
      if (typeof row.id !== "string" || row.id <= cursor || row.id > initialBlocks.last)
        throw new MessageError(msg("text.blockPaginationStalledOrCrossedTheReadBoundary"));
      const copies = checkedCount(row.indexRows);
      if (copies === 0) throw new MessageError(msg("text.siyuanReturnedAnInvalidGraphCount"));
      blockRows = checkedCount(blockRows + copies);
      if (copies > 1)
        issues.add(
          "duplicate-blocks",
          {
            fields: {
              "text.sourceBlockId": row.id,
              "read.documentId": row.root_id || row.id,
              "text.sourceLocation": row.hpath || row.path,
              "read.duplicateBlockRows": String(copies),
              "read.chosenBlockRow": row.indexRowid,
            },
            openBlockId: row.id,
          },
          copies - 1,
        );
      cursor = row.id;
      if (row.type === "av") hasDatabaseBlocks = true;
      // Only native names and aliases are consumed from block attributes.
      if (row.ial && !/(?:^|\s)(?:name|alias)="/.test(row.ial)) row.ial = "";
      if (row.markdown === row.content) row.markdown = row.content;
    }
    blocks.push(...page);
    if (blocks.length > initialBlocks.total || blockRows > initialBlocks.rows)
      throw new MessageError(msg("text.blocksMovedOutsideTheInitialPaginationRangeDuring"));
    progress({ phase: "blocks", completed: blocks.length, total: initialBlocks.total });
  }
  const { references, rawReferences } = await readReferences(initialReferences, signal, progress);
  const [finalBlocks, finalReferences] = await Promise.all([
    blockState(signal),
    referenceState(signal),
  ]);
  signal.throwIfAborted();
  const blocksChanged =
    initialBlocks.total !== finalBlocks.total ||
    initialBlocks.rows !== finalBlocks.rows ||
    initialBlocks.last !== finalBlocks.last;
  // These separate statements detect count/high-watermark changes, but cannot
  // promise an atomic snapshot under same-count edits or rowid reuse/VACUUM.
  const referencesChanged =
    initialReferences.total !== finalReferences.total ||
    initialReferences.high !== finalReferences.high;
  if (!blocksChanged && (blocks.length !== initialBlocks.total || blockRows !== initialBlocks.rows))
    throw new MessageError(msg("text.blockPaginationIsIncompleteRefreshAndRetry"));
  if (!referencesChanged && rawReferences !== initialReferences.total)
    throw new MessageError(msg("text.referencePaginationIsIncompleteRefreshAndRetry"));
  if (blocksChanged || referencesChanged)
    issues.add("snapshot-changed", {
      fields: {
        "text.blockCountStartEnd": `${initialBlocks.total} → ${finalBlocks.total}`,
        "read.blockIndexRowsStartEnd": `${initialBlocks.rows} → ${finalBlocks.rows}`,
        "text.blockPaginationBoundaryStartEnd": `${initialBlocks.last} → ${finalBlocks.last}`,
        "text.actualBlocksRead": String(blocks.length),
        "text.referenceCountStartEnd": `${initialReferences.total} → ${finalReferences.total}`,
        "text.referencePaginationBoundaryStartEnd": `${initialReferences.high} → ${finalReferences.high}`,
        "text.actualReferencesRead": String(rawReferences),
      },
    });
  progress({ phase: "preparing" });
  const graph = await normalizeGraph(blocks, references, signal);
  const databaseGraph = hasDatabaseBlocks
    ? await addDatabaseGraph(graph, blocks, signal, progress)
    : { nodes: graph.nodes, edges: graph.edges, warnings: [] };
  signal.throwIfAborted();
  const mentionBlocks: NonNullable<GraphDataset["mentionBlocks"]> = [];
  await workSlices(signal)(blocks.length, (i) => {
    const block = blocks[i];
    mentionBlocks.push({
      id: block.id,
      rootId: block.type && block.type !== "d" ? (block.root_id ?? block.id) : block.id,
      type: block.type || "d",
      title: !block.type || block.type === "d" ? block.content : "",
      ial: block.ial ?? "",
      markdown:
        ["p", "h", "t"].includes(block.type ?? "") && typeof block.markdown === "string"
          ? block.markdown
          : null,
    });
  });
  return {
    ...graph,
    nodes: databaseGraph.nodes,
    edges: databaseGraph.edges,
    notebooks,
    source: "siyuan",
    loadedAt: new Date().toISOString(),
    mentionBlocks,
    loadMs: performance.now() - started,
    warnings: [...issues.finish(), ...graph.warnings, ...databaseGraph.warnings],
  };
}
