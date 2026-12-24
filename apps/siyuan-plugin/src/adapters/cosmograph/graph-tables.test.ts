import { createRequire } from "node:module";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  createDuckDB,
  NODE_RUNTIME,
  VoidLogger,
  type DuckDBConnection,
} from "@duckdb/duckdb-wasm/blocking";

import { GraphTableStore } from "./graph-tables";
import { prepareGraph } from "./prepare-graph";
import { encodeGraph } from "./encode-graph";
import { EDGE_COLORS, EDGE_KINDS, type GraphEncoder } from "./preparation-protocol";

const encode: GraphEncoder = async (columns) => encodeGraph(columns);
const signal = new AbortController().signal;

it.each([1, 2])("preserves retry bytes when detached upload %i fails", async (failAt) => {
  const prepared = await prepareGraph([], [], signal, encode);
  const original = prepared.ipc!;
  const points = original.points.slice(),
    links = original.links.slice();
  let attempt = 0;
  const insert = vi.fn(async (buffer: Uint8Array) => {
    structuredClone(buffer, { transfer: [buffer.buffer as ArrayBuffer] });
    if (++attempt === failAt) throw new Error("Upload failed");
  });
  const reencode = vi.fn(encode);
  const tables = new GraphTableStore(
    { insertArrowFromIPCStream: insert, query: vi.fn() },
    reencode,
  );
  await expect(tables.stage(prepared, signal)).rejects.toThrow("Upload failed");
  expect(prepared.ipc).toBe(original);
  await tables.stage(prepared, signal);
  expect(original.points).toEqual(points);
  expect(original.links).toEqual(links);
  expect(insert).toHaveBeenCalledTimes(failAt + 2);
  expect(reencode).not.toHaveBeenCalled();
});

it("keeps the shared table and retry bytes on a failed partial upload", async () => {
  const insert = vi.fn(async (_bytes: Uint8Array) => {});
  const query = vi.fn();
  const tables = new GraphTableStore({ insertArrowFromIPCStream: insert, query }, encode);
  const initial = await prepareGraph([], [], signal, encode);
  const first = await tables.stage(initial, signal);
  await tables.commit(first);
  const next = {
    ...initial,
    linkKey: Symbol(),
    ipc: { ...initial.ipc!, points: new Uint8Array() },
  };
  insert.mockImplementationOnce(async (bytes) => {
    structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
    throw new Error("links upload failed");
  });
  await expect(tables.stage(next, signal)).rejects.toThrow("links upload failed");
  expect(query).toHaveBeenCalledOnce();
  expect(query.mock.calls[0][0]).not.toContain(first.points);
  expect(query.mock.calls[0][0]).not.toContain(first.links);
  expect(next.ipc.links.byteLength).toBeGreaterThan(0);
  expect((await tables.stage(next, signal)).points).toBe(first.points);
  expect(insert).toHaveBeenCalledTimes(4);
});

