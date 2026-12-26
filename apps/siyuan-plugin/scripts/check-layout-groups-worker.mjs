import assert from "node:assert/strict";
import { checkWorker } from "./check-worker.mjs";

export async function verifyLayoutGroupsWorker() {
  await checkWorker("layout-groups", async (worker, receive) => {
    worker.postMessage({
      nodes: [
        { id: "a", title: "Project Alpha" },
        { id: "b", title: "Project Beta" },
        { id: "c", title: "Other" },
        { id: "d", title: "Unmatched" },
        { id: "e", title: "Nested block" },
      ],
      source: {
        nodes: [
          { id: "c", index: 2, blockType: "d", label: "", notebook: "", path: "" },
          {
            id: "hidden",
            index: 5,
            blockType: "d",
            parentId: "c",
            label: "",
            notebook: "",
            path: "",
          },
          {
            id: "e",
            index: 4,
            blockType: "p",
            parentId: "hidden",
            rootId: "hidden",
            label: "",
            notebook: "",
            path: "",
          },
        ],
        edges: [],
      },
      sets: [
        {
          id: "first",
          name: "First",
          enabled: true,
          rules: [{ kind: "regex", value: "^project alpha$" }],
        },
        {
          id: "second",
          name: "Second",
          enabled: true,
          rules: [
            { kind: "text", value: "project" },
            { kind: "id", value: "c" },
          ],
        },
      ],
    });
    const message = await receive();
    assert.deepEqual([...message.result.membership], [0, 1, 1, 0xffffffff, 1]);
    assert.deepEqual([...message.result.matches], [1, 4]);
    assert.deepEqual([...message.result.sizes], [1, 3]);
    assert.deepEqual(message.result.keys, ["first", "second"]);
    assert.equal(message.result.count, 1);
  });
}
