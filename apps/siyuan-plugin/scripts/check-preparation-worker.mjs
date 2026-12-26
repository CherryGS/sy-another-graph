import assert from "node:assert/strict";
import { checkWorker } from "./check-worker.mjs";
import { tableFromIPC } from "apache-arrow";

export async function verifyPreparationWorker() {
  await checkWorker("graph-preparation", async (worker, receive) => {
    const send = async (request, withEdges, only) => {
      const columns = {
        only,
        points: {
          id: ["alpha", "beta"],
          label: ['<img src="https://invalid.example/pixel"> & Alpha', "Beta"],
          notebook: ["book", "book"],
          color: ["#123456", "#abcdef"],
          branchColor: ["#123456", "#abcdef"],
          neighbors: new Uint32Array([1, 1]),
          typeColor: ["#123456", "#abcdef"],
          degree: new Float32Array([2, 1]),
          accentedIndices: new Uint32Array([1]),
        },
        links: {
          sourceIndex: new Uint32Array(withEdges ? [0, 1, 1] : []),
          targetIndex: new Uint32Array(withEdges ? [1, 0, 1] : []),
          colorIndex: new Uint8Array(withEdges ? [0, 2, 1] : []),
          weight: new Float32Array(withEdges ? [2, 1, 1] : []),
          width: new Float32Array(withEdges ? [1.75, 0.95, 0.95] : []),
          style: new Uint8Array(withEdges ? [0, 1, 2] : []),
        },
      };
      worker.postMessage({ request, columns }, [
        columns.points.degree.buffer,
        columns.points.neighbors.buffer,
        columns.points.accentedIndices.buffer,
        ...Object.values(columns.links).map((column) => column.buffer),
      ]);
      assert.equal(columns.points.degree.byteLength, 0, "Transfer only owned input buffers");
      const message = await receive("prepared");
      assert.equal(message.request, request);
      assert.equal(message.pointsCount, 2);
      return message;
    };
    for (const request of [1, 2]) {
      const message = await send(request, request === 1);
      const points = tableFromIPC(message.ipc.points),
        links = tableFromIPC(message.ipc.links);
      assert.equal(
        points.getChild("label").get(0),
        "&lt;img src=&quot;https://invalid.example/pixel&quot;&gt; &amp; Alpha",
      );
      assert.ok(points.getChild("labelWeight").get(1) > points.getChild("labelWeight").get(0));
      assert.equal(links.getChild("source").type.toString(), "Utf8");
      if (request === 1) {
        assert.equal(message.linksCount, 3);
        assert.deepEqual(Array.from(links.getChild("sourceIndex")), [0, 1, 1]);
        assert.deepEqual(Array.from(links.getChild("style")), [0, 1, 2]);
        assert.deepEqual(Array.from(links.getChild("color")), ["#91b7df", "#60728d", "#d6b670"]);
      } else {
        assert.equal(message.linksCount, 0);
        assert.equal(links.numRows, 0);
      }
    }
    const pointsOnly = await send(3, false, "points");
    assert.equal(pointsOnly.ipc.links.byteLength, 0);
    assert.equal(tableFromIPC(pointsOnly.ipc.points).numRows, 2);
    const linksOnly = await send(4, true, "links");
    assert.equal(linksOnly.ipc.points.byteLength, 0);
    assert.equal(tableFromIPC(linksOnly.ipc.links).numRows, 3);
  });
}
