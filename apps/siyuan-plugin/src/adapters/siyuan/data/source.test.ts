import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, loadSiYuanGraph, normalizeGraph, type BlockRow } from "./source";
import * as databasesSource from "./database-source";

const databases: DatabaseSync[] = [];
const documentId = (index: number) => `doc-${String(index).padStart(6, "0")}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const database of databases.splice(0)) database.close();
});

function databaseFixture(count: number, includeReferences = true) {
  const database = new DatabaseSync(":memory:");
  databases.push(database);
  database.exec(
    "CREATE TABLE blocks(id TEXT, box TEXT, path TEXT, hpath TEXT, content TEXT, type TEXT, root_id TEXT, parent_id TEXT, ial TEXT, markdown TEXT); CREATE INDEX blocks_id ON blocks(id); CREATE TABLE refs(block_id TEXT, def_block_id TEXT, root_id TEXT, def_block_root_id TEXT)",
  );
  const addDocument = database.prepare(
    "INSERT INTO blocks(id, box, path, content, type) VALUES (?, ?, ?, ?, ?)",
  );
  const addReference = database.prepare("INSERT INTO refs(block_id, def_block_id) VALUES (?, ?)");
  database.exec("BEGIN");
  for (let index = 0; index < count; index++) {
    const id = documentId(index);
    addDocument.run(id, "book", `/${id}.sy`, `Document ${index}`, "d");
    if (includeReferences) {
      addReference.run(id, documentId((index + 1) % count));
      addReference.run(id, documentId((index + 1) % count));
      addReference.run(id, documentId((index + 17) % count));
    }
  }
  database.exec("COMMIT");
  return database;
}

const isPacked = (stmt: string) => stmt.startsWith("SELECT count(*) AS ids");
const isBlockPage = (stmt: string) => stmt.startsWith("SELECT id, box") || isPacked(stmt);

interface ApiHarnessOptions {
  pageSize?: number;
  beforeQuery?: (statement: string) => void;
  overridePage?: (statement: string, rows: Record<string, unknown>[]) => Record<string, unknown>[];
}

function mockSiYuan(database: DatabaseSync, options: ApiHarnessOptions = {}) {
  const statements: string[] = [];
  const referenceBatchRows: number[] = [];
  const mock = vi.fn(async (path: string, request: RequestInit) => {
    request.signal?.throwIfAborted();
    if (path === "/api/notebook/lsNotebooks") {
      return Response.json({
        code: 0,
        data: {
          notebooks: [
            { id: "book", name: "Book" },
            { id: "closed", name: "Closed", closed: true },
          ],
        },
      });
    }
    expect(path).toBe("/api/query/sql");
    const body = JSON.parse(String(request.body)) as {
      stmt: string;
      mode: string;
    };
    expect(body.mode).toBe("readonly");
    statements.push(body.stmt);
    options.beforeQuery?.(body.stmt);
    let rows = database.prepare(body.stmt).all();
    if (isBlockPage(body.stmt) || body.stmt.startsWith("SELECT json_group_array")) {
      rows = rows.slice(0, options.pageSize ?? 1000);
      rows = (options.overridePage?.(body.stmt, rows) as typeof rows) ?? rows;
    }
    if (body.stmt.startsWith("SELECT json_group_array") && rows[0])
      referenceBatchRows.push(Number(rows[0].total));
    return Response.json({ code: 0, data: rows });
  });
  vi.stubGlobal("fetch", mock);
  return { mock, statements, referenceBatchRows };
}

function stalledFetch(_path: unknown, request: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    request.signal?.throwIfAborted();
    request.signal?.addEventListener("abort", () => reject(request.signal?.reason), { once: true });
  });
}

describe("SiYuan source block graph", () => {
  it("sorts multiple runs without changing native input order or reference endpoints", async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => {
      const id = documentId(5000 - i);
      return { id, content: id, box: "book", path: "/" + id + ".sy" };
    });
    const graph = await normalizeGraph(rows, [
      { source: documentId(5000), target: documentId(0), weight: 2 },
    ]);
    expect(rows[0].id).toBe(documentId(5000));
    expect(graph.nodes.map((node) => node.id)).toEqual(
      Array.from({ length: 5001 }, (_, i) => documentId(i)),
    );
    expect(graph.edges[0]).toMatchObject({ source: 5000, target: 0, weight: 2 });
  });

  it("cancels a normalization pass at the next time slice", async () => {
    const controller = new AbortController();
    let time = 0;
    vi.stubGlobal("performance", { now: () => time });
    vi.stubGlobal("scheduler", { yield: async () => controller.abort() });
    const rows = Array.from({ length: 700 }, (_, i) => ({
      id: documentId(i),
      content: "",
      path: "",
      box: "",
      get type() {
        time = 10;
        return "d";
      },
    }));
    await expect(normalizeGraph(rows, [], controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("bypasses database graph copying only when every page lacks AV blocks", async () => {
    const enrich = vi.spyOn(databasesSource, "addDatabaseGraph");
    const database = databaseFixture(3);
    mockSiYuan(database, { pageSize: 1 });
    const load = () => loadSiYuanGraph(new AbortController().signal, () => {});
    try {
      const plain = await load();
      expect(plain.nodes).toHaveLength(3);
      expect(plain.referenceCount).toBe(9);
      expect(enrich).not.toHaveBeenCalled();
      database.exec("UPDATE blocks SET type = 'av' WHERE id = 'doc-000001'");
      const withCarrier = await load();
      expect(enrich).toHaveBeenCalledOnce();
      expect(withCarrier.warnings).toHaveLength(1);
    } finally {
      enrich.mockRestore();
    }
  });
  it("acquires native prose and name metadata for the separate mention index without exporting raw Markdown on nodes", async () => {
    const database = databaseFixture(2, false);
    const insert = database.prepare(
      "INSERT INTO blocks(id, box, path, content, type, root_id, parent_id, ial, markdown) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run(
      "p",
      "book",
      "/doc-000000.sy",
      "Document 1 inline",
      "p",
      "doc-000000",
      "doc-000000",
      '{: name="Passage" alias="Alias"}',
      "Document 1 `inline`",
    );
    insert.run(
      "code",
      "book",
      "/doc-000000.sy",
      "Document 1",
      "c",
      "doc-000000",
      "doc-000000",
      '{: updated="20261201000000" custom-name="unused"}',
      "```\nDocument 1\n```",
    );
    mockSiYuan(database);
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.mentionBlocks!.find((block) => block.id === "p")).toMatchObject({
      rootId: "doc-000000",
      markdown: "Document 1 `inline`",
      ial: '{: name="Passage" alias="Alias"}',
    });
    expect(graph.mentionBlocks!.find((block) => block.id === "code")).toMatchObject({
      markdown: null,
      ial: "",
    });
    expect(graph.mentionBlocks!.find((block) => block.id === "doc-000001")!.title).toBe(
      "Document 1",
    );
    expect(graph.nodes.find((node) => node.id === "p")).not.toHaveProperty("markdown");
  });
  it("retains actual reference endpoints, including self references, and document parents", async () => {
    const graph = await normalizeGraph(
      [
        { id: "b", content: "Child", box: "book", path: "/a/b.sy" },
        { id: "a", content: "Parent", box: "book", path: "/a.sy" },
      ],
      [
        { source: "b", target: "a", weight: 7 },
        { source: "a", target: "a", weight: 2 },
        { source: "missing", target: "a", weight: 1 },
      ],
    );
    expect(graph.nodes.map((node) => node.id)).toEqual(["a", "b"]);
    expect(graph.edges).toMatchObject([
      { source: 1, target: 0, kind: "reference", weight: 7 },
      { source: 0, target: 0, kind: "reference", weight: 2 },
      { source: 0, target: 1, kind: "hierarchy", weight: 1 },
    ]);
    expect(graph.skippedReferences).toBe(1);
  });

  it("uses native indexed parents and retains block, document, and heading context", async () => {
    const makeBlock = (id: string, type: string, parent_id: string, content = id): BlockRow => ({
      id,
      type,
      parent_id,
      content,
      root_id: "doc",
      box: "book",
      path: "/doc.sy",
    });
    const sourceText = `A passage ${"with source context ".repeat(12)}`;
    const graph = await normalizeGraph(
      [
        makeBlock("doc", "d", "", "Document title"),
        makeBlock("heading", "h", "doc", "Section title"),
        makeBlock("list", "l", "heading"),
        makeBlock("passage", "p", "list", sourceText),
        makeBlock("target", "p", "heading"),
        makeBlock("unknown", "future-block-type", "doc", ""),
      ],
      [{ source: "passage", target: "target", weight: 2 }],
    );
    const passage = graph.nodes.find((node) => node.id === "passage")!;
    expect(passage).toMatchObject({
      entity: "block",
      blockType: "p",
      rootId: "doc",
      parentId: "list",
      documentLabel: "Document title",
      heading: "Section title",
      content: sourceText,
      openBlockId: "passage",
    });
    expect(passage.label).toHaveLength(101);
    expect(graph.nodes.find((node) => node.id === "unknown")).toMatchObject({
      entity: "block",
      blockType: "future-block-type",
      label: "unknown",
    });
    const facts = graph.edges.map((edge) => edge.provenance?.[0]);
    expect(facts).toContainEqual({
      sourceId: "passage",
      targetId: "target",
      kind: "reference",
      weight: 2,
    });
    expect(facts).toContainEqual({
      sourceId: "list",
      targetId: "passage",
      kind: "hierarchy",
      weight: 1,
    });
    expect(facts).not.toContainEqual({
      sourceId: "doc",
      targetId: "passage",
      kind: "hierarchy",
      weight: 1,
    });
    expect(graph.referenceCount).toBe(2);
    expect(graph.skippedReferences).toBe(0);
  });

  it("does not fabricate a document or loop indefinitely for incomplete parent context", async () => {
    const graph = await normalizeGraph(
      [
        {
          id: "a",
          type: "p",
          root_id: "unavailable",
          parent_id: "b",
          content: "A",
          box: "book",
          path: "/unavailable.sy",
        },
        {
          id: "b",
          type: "s",
          root_id: "unavailable",
          parent_id: "a",
          content: "B",
          box: "book",
          path: "/unavailable.sy",
        },
      ],
      [],
    );
    expect(graph.nodes).toHaveLength(2);
    expect(
      graph.nodes.every((node) => node.documentLabel === undefined && node.heading === undefined),
    ).toBe(true);
  });

  it.each([false, true])(
    "retains full heading ancestry when ancestors sort before or after descendants (%s)",
    async (ancestorFirst) => {
      const outer = ancestorFirst ? "a-outer" : "z-outer";
      const inner = ancestorFirst ? "b-inner" : "y-inner";
      const passage = ancestorFirst ? "z-passage" : "a-passage";
      const row = (id: string, type: string, parent_id: string, content: string): BlockRow => ({
        id,
        type,
        parent_id,
        content,
        root_id: "doc",
        box: "book",
        path: "/doc.sy",
        hpath: "/Research/Repeated document title",
      });
      const input = [
        row("doc", "d", "", "Repeated document title"),
        row(outer, "h", "doc", "Outer section"),
        row("unknown-container", "future-type", outer, "Container"),
        row(inner, "h", "unknown-container", "Inner section"),
        row(passage, "p", inner, "Passage"),
        row("sibling", "p", outer, "Sibling passage"),
      ];
      for (const rows of [input, input.slice().reverse()]) {
        const graph = await normalizeGraph(rows, []);
        expect(graph.nodes.find((node) => node.id === passage)).toMatchObject({
          heading: "Outer section › Inner section",
          humanPath: "/Research/Repeated document title",
          path: "/doc.sy",
        });
        expect(graph.nodes.find((node) => node.id === inner)?.heading).toBe(
          "Outer section › Inner section",
        );
        expect(graph.nodes.find((node) => node.id === outer)?.heading).toBe("Outer section");
        expect(graph.nodes.find((node) => node.id === "sibling")?.heading).toBe("Outer section");
        expect(graph.nodes.find((node) => node.id === "unknown-container")).toMatchObject({
          blockType: "future-type",
          heading: "Outer section",
        });
      }
    },
  );

  it("does not fabricate a heading path from a cycle or a different document's ancestor", async () => {
    const row = (id: string, type: string, parent_id: string, root_id = "doc"): BlockRow => ({
      id,
      type,
      parent_id,
      root_id,
      content: id,
      box: "book",
      path: `/${root_id}.sy`,
    });
    const graph = await normalizeGraph(
      [
        row("a-heading", "h", "b-container"),
        row("b-container", "future-type", "a-heading"),
        row("c-passage", "p", "a-heading"),
        row("d-heading", "h", "b-container"),
        row("other-heading", "h", "other-doc", "other-doc"),
        row("local-heading", "h", "other-heading"),
        row("local-passage", "p", "local-heading"),
      ],
      [],
    );
    for (const id of ["a-heading", "b-container", "c-passage", "d-heading"])
      expect(graph.nodes.find((node) => node.id === id)?.heading).toBeUndefined();
    expect(graph.nodes.find((node) => node.id === "local-passage")?.heading).toBe("local-heading");
  });
});

describe("SiYuan keyset pagination through the API", () => {
  it("selects one complete index row per repeated ID, retaining references and reporting the ambiguity", async () => {
    const database = databaseFixture(5);
    const id = documentId(2);
    const insert = database.prepare(
      "INSERT INTO blocks(rowid, id, box, path, hpath, content, type, root_id, parent_id, ial, markdown) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    // Newer node:sqlite also converts run().lastInsertRowid, even when unused.
    insert.setReadBigInts(true);
    insert.run(
      9007199254740993n,
      id,
      "book",
      `/${documentId(0)}.sy`,
      "/Chosen source",
      "New passage",
      "p",
      documentId(0),
      documentId(1),
      '{: name="Chosen name"}',
      "Chosen markdown",
    );
    mockSiYuan(database, { pageSize: 1 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toHaveLength(5);
    expect(new Set(graph.nodes.map((node) => node.id)).size).toBe(5);
    expect(graph.nodes.find((node) => node.id === id)).toMatchObject({
      content: "New passage",
      blockType: "p",
      rootId: documentId(0),
      parentId: documentId(1),
      path: `/${documentId(0)}.sy`,
      humanPath: "/Chosen source",
    });
    expect(graph.mentionBlocks?.find((block) => block.id === id)).toMatchObject({
      markdown: "Chosen markdown",
      ial: '{: name="Chosen name"}',
      rootId: documentId(0),
    });
    expect(graph.referenceCount).toBe(15);
    expect(graph.skippedReferences).toBe(0);
    const issue = graph.warnings.find((issue) => issue.code === "duplicate-blocks");
    expect(issue).toMatchObject({
      count: 1,
      detailCount: 1,
      details: [
        {
          openBlockId: id,
          fields: { "read.duplicateBlockRows": "2", "read.chosenBlockRow": "9007199254740993" },
        },
      ],
    });
    expect(JSON.stringify(issue)).not.toContain("Chosen markdown");
  });

  it("counts all copies even when one ID exceeds a page, without skipping IDs at host page caps", async () => {
    const database = databaseFixture(1057, false);
    const id = documentId(126);
    database.exec("BEGIN");
    const addCopy = database.prepare(
      "INSERT INTO blocks(id, box, path, content, type) VALUES (?, 'book', '/copy.sy', 'Copy', 'd')",
    );
    for (let index = 0; index < 2005; index++) addCopy.run(id);
    addCopy.run(documentId(254));
    database.exec("COMMIT");
    const { statements } = mockSiYuan(database, { pageSize: 127 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toHaveLength(1057);
    expect(new Set(graph.nodes.map((node) => node.id)).size).toBe(1057);
    expect(graph.warnings).toEqual([
      expect.objectContaining({ code: "duplicate-blocks", count: 2006, detailCount: 2 }),
    ]);
    expect(statements.filter(isBlockPage)).toHaveLength(3);
    expect(statements.filter(isPacked)).toHaveLength(2);
  });

  it("reports concurrent duplicate-index cleanup even when distinct identities stay unchanged", async () => {
    const database = databaseFixture(5, false);
    database
      .prepare(
        "INSERT INTO blocks(id, box, path, content, type) VALUES (?, 'book', '/copy.sy', 'Copy', 'd')",
      )
      .run(documentId(0));
    let pages = 0;
    mockSiYuan(database, {
      pageSize: 2,
      beforeQuery: (stmt) => {
        if (isBlockPage(stmt) && ++pages === 2)
          database.prepare("DELETE FROM blocks WHERE rowid = 1").run();
      },
    });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toHaveLength(5);
    expect(graph.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "duplicate-blocks", count: 1 }),
        expect.objectContaining({ code: "snapshot-changed" }),
      ]),
    );
    const refreshed = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(refreshed.nodes).toHaveLength(5);
    expect(refreshed.warnings).toEqual([]);
  });

  it("does not silently discard null identities when comparing distinct counts", async () => {
    const database = databaseFixture(1, false);
    database
      .prepare(
        "INSERT INTO blocks(id, box, path, content, type) VALUES (NULL, 'book', '/invalid.sy', 'Invalid', 'd')",
      )
      .run();
    mockSiYuan(database);
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.blockPaginationIsIncompleteRefreshAndRetry",
    );
  });
  it("reads every block type and uses block reference endpoints even inside one document", async () => {
    const database = databaseFixture(1, false);
    const doc = documentId(0);
    const insert = database.prepare(
      "INSERT INTO blocks(id, box, path, content, type, root_id, parent_id, ial, markdown) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run("heading", "book", `/${doc}.sy`, "Heading", "h", doc, doc, "", "");
    insert.run("paragraph", "book", `/${doc}.sy`, "Citing passage", "p", doc, "heading", "", "");
    insert.run("superblock", "book", `/${doc}.sy`, "Container", "s", doc, doc, "", "");
    insert.run(
      "unknown",
      "book",
      `/${doc}.sy`,
      "Future kind",
      "new-kind",
      doc,
      "superblock",
      "",
      "",
    );
    database.prepare("UPDATE blocks SET hpath = ?").run("/Research/Document 0");
    const reference = database.prepare(
      "INSERT INTO refs(block_id, def_block_id, root_id, def_block_root_id) VALUES (?, ?, ?, ?)",
    );
    reference.run("paragraph", "unknown", doc, doc);
    reference.run("paragraph", doc, doc, doc);
    reference.run(doc, "paragraph", doc, doc);
    mockSiYuan(database, { pageSize: 2 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toHaveLength(5);
    expect(graph.nodes.map((node) => node.blockType)).toEqual(["d", "h", "p", "s", "new-kind"]);
    const references = graph.edges.filter((edge) => edge.kind === "reference");
    expect(references).toHaveLength(3);
    expect(references.flatMap((edge) => edge.provenance ?? [])).toEqual(
      expect.arrayContaining([
        {
          sourceId: "paragraph",
          targetId: "unknown",
          kind: "reference",
          weight: 1,
        },
        { sourceId: "paragraph", targetId: doc, kind: "reference", weight: 1 },
        { sourceId: doc, targetId: "paragraph", kind: "reference", weight: 1 },
      ]),
    );
    expect(graph.nodes.find((node) => node.id === "paragraph")).toMatchObject({
      rootId: doc,
      parentId: "heading",
      heading: "Heading",
      documentLabel: "Document 0",
      humanPath: "/Research/Document 0",
      path: `/${doc}.sy`,
    });
    expect(graph.referenceCount).toBe(3);
    expect(graph.skippedReferences).toBe(0);
    expect(graph.warnings).toEqual([]);
  });

  it("reads more than 1000 blocks and reference groups even when every server page is short", async () => {
    const database = databaseFixture(1057);
    const { statements } = mockSiYuan(database, { pageSize: 127 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toHaveLength(1057);
    expect(graph.edges).toHaveLength(2114);
    expect(graph.referenceCount).toBe(3171);
    expect(graph.skippedReferences).toBe(0);
    expect(graph.warnings).toEqual([]);
    expect(graph.notebooks.map((book) => book.id)).toEqual(["book"]);
    expect(graph.nodes[0].humanPath).toBeUndefined();
    expect(statements.filter(isBlockPage)).toHaveLength(3);
    expect(statements.filter(isPacked)).toHaveLength(2);
    expect(statements.filter((stmt) => stmt.startsWith("SELECT json_group_array"))).toHaveLength(1);
    expect(new Set(graph.nodes.map((node) => node.id)).size).toBe(1057);
  });

  it("keeps ordinary block pages when the server honors the requested limit", async () => {
    const { statements } = mockSiYuan(databaseFixture(2020, false));
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toHaveLength(2020);
    expect(statements.filter(isBlockPage)).toHaveLength(3);
    expect(statements.some(isPacked)).toBe(false);
  });

  it("adapts to UTF-8 byte sizes and matches the ordinary snapshot including escaped and duplicate rows", async () => {
    const database = databaseFixture(1500, false);
    const content = '正文\n"引号"\\\t🌱'.repeat(200);
    database
      .prepare("UPDATE blocks SET content = ? WHERE id >= ? AND id < ?")
      .run(content, documentId(64), documentId(320));
    const insert = database.prepare(
      "INSERT INTO blocks(rowid,id,box,path,hpath,content,type,root_id,parent_id,ial,markdown) VALUES (9007199254740993,?, 'book', '/chosen.sy', '/标题', ?, 'p', ?, ?, ?, ?)",
    );
    insert.setReadBigInts(true);
    insert.run(documentId(330), content, documentId(1), documentId(1), '{: name="标题"}', content);
    mockSiYuan(database);
    const load = () => loadSiYuanGraph(new AbortController().signal, () => {});
    const ordinary = await load();
    const sizes: number[] = [];
    const { statements } = mockSiYuan(database, {
      pageSize: 64,
      overridePage: (stmt, rows) => {
        if (isPacked(stmt)) sizes.push(Number(rows[0].bytes));
        return rows;
      },
    });
    const packed = await load();
    expect(packed).toEqual({ ...ordinary, loadedAt: packed.loadedAt, loadMs: packed.loadMs });
    expect(sizes.every((size) => size > 0 && size <= 1024 * 1024)).toBe(true);
    const limits = statements
      .filter(isPacked)
      .map((stmt) => Number(stmt.match(/ORDER BY id LIMIT (\d+)/)?.[1]));
    expect(limits[0]).toBe(256);
    expect(limits[1]).toBeLessThan(limits[0]);
    expect(Math.max(...limits.slice(2))).toBeGreaterThan(limits[0]);
  });

  it.each([
    "unsupported",
    "truncated",
    "invalid JSON",
    "count",
    "copies",
    "last",
    "order",
    "shape",
  ])("falls back once at the last verified cursor on %s packed data", async (failure) => {
    const database = databaseFixture(640, false);
    let packed = 0;
    const { statements } = mockSiYuan(database, {
      pageSize: 64,
      overridePage: (stmt, rows) => {
        if (!isPacked(stmt) || ++packed !== 2) return rows;
        const batch = rows[0];
        const payload = String(batch.payload);
        if (failure === "unsupported") throw new Error("unsupported window function");
        if (failure === "truncated") batch.payload = payload.slice(0, -1);
        if (failure === "invalid JSON") batch.payload = "!" + payload.slice(1);
        if (failure === "count") batch.ids = 1;
        if (failure === "copies") batch.copies = 1;
        if (failure === "last") batch.last = documentId(0);
        if (failure === "order" || failure === "shape") {
          const data = JSON.parse(payload);
          if (failure === "order") [data[0], data[1]] = [data[1], data[0]];
          else data.at(-1).pop();
          batch.payload = JSON.stringify(data);
          batch.bytes = new TextEncoder().encode(String(batch.payload)).length;
        }
        return rows;
      },
    });
    const progress: number[] = [];
    const graph = await loadSiYuanGraph(new AbortController().signal, (event) => {
      if (event.phase === "blocks") progress.push(event.completed);
    });
    expect(packed).toBe(2);
    expect(statements.filter(isBlockPage)[3]).toContain("id > 'doc-000319'");
    expect(progress).toEqual([64, 320, 384, 448, 512, 576, 640]);
    expect(graph.nodes.map((node) => node.id)).toEqual(
      Array.from({ length: 640 }, (_, i) => documentId(i)),
    );
    expect(graph.warnings).toEqual([]);
  });

  it("falls back when even the first pending block exceeds the packed byte budget", async () => {
    const database = databaseFixture(10, false);
    const huge = "图".repeat(360000);
    database.prepare("UPDATE blocks SET content = ? WHERE id = ?").run(huge, documentId(2));
    const { statements } = mockSiYuan(database, { pageSize: 2 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes[2].content).toBe(huge);
    expect(graph.nodes).toHaveLength(10);
    expect(statements.filter(isPacked)).toHaveLength(1);
    expect(statements.filter(isBlockPage)).toHaveLength(6);
  });

  it("does not retry ordinary pages after cancellation during a packed read", async () => {
    const controller = new AbortController();
    const { statements } = mockSiYuan(databaseFixture(30, false), {
      pageSize: 2,
      beforeQuery: (stmt) => {
        if (isPacked(stmt)) controller.abort(new Error("source disposed"));
      },
    });
    await expect(loadSiYuanGraph(controller.signal, () => {})).rejects.toThrow("source disposed");
    expect(statements.filter(isBlockPage)).toHaveLength(2);
  });

  it("rejects an early empty block page when counts stayed unchanged", async () => {
    const database = databaseFixture(1200);
    let pages = 0;
    mockSiYuan(database, {
      pageSize: 300,
      overridePage: (stmt, rows) => (isBlockPage(stmt) && ++pages >= 2 ? [] : rows),
    });
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.blockPaginationIsIncompleteRefreshAndRetry",
    );
  });

  it("rejects an early empty reference page instead of publishing missing edges", async () => {
    const database = databaseFixture(2000);
    let pages = 0;
    mockSiYuan(database, {
      pageSize: 300,
      overridePage: (stmt, rows) =>
        stmt.startsWith("SELECT json_group_array") && ++pages === 2 ? [] : rows,
    });
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.referencePaginationIsIncompleteRefreshAndRetry",
    );
  });

  it("rejects a repeated short page before it can loop or duplicate nodes", async () => {
    const database = databaseFixture(10, false);
    let firstPage: Record<string, unknown>[] | undefined;
    const { statements } = mockSiYuan(database, {
      pageSize: 3,
      overridePage: (stmt, rows) => {
        if (isPacked(stmt)) return [];
        if (!stmt.startsWith("SELECT id, box")) return rows;
        firstPage ??= rows;
        return firstPage;
      },
    });
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.blockPaginationStalledOrCrossedTheReadBoundary",
    );
    expect(statements.filter((stmt) => stmt.startsWith("SELECT id, box"))).toHaveLength(2);
  });

  it("detects same-count replacement when a new row appears behind the cursor", async () => {
    const database = databaseFixture(20, false);
    let pages = 0;
    mockSiYuan(database, {
      pageSize: 5,
      beforeQuery: (stmt) => {
        if (!isBlockPage(stmt) || ++pages !== 2) return;
        database.prepare("DELETE FROM blocks WHERE id = ?").run(documentId(10));
        database
          .prepare("INSERT INTO blocks(id, box, path, content, type) VALUES (?, ?, ?, ?, ?)")
          .run("before-cursor", "book", "/before-cursor.sy", "Replacement", "d");
      },
    });
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.blockPaginationIsIncompleteRefreshAndRetry",
    );
  });

  it("bounds continuous appends by the initial key without imposing a graph capacity cap", async () => {
    const database = databaseFixture(101, false);
    let pages = 0;
    mockSiYuan(database, {
      pageSize: 20,
      beforeQuery: (stmt) => {
        if (!isBlockPage(stmt)) return;
        const id = `new-${++pages}`;
        database
          .prepare("INSERT INTO blocks(id, box, path, content, type) VALUES (?, ?, ?, ?, ?)")
          .run(id, "book", `/${id}.sy`, "New", "d");
      },
    });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(pages).toBe(2);
    expect(graph.nodes).toHaveLength(101);
    expect(graph.warnings.some((warning) => warning.code === "snapshot-changed")).toBe(true);
  });

  it("notices reference weight changes even when pair count is unchanged", async () => {
    const database = databaseFixture(2000);
    let pages = 0;
    mockSiYuan(database, {
      pageSize: 40,
      beforeQuery: (stmt) => {
        if (stmt.startsWith("SELECT json_group_array") && ++pages === 2)
          database
            .prepare("INSERT INTO refs(block_id, def_block_id) VALUES (?, ?)")
            .run(documentId(0), documentId(1));
      },
    });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.referenceCount).toBe(6000);
    expect(graph.warnings.some((warning) => warning.code === "snapshot-changed")).toBe(true);
  });

  it("accounts for missing and empty reference endpoints without losing their weights", async () => {
    const database = databaseFixture(2, false);
    const insert = database.prepare("INSERT INTO refs(block_id, def_block_id) VALUES (?, ?)");
    insert.run("", documentId(0));
    insert.run("missing", documentId(1));
    insert.run(documentId(0), documentId(0));
    mockSiYuan(database, { pageSize: 1 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.referenceCount).toBe(3);
    expect(graph.skippedReferences).toBe(2);
    expect(graph.warnings.find((issue) => issue.code === "reference-endpoints")).toMatchObject({
      count: 2,
      detailCount: 2,
      details: [
        {
          fields: {
            "text.sourceBlockId": { code: "text.emptyString" },
            "text.targetBlockId": documentId(0),
            "text.missingEndpoints": { code: "text.source" },
          },
          openBlockId: documentId(0),
        },
        {
          fields: { "text.sourceBlockId": "missing", "text.targetBlockId": documentId(1) },
          openBlockId: documentId(1),
        },
      ],
    });
    expect(graph.edges).toMatchObject([{ source: 0, target: 0, kind: "reference", weight: 1 }]);
    expect(graph.warnings.some((warning) => warning.code === "reference-endpoints")).toBe(true);
  });

  it("loads a genuinely empty workspace without requesting data pages", async () => {
    const database = databaseFixture(0);
    const { statements } = mockSiYuan(database);
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.warnings).toEqual([]);
    expect(
      statements.some((stmt) => isBlockPage(stmt) || stmt.startsWith("SELECT json_group_array")),
    ).toBe(false);
  });

  it("merges more than 1000 duplicate pairs across raw windows without losing weights", async () => {
    const database = databaseFixture(1500, false);
    const insert = database.prepare("INSERT INTO refs(block_id, def_block_id) VALUES (?, ?)");
    database.exec("BEGIN");
    for (let repeat = 0; repeat < 3; repeat++) {
      for (let index = 0; index < 1500; index++)
        insert.run(documentId(index), documentId((index + 1) % 1500));
    }
    database.exec("COMMIT");
    const { referenceBatchRows } = mockSiYuan(database, { pageSize: 127 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(referenceBatchRows).toEqual([4096, 404]);
    expect(graph.edges).toHaveLength(1500);
    expect(graph.edges.every((edge) => edge.weight === 3)).toBe(true);
    expect(graph.referenceCount).toBe(4500);
    expect(graph.warnings).toEqual([]);
  });

  it("keeps global pair order and progress as a source gains targets across windows", async () => {
    const database = databaseFixture(4, false);
    const insert = database.prepare("INSERT INTO refs(block_id, def_block_id) VALUES (?, ?)");
    const add = (a: number, b: number) => insert.run(documentId(a), documentId(b));
    database.exec("BEGIN");
    for (let i = 0; i < 4095; i++) add(0, 2);
    add(1, 0);
    add(0, 1);
    for (let i = 0; i < 4095; i++) add(0, 2);
    add(0, 1);
    add(0, 2);
    add(0, 3);
    add(1, 0);
    database.exec("COMMIT");
    mockSiYuan(database);
    const groups: number[] = [];
    const graph = await loadSiYuanGraph(new AbortController().signal, (progress) => {
      if (progress.phase === "references") groups.push(progress.groups);
    });
    expect(groups).toEqual([2, 3, 4]);
    expect(graph.referenceCount).toBe(8196);
    expect(graph.edges).toEqual(
      [
        [0, 2, 8191],
        [1, 0, 2],
        [0, 1, 2],
        [0, 3, 1],
      ].map(([source, target, weight]) => ({
        source,
        target,
        weight,
        kind: "reference",
        provenance: [
          { sourceId: documentId(source), targetId: documentId(target), weight, kind: "reference" },
        ],
      })),
    );
  });

  it("preserves signed 64-bit rowids including values above JavaScript safe integers", async () => {
    const database = databaseFixture(2, false);
    const insert = database.prepare(
      "INSERT INTO refs(rowid, block_id, def_block_id) VALUES (?, ?, ?)",
    );
    insert.setReadBigInts(true);
    insert.run(-9223372036854775808n, documentId(0), documentId(1));
    database.exec("BEGIN");
    for (let index = 0; index < 5000; index++)
      insert.run(9007199254740993n + BigInt(index), documentId(0), documentId(1));
    database.exec("COMMIT");
    const { referenceBatchRows } = mockSiYuan(database);
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(referenceBatchRows).toEqual([4096, 905]);
    expect(graph.edges).toMatchObject([{ source: 0, target: 1, kind: "reference", weight: 5001 }]);
    expect(graph.referenceCount).toBe(5001);
    expect(graph.warnings).toEqual([]);
  });

  it("rejects a truncated aggregate payload before advancing its raw cursor", async () => {
    const database = databaseFixture(10);
    mockSiYuan(database, {
      overridePage: (stmt, rows) => {
        if (!stmt.startsWith("SELECT json_group_array")) return rows;
        const groups = JSON.parse(String(rows[0].groups)) as unknown[];
        return [{ ...rows[0], groups: JSON.stringify(groups.slice(1)) }];
      },
    });
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.siyuanReturnedAnIncompleteReferenceBatch",
    );
  });

  it("rejects repeated raw windows instead of double-counting their groups", async () => {
    const database = databaseFixture(2000);
    let firstWindow: Record<string, unknown>[] | undefined;
    mockSiYuan(database, {
      overridePage: (stmt, rows) => {
        if (!stmt.startsWith("SELECT json_group_array")) return rows;
        firstWindow ??= rows;
        return firstWindow;
      },
    });
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "text.referencePaginationStalledOrCrossedTheReadBoundary",
    );
  });

  it("uses bounded indexed rowid scans for more than 100000 raw references", async () => {
    const database = databaseFixture(35_000);
    database.exec(
      "CREATE INDEX idx_refs_def_block_id ON refs(def_block_id); CREATE INDEX idx_refs_def_block_root_id ON refs(def_block_root_id)",
    );
    const { statements, referenceBatchRows } = mockSiYuan(database);
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.referenceCount).toBe(105_000);
    expect(graph.edges).toHaveLength(70_000);
    expect(referenceBatchRows.reduce((sum, count) => sum + count, 0)).toBe(105_000);
    expect(referenceBatchRows.every((count) => count > 0 && count <= 4096)).toBe(true);
    const pages = statements.filter((stmt) => stmt.startsWith("SELECT json_group_array"));
    expect(pages).toHaveLength(26);
    for (const statement of pages) {
      const plan = database
        .prepare(`EXPLAIN QUERY PLAN ${statement}`)
        .all()
        .map((row) => String(row.detail));
      expect(plan.some((detail) => detail.includes("SEARCH refs USING INTEGER PRIMARY KEY"))).toBe(
        true,
      );
      expect(plan.some((detail) => detail.startsWith("SCAN refs"))).toBe(false);
    }
  });

  it("keeps block keyset queries indexed under the actual SiYuan blocks schema", async () => {
    const database = new DatabaseSync(":memory:");
    databases.push(database);
    database.exec(`CREATE TABLE blocks (id, parent_id, root_id, hash, box, path, hpath, name, alias, memo, tag, content, fcontent, markdown, length, type, subtype, ial, sort, created, updated);
      CREATE INDEX idx_blocks_id ON blocks(id);
      CREATE INDEX idx_blocks_parent_id ON blocks(parent_id);
      CREATE INDEX idx_blocks_root_id ON blocks(root_id);
      CREATE INDEX idx_blocks_root_id_id_hash ON blocks(root_id, id, hash);
      CREATE INDEX idx_blocks_doc_hpath ON blocks(hpath) WHERE type = 'd';
      CREATE TABLE refs (block_id, def_block_id, root_id, def_block_root_id)`);
    const insert = database.prepare(
      "INSERT INTO blocks(id, box, path, hpath, content, type) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (let index = 0; index < 3; index++)
      insert.run(
        documentId(index),
        "book",
        `/${documentId(index)}.sy`,
        `/Topic ${index}/Document`,
        "Document",
        "d",
      );
    const { statements } = mockSiYuan(database, { pageSize: 1 });
    const graph = await loadSiYuanGraph(new AbortController().signal, () => {});
    expect(graph.nodes.map((node) => node.humanPath)).toEqual([
      "/Topic 0/Document",
      "/Topic 1/Document",
      "/Topic 2/Document",
    ]);
    expect(graph.nodes.map((node) => node.path)).toEqual(
      [0, 1, 2].map((index) => `/${documentId(index)}.sy`),
    );
    expect(statements.filter(isPacked)).toHaveLength(1);
    for (const statement of statements.filter(isBlockPage)) {
      const plan = database
        .prepare(`EXPLAIN QUERY PLAN ${statement}`)
        .all()
        .map((row) => String(row.detail));
      expect(
        plan.some((detail) => detail.includes("SEARCH blocks USING COVERING INDEX idx_blocks_id")),
      ).toBe(true);
      expect(
        plan.some((detail) => detail.includes("SEARCH blocks USING INTEGER PRIMARY KEY")),
      ).toBe(true);
      expect(plan.some((detail) => detail.startsWith("SCAN blocks"))).toBe(false);
      // Grouping uses the ID index; only the at-most-1000 selected rows are
      // sorted by the outer query, rather than sorting the remaining table.
      expect(plan.some((detail) => detail.includes("TEMP B-TREE FOR GROUP BY"))).toBe(false);
    }
  });
});

describe("SiYuan request failure and cancellation", () => {
  it("does not issue requests for an already aborted load", async () => {
    const fetch = vi.fn(stalledFetch);
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    controller.abort(new Error("Cancelled by user"));
    await expect(loadSiYuanGraph(controller.signal, () => {})).rejects.toThrow("Cancelled by user");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("cancels all active reads and never publishes a cancelled graph", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((path: unknown, request: RequestInit) => {
        signals.push(request.signal!);
        return stalledFetch(path, request);
      }),
    );
    const controller = new AbortController();
    const load = loadSiYuanGraph(controller.signal, () => {});
    const rejected = expect(load).rejects.toThrow("Cancelled by user");
    expect(signals).toHaveLength(3);
    controller.abort(new Error("Cancelled by user"));
    await rejected;
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("aborts sibling reads when another parallel request fails", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((path: unknown, request: RequestInit) => {
        signals.push(request.signal!);
        if (String(request.body).includes("max(id)"))
          return Promise.resolve(Response.json({ code: -1, msg: "Database unavailable" }));
        return stalledFetch(path, request);
      }),
    );
    await expect(loadSiYuanGraph(new AbortController().signal, () => {})).rejects.toThrow(
      "Database unavailable",
    );
    expect(signals.filter((signal) => signal.aborted)).toHaveLength(2);
  });

  it("applies a per-request timeout and releases its timer", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(stalledFetch));
    const pending = api("/api/query/sql", {});
    const rejected = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects HTTP failures and malformed envelopes", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    fetch.mockResolvedValueOnce(new Response("", { status: 503 }));
    await expect(api("/api/query/sql", {})).rejects.toMatchObject({
      detail: { code: "text.theSiyuanApiReturnedHttpValue", params: { p0: 503 } },
      fields: { "text.api": "/api/query/sql", "text.httpStatus": "503" },
    });
    fetch.mockResolvedValueOnce(Response.json({ data: [] }));
    await expect(api("/api/query/sql", {})).rejects.toThrow("text.theSiyuanApiReturnedInvalidData");
    fetch.mockResolvedValueOnce(Response.json({ code: -7, msg: "Database unavailable" }));
    await expect(api("/api/av/getAttributeView", {})).rejects.toMatchObject({
      fields: {
        "text.api": "/api/av/getAttributeView",
        "text.errorCode": "-7",
        "text.apiMessage": "Database unavailable",
      },
    });
    fetch.mockResolvedValueOnce(new Response("{broken"));
    await expect(api("/api/av/getAttributeView", {})).rejects.toMatchObject({
      detail: { code: "text.theSiyuanApiReturnedInvalidJson" },
      fields: { "text.api": "/api/av/getAttributeView" },
    });
  });
});
