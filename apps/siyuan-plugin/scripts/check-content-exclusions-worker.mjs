import assert from "node:assert/strict";
import { checkWorker } from "./check-worker.mjs";

export async function verifyContentExclusionsWorker() {
  await checkWorker("content-exclusions", async (worker, receive) => {
    const node = (id, index, label, parentId, blockType = "d", rootId = id) => ({
      id,
      index,
      label,
      parentId,
      blockType,
      rootId,
      notebook: "",
      path: "",
    });
    worker.postMessage({
      source: {
        nodes: [
          node("category", 0, "2026-09"),
          node("body", 1, "", "category", "p", "category"),
          node("kept", 2, "Child document", "category"),
          node("archive", 3, "Archive"),
          node("removed", 4, "Child document", "archive"),
        ],
        edges: [],
      },
      rules: [
        { kind: "regex", value: "^\\d{4}-\\d{2}$", scope: "document" },
        { kind: "text", value: "archive", scope: "subtree" },
      ],
    });
    const message = await receive();
    assert.deepEqual(message.result, {
      ids: ["category", "body", "archive", "removed"],
      matchedRoots: 2,
      documents: 3,
      blocks: 1,
    });

    worker.postMessage({
      source: {
        nodes: ["a", "b", "x", "y"].map((id, index) => ({
          id,
          index,
          label: id,
          blockType: "d",
          rootId: id,
          notebook: "",
          path: "",
          emptyDocument: index > 1,
        })),
        edges: [
          [0, 2],
          [2, 1],
          [0, 3],
          [3, 1],
        ].map(([source, target]) => ({ source, target, kind: "reference", weight: 1 })),
      },
      rules: [],
      context: {
        pipeline: {
          order: ["subtree", "document", "empty"],
          enabled: { subtree: true, document: true, empty: true },
          preserveConnections: true,
        },
        projection: {
          notebook: "",
          scopeId: "",
          includeChildDocuments: true,
          excludeIds: [],
          references: true,
          hierarchy: false,
          databases: true,
          documentsOnly: true,
          hiddenTypes: [],
        },
      },
    });
    const pipeline = await receive();
    assert.deepEqual(pipeline.result.ids, ["y"]);
    assert.deepEqual(pipeline.result.steps[2].retainedIds, ["x"]);
    assert.equal(pipeline.result.steps[2].removedIds.length, 1);
  });
}