it("does not cache or upload a cancelled regeneration", async () => {
  const prepared = await prepareGraph([], [], signal, encode);
  prepared.ipc = null;
  const controller = new AbortController();
  const insert = vi.fn();
  const tables = new GraphTableStore(
    { insertArrowFromIPCStream: insert, query: vi.fn() },
    async (columns) => {
      controller.abort();
      return encodeGraph(columns);
    },
  );
  await expect(tables.stage(prepared, controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(prepared.ipc).toBeNull();
  expect(insert).not.toHaveBeenCalled();
});

const require = createRequire(import.meta.url);
let database: Awaited<ReturnType<typeof createDuckDB>>;
let connection: DuckDBConnection;
let store: GraphTableStore;

beforeAll(async () => {
  database = await createDuckDB(
    {
      mvp: {
        mainModule: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm"),
        mainWorker: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs"),
      },
      eh: {
        mainModule: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm"),
        mainWorker: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs"),
      },
    },
    new VoidLogger(),
    NODE_RUNTIME,
  );
  await database.instantiate();
  database.open({ path: ":memory:" });
  connection = database.connect();
  store = new GraphTableStore(
    {
      async insertArrowFromIPCStream(buffer, options) {
        connection.insertArrowFromIPCStream(buffer, options);
      },
      async query(statement) {
        return connection.query(statement);
      },
    },
    encode,
  );
}, 30_000);

afterAll(() => {
  connection?.close();
  database?.reset();
});

it("loads shared endpoint dictionaries as ordinary DuckDB strings after filtering", async () => {
  const nodes = Array.from({ length: 257 }, (_, i) => ({
    id: `文档-${String(i).padStart(7, "0")}`,
    index: i * 2,
    label: "Document",
    notebook: "test",
    path: "",
    degree: 4,
    color: "#abcabc",
  }));
  const edges = Array.from({ length: nodes.length * 2 }, (_, i) => ({
    source: nodes[i % nodes.length].index,
    target: nodes[(i * 3) % nodes.length].index,
    kind: EDGE_KINDS[i % EDGE_KINDS.length],
    weight: i + 1,
  }));
  const prepared = await prepareGraph(
    nodes,
    [{ ...edges[0], source: 1 }, ...edges],
    signal,
    encode,
  );
  const tables = await store.stage(prepared, signal);
  await store.commit(tables);
  expect(
    connection
      .query(`DESCRIBE "${tables.links}"`)
      .toArray()
      .map((row) => row.column_type),
  ).toEqual([
    "VARCHAR",
    "VARCHAR",
    "UINTEGER",
    "UINTEGER",
    "VARCHAR",
    "FLOAT",
    "FLOAT",
    "UTINYINT",
  ]);
  expect(
    connection
      .query(
        `SELECT source, target, "sourceIndex", "targetIndex", color, weight FROM "${tables.links}" ORDER BY weight`,
      )
      .toArray()
      .map((row) => row.toJSON()),
  ).toEqual(
    edges.map(({ source, target, kind, weight }) => ({
      source: nodes[source / 2].id,
      target: nodes[target / 2].id,
      sourceIndex: source / 2,
      targetIndex: target / 2,
      color: EDGE_COLORS[EDGE_KINDS.indexOf(kind)],
      weight,
    })),
  );
  await store.clear();
});

it("exposes real indexed DuckDB tables and retires only replaced graph data", async () => {
  const prepared = await prepareGraph(
    [
      {
        id: "alpha",
        index: 4,
        label: "Alpha",
        notebook: "test",
        path: "",
        degree: 1,
        color: "#abcabc",
      },
      {
        id: "beta",
        index: 9,
        label: "Beta",
        notebook: "test",
        path: "",
        degree: 1,
        color: "#abcabc",
      },
    ],
    [{ source: 4, target: 9, kind: "reference", weight: 2 }],
    new AbortController().signal,
    encode,
    { matches: new Set(["alpha"]), projected: new Map() },
  );
  const first = await store.stage(prepared, signal);
  expect(
    connection
      .query(`SELECT id, "index" FROM "${first.points}" ORDER BY "index"`)
      .toArray()
      .map((row) => row.toJSON()),
  ).toEqual([
    { id: "alpha", index: 0 },
    { id: "beta", index: 1 },
  ]);
  expect(
    connection
      .query(`SELECT id, label FROM "${first.points}" ORDER BY "index"`)
      .toArray()
      .map((row) => row.toJSON()),
  ).toEqual([
    { id: "alpha", label: "Alpha" },
    { id: "beta", label: "Beta" },
  ]);
  expect(
    connection
      .query(`SELECT source, target, "sourceIndex", "targetIndex", weight FROM "${first.links}"`)
      .toArray()
      .map((row) => row.toJSON()),
  ).toEqual([
    {
      source: "alpha",
      target: "beta",
      sourceIndex: 0,
      targetIndex: 1,
      weight: 2,
    },
  ]);
  await store.commit(first);
  prepared.ipc = null;
  expect(await store.stage(prepared, signal)).toBe(first);
  expect(prepared.ipc).toBeNull();

  const renamed = await prepareGraph(
    prepared.indexToNode.map((node) => ({ ...node, label: node.label + "!" })),
    prepared.indexToEdge,
    signal,
    encode,
    prepared.searchOrigins,
    prepared,
  );
  expect(renamed.ipc?.links.byteLength).toBe(0);
  const cancelled = await store.stage(renamed, signal);
  expect(cancelled.links).toBe(first.links);
  await store.discard(cancelled);
  expect(connection.query(`SELECT * FROM "${first.links}"`).numRows).toBe(1);
  const second = await store.stage(renamed, signal);
  expect(second.links).toBe(first.links);
  expect(
    connection.query(`SELECT label FROM "${second.points}" WHERE id='alpha'`).get(0)?.label,
  ).toBe("Alpha!");
  // The previous renderer can still read its source until the replacement commits.
  expect(
    Number(connection.query(`SELECT COUNT(*) AS total FROM "${first.points}"`).get(0)?.total),
  ).toBe(2);
  await store.commit(second);
  expect(
    connection.query(
      `SELECT table_name FROM information_schema.tables WHERE table_name = '${first.points}'`,
    ).numRows,
  ).toBe(0);
  expect(
    Number(connection.query(`SELECT COUNT(*) AS total FROM "${second.points}"`).get(0)?.total),
  ).toBe(2);
  const weighted = await prepareGraph(
    renamed.indexToNode,
    [{ ...renamed.indexToEdge[0], weight: 9 }],
    signal,
    encode,
    renamed.searchOrigins,
    renamed,
  );
  expect(weighted.ipc?.points.byteLength).toBe(0);
  const third = await store.stage(weighted, signal);
  expect(third.points).toBe(second.points);
  expect(third.links).not.toBe(second.links);
  await store.commit(third);
  expect(connection.query(`SELECT * FROM "${third.points}"`).numRows).toBe(2);
  expect(connection.query(`SELECT weight FROM "${third.links}"`).get(0)?.weight).toBe(9);
  // A partial result must also recover if the shared table disappeared before staging.
  await store.clear();
  const recovered = await store.stage(weighted, signal);
  expect(
    connection.query(`SELECT label FROM "${recovered.points}" WHERE id='alpha'`).get(0)?.label,
  ).toBe("Alpha!");
  await store.commit(recovered);
  // Losing the active tables requires a fresh encoding of the same prepared graph.
  await store.clear();
  const restored = await store.stage(prepared, signal);
  expect(prepared.ipc).not.toBeNull();
  expect(
    connection
      .query(`SELECT id, "index", "labelWeight" FROM "${restored.points}" ORDER BY "index"`)
      .toArray()
      .map((row) => row.toJSON()),
  ).toEqual([
    { id: "alpha", index: 0, labelWeight: 3 },
    { id: "beta", index: 1, labelWeight: 1 },
  ]);
  expect(
    connection
      .query(`SELECT source, target, "sourceIndex", "targetIndex", weight FROM "${restored.links}"`)
      .toArray()
      .map((row) => row.toJSON()),
  ).toEqual([{ source: "alpha", target: "beta", sourceIndex: 0, targetIndex: 1, weight: 2 }]);
  await store.commit(restored);
  const withoutLinks = await prepareGraph(
    [
      {
        id: "alpha",
        index: 4,
        label: "Alpha",
        notebook: "test",
        path: "",
        degree: 0,
        color: "#abcabc",
      },
    ],
    [],
    new AbortController().signal,
    encode,
  );
  const zero = await store.stage(withoutLinks, signal);
  expect(connection.query(`SELECT * FROM "${zero.links}"`).numRows).toBe(0);
  expect(
    connection
      .query(`DESCRIBE "${zero.links}"`)
      .toArray()
      .map((row) => row.column_name),
  ).toEqual([
    "source",
    "target",
    "sourceIndex",
    "targetIndex",
    "color",
    "weight",
    "width",
    "style",
  ]);
  await store.commit(zero);
  await store.clear();
  expect(
    connection.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'atlas_%'",
    ).numRows,
  ).toBe(0);
});
