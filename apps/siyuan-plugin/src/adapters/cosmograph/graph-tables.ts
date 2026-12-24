import type { AsyncDuckDBConnection } from "@duckdb/duckdb-wasm";

import { restoreGraphIPC, type PreparedGraph } from "./prepare-graph";
import type { GraphEncoder } from "./preparation-protocol";

export interface UploadedGraph {
  prepared: PreparedGraph;
  points: string;
  links: string;
}

type GraphConnection = Pick<AsyncDuckDBConnection, "insertArrowFromIPCStream" | "query">;

/** External Cosmograph connections consume existing table names, not Arrow objects. */
export class GraphTableStore {
  active: UploadedGraph | null = null;
  private sequence = 0;
  private readonly connection: GraphConnection;
  private readonly encode: GraphEncoder;

  constructor(connection: GraphConnection, encode: GraphEncoder) {
    this.connection = connection;
    this.encode = encode;
  }

  async stage(prepared: PreparedGraph, signal: AbortSignal): Promise<UploadedGraph> {
    signal.throwIfAborted();
    if (this.active?.prepared === prepared) return this.active;
    // A queued replacement may have retired the tables used for comparison.
    // Verify ownership again here, inside the serialized renderer operation.
    const active = this.active;
    const points = active?.prepared.pointKey === prepared.pointKey ? active?.points : undefined;
    const links = active?.prepared.linkKey === prepared.linkKey ? active?.links : undefined;
    let ipc = prepared.ipc;
    if (points && links) return { prepared, points, links };
    if (!ipc || (!points && !ipc.points.byteLength) || (!links && !ipc.links.byteLength))
      ipc = await restoreGraphIPC(prepared, signal, this.encode);
    signal.throwIfAborted();
    const generation = ++this.sequence;
    const uploaded: UploadedGraph = {
      prepared,
      points: points ?? `atlas_points_${generation}`,
      links: links ?? `atlas_links_${generation}`,
    };
    try {
      // DuckDB transfers/detaches these buffers. Keep the prepared bytes intact for retries.
      if (!points)
        await this.connection.insertArrowFromIPCStream(ipc.points.slice(), {
          name: uploaded.points,
          create: true,
        });
      if (!links) {
        signal.throwIfAborted();
        await this.connection.insertArrowFromIPCStream(ipc.links.slice(), {
          name: uploaded.links,
          create: true,
        });
      }
      return uploaded;
    } catch (error) {
      await this.discard(uploaded).catch(() => undefined);
      throw error;
    }
  }

  /** Retire the old source only after Cosmograph has finished reading and replacing it. */
  async commit(uploaded: UploadedGraph) {
    const previous = this.active;
    this.active = uploaded;
    if (previous && previous !== uploaded) await this.discard(previous);
  }

  async clear() {
    const previous = this.active;
    this.active = null;
    if (previous) await this.discard(previous);
  }

  async discard(uploaded: UploadedGraph) {
    if (uploaded === this.active) return;
    // These identifiers are generated above and never contain note data.
    const names = [uploaded.links, uploaded.points].filter(
      (name) => name !== this.active?.links && name !== this.active?.points,
    );
    if (!names.length) return;
    await this.connection.query(names.map((name) => `DROP TABLE IF EXISTS "${name}"`).join("; "));
  }
}
