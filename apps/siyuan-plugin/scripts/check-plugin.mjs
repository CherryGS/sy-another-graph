import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { runInNewContext } from "node:vm";
import { fromMarkdown } from "mdast-util-from-markdown";
import { verifyMentionWorker } from "./check-mentions-worker.mjs";
import { verifyPreparationWorker } from "./check-preparation-worker.mjs";
import { verifyContentExclusionsWorker } from "./check-content-exclusions-worker.mjs";
import { verifyLayoutGroupsWorker } from "./check-layout-groups-worker.mjs";

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const manifest = readJson("../public/plugin.json");
const packageJson = readJson("../package.json");
const builtManifest = readJson("../dist/plugin.json");

assert.equal(manifest.name, packageJson.name, "Plugin and package names must agree");
assert.equal(manifest.version, packageJson.version, "Plugin and package versions must agree");
assert.deepEqual(builtManifest, manifest, "The build must copy the current plugin manifest");
assert.ok(manifest.displayName.default, "A default display name is required");
assert.ok(manifest.description.default, "A default description is required");

for (const file of [
  "index.js",
  "index.css",
  "third-party-mentions.txt",
  "third-party-communities.txt",
  ...Object.values(manifest.readme),
  "ui/index.html",
]) {
  assert.ok(
    existsSync(new URL(`../dist/${file}`, import.meta.url)),
    `Missing build asset: ${file}`,
  );
}

// A file present only in dist still returns 404 in the online marketplace.
const root = new URL("../../../", import.meta.url);
const repo = `${manifest.url}/blob/v${manifest.version}/`;
for (const file of new Set(Object.values(manifest.readme))) {
  const markdown = readFileSync(new URL(`../dist/${file}`, import.meta.url), "utf8");
  const images = [];
  function checkLinks(node) {
    if (node.type === "image") {
      const path = posix.join(posix.dirname(file), node.url);
      const source = readFileSync(new URL(path, root));
      const built = readFileSync(new URL(`../dist/${path}`, import.meta.url));
      assert.ok(source.length && source.equals(built), `Marketplace image mismatch: ${path}`);
      images.push(path);
    } else if (node.type === "link" && !node.url.startsWith("#")) {
      assert.match(node.url, /^https:\/\//, `Unresolved marketplace link in ${file}: ${node.url}`);
      if (node.url.startsWith(repo)) {
        const path = node.url.slice(repo.length);
        assert.ok(existsSync(new URL(path, root)), `Missing repository link target: ${path}`);
      }
    }
    node.children?.forEach(checkLinks);
  }
  checkLinks(fromMarkdown(markdown));
  assert.ok(images.length, `Missing marketplace images in ${file}`);
}

// Prevent a fallback import from silently doubling the packaged database runtime.
const assets = readdirSync(new URL("../dist/ui/assets/", import.meta.url));
for (const pattern of [/^duckdb-eh-.*\.wasm$/, /^duckdb-browser-eh\.worker-.*\.js$/])
  assert.equal(
    assets.filter((file) => pattern.test(file)).length,
    1,
    `Missing EH asset: ${pattern}`,
  );
assert.ok(!assets.some((file) => /^duckdb-.*mvp/.test(file)), "Do not bundle DuckDB MVP assets");

// Check the generated loader contract without attaching to a live SiYuan workspace.
class HostPlugin {}
const pluginModule = { exports: {} };
const bundle = readFileSync(new URL("../dist/index.js", import.meta.url), "utf8");

runInNewContext(
  bundle,
  {
    module: pluginModule,
    exports: pluginModule.exports,
    require(id) {
      assert.equal(id, "siyuan", "The host adapter should only require the SiYuan API");
      return { Plugin: HostPlugin };
    },
  },
  { filename: "dist/index.js", timeout: 1_000 },
);

assert.equal(
  typeof pluginModule.exports,
  "function",
  "SiYuan expects a CommonJS plugin constructor",
);
assert.ok(
  pluginModule.exports.prototype instanceof HostPlugin,
  "The entry must extend the host Plugin",
);

await verifyMentionWorker();
await verifyPreparationWorker();
await verifyContentExclusionsWorker();
await verifyLayoutGroupsWorker();
console.log("Plugin metadata, build assets, CommonJS entry, and bundled workers are valid.");
