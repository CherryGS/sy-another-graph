import assert from "node:assert/strict";
import { checkWorker } from "./check-worker.mjs";

export async function verifyMentionWorker() {
  await checkWorker("mentions", async (worker, receive) => {
    const blocks = [
      { id: "a", rootId: "a", type: "d", title: "Source", ial: "", markdown: null },
      { id: "b", rootId: "b", type: "d", title: "A&B", ial: "", markdown: null },
      {
        id: "p",
        rootId: "a",
        type: "p",
        title: "",
        ial: "",
        markdown: '**A&amp;B** 01 `A&B` ((20260822181032-6spbotb "A&B"))',
      },
      { id: "noise", rootId: "noise", type: "d", title: "01", ial: "", markdown: null },
    ];
    worker.postMessage({ kind: "load", revision: 1, blocks, excludedPatterns: ["^\\d{2}$"] });
    worker.postMessage({
      kind: "scope",
      revision: 1,
      scopeRevision: 1,
      scope: {
        entries: blocks.map((block, index) => ({ id: block.id, displayId: block.id, index })),
        explicitPairs: [],
      },
    });
    worker.postMessage({
      kind: "query",
      revision: 1,
      scopeRevision: 1,
      request: 1,
      mode: "all",
      chosenIds: [],
    });
    const message = await receive();
    assert.equal(message.result.edges.length, 1);
    assert.equal(message.result.edges[0].weight, 1);
    assert.equal(message.result.edges[0].provenance[0].mention.matched, "A&B");
  });
  await checkWorker("exclusion-preview", async (worker, receive) => {
    worker.postMessage({
      kind: "load",
      revision: 1,
      blocks: [
        { id: "a", title: "０１", ial: '{: alias="Other"}' },
        { id: "b", title: "01", ial: "" },
        { id: "c", title: "101", ial: "" },
      ],
    });
    worker.postMessage({
      kind: "preview",
      revision: 1,
      request: 1,
      rules: { phrases: [], patterns: ["^\\d{2}$"] },
    });
    const first = await receive();
    assert.equal(first.pageRequest, 0);
    assert.equal(first.page.matchedNames, 1);
    assert.equal(first.page.matchedNodes, 2);

    assert.deepEqual(
      first.page.rows.map((row) => row.id),
      ["a", "b"],
    );
    worker.postMessage({
      kind: "page",
      revision: 1,
      request: 1,
      pageRequest: 1,
      offset: 0,
      query: "b",
    });
    const message = await receive();
    assert.equal(message.pageRequest, 1);
    assert.equal(message.page.matchedNames, 1);
    assert.equal(message.page.matchedNodes, 2);

    assert.deepEqual(
      message.page.rows.map((row) => row.id),
      ["b"],
    );
  });
}
