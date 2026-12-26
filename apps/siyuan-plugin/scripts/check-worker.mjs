import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { Worker } from "node:worker_threads";

export async function checkWorker(name, check) {
  const assets = new URL("../dist/ui/assets/", import.meta.url);
  const pattern = new RegExp(String.raw`^${name}\.worker-[\w-]+\.js$`);
  const bundles = readdirSync(assets).filter((file) => pattern.test(file));
  assert.equal(bundles.length, 1, `Expected one ${name} worker`);
  const worker = new Worker(new URL("./worker-bootstrap.mjs", import.meta.url), {
    workerData: new URL(bundles[0], assets).href,
  });
  const signal = AbortSignal.timeout(10_000);
  async function receive(kind = "result") {
    while (true) {
      const [message] = await once(worker, "message", { signal });
      if (message.kind === "error")
        throw new Error(message.message ?? JSON.stringify(message.error));
      if (message.kind === kind) return message;
    }
  }
  try {
    await receive("boot");
    await check(worker, receive);
  } catch (error) {
    throw new Error(`${name} worker: ${signal.aborted ? "timed out" : error.message}`, {
      cause: error,
    });
  } finally {
    await worker.terminate();
  }
}
