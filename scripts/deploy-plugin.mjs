import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { deployPlugin } from "./lib/deployment.mjs";

const workspace = process.argv[2];
assert.ok(workspace, "Pass the explicitly selected SiYuan workspace path");
const repository = resolve(import.meta.dirname, "..");
const distribution = resolve(repository, "apps/siyuan-plugin/dist");
const target = deployPlugin({
  workspace,
  distribution,
});
const manifest = JSON.parse(readFileSync(resolve(distribution, "plugin.json"), "utf8"));
console.log(`Plugin deployed: ${target}`);
console.log(
  `Reload SiYuan and enable ${manifest.displayName.default} in the downloaded plugins list.`,
);
