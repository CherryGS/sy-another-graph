import { afterEach, describe, expect, it, vi } from "vitest";
import { DiscoveryClient, validDiscoveryResult, type DiscoveryWorkerPort } from "./client";
import { discover } from "./algorithm";
import type { DiscoveryRequest, DiscoveryResult } from "./types";

const request = (): DiscoveryRequest => ({
  nodes: 3,
  endpoints: new Uint32Array([0, 2, 1, 2]),
  seeds: [0],
  rule: "shared-targets",
});
const worker = (): DiscoveryWorkerPort => ({
  postMessage: vi.fn(),
  terminate: vi.fn(),
  onmessage: null,
  onerror: null,
  onmessageerror: null,
});
afterEach(() => vi.useRealTimers());
describe("discovery worker ownership", () => {
  it("transfers an owned numeric topology without graph bodies or detaching caller inputs", async () => {
    const w = worker(),
      input = request();
    const client = new DiscoveryClient(() => w);
    const pending = client.query(input, new AbortController().signal);
    const [payload, buffers] = vi.mocked(w.postMessage).mock.calls[0];
    expect(Object.keys(payload).sort()).toEqual([
      "candidate",
      "endpoints",
      "nodes",
      "requestId",
      "rule",
      "seeds",
    ]);
    expect(payload.endpoints).toEqual(input.endpoints);
    expect(payload.endpoints!.buffer).not.toBe(input.endpoints.buffer);
    expect(buffers).toEqual([payload.endpoints!.buffer]);
    const result = discover(input);
    w.onmessage!({ data: { requestId: 1, result } } as MessageEvent);
    await expect(pending).resolves.toEqual(result);
    expect(w.terminate).not.toHaveBeenCalled();
    const detail = { ...input, candidate: 1 };
    const next = client.query(detail, new AbortController().signal);
    expect(vi.mocked(w.postMessage).mock.calls[1]).toEqual([
      { requestId: 2, nodes: 3, seeds: [0], rule: "shared-targets", candidate: 1 },
      [],
    ]);
    w.onmessage!({ data: { requestId: 1, result } } as MessageEvent);
    w.onmessage!({ data: { requestId: 2, result: discover(detail) } } as MessageEvent);
    await expect(next).resolves.toEqual(discover(detail));
    client.dispose();
    expect(w.terminate).toHaveBeenCalledOnce();
    expect(w.onmessage).toBeNull();
    expect(input.endpoints.byteLength).toBe(16);
  });
  it("retires the old worker on graph change and rebuilds after a crash", async () => {
    const workers = [worker(), worker(), worker()];
    let i = 0;
    const client = new DiscoveryClient(() => workers[i++]);
    const signal = new AbortController().signal;
    const input = request();
    const first = client.query(input, signal);
    workers[0].onmessage!({ data: { requestId: 1, result: discover(input) } } as MessageEvent);
    await first;
    const replacement = request();
    const second = client.query(replacement, signal);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    workers[1].onerror!({ message: "failed" } as ErrorEvent);
    await expect(second).rejects.toThrow("failed");
    const third = client.query(replacement, signal);
    expect(vi.mocked(workers[2].postMessage).mock.calls[0][0].endpoints).toEqual(input.endpoints);
    client.dispose();
    await expect(third).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[2].terminate).toHaveBeenCalledOnce();
  });
  it("terminates replaced work and ignores a captured late response", async () => {
    const w = worker(),
      controller = new AbortController();
    const pending = new DiscoveryClient(() => w).query(request(), controller.signal);
    const late = w.onmessage!;
    const rejection = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    late({ data: { requestId: 1, result: discover(request()) } } as MessageEvent);
    await rejection;
    expect(w.terminate).toHaveBeenCalledOnce();
  });
  it.each(["timeout", "error", "unreadable", "malformed", "post"])(
    "cleans up a %s failure",
    async (kind) => {
      vi.useFakeTimers();
      const w = worker();
      if (kind === "post")
        vi.mocked(w.postMessage).mockImplementation(() => {
          throw new Error("transfer failed");
        });
      const pending = new DiscoveryClient(() => w).query(request(), new AbortController().signal);
      const rejection = expect(pending).rejects.toThrow();
      if (kind === "timeout") await vi.advanceTimersByTimeAsync(60_000);
      if (kind === "error") w.onerror!({ message: "worker failed" } as ErrorEvent);
      if (kind === "unreadable") w.onmessageerror!({} as MessageEvent);
      if (kind === "malformed")
        w.onmessage!({
          data: {
            requestId: 1,
            result: { kind: "candidates", total: 1, candidates: [{ node: 99 }] },
          },
        } as MessageEvent);
      await rejection;
      expect(w.terminate).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("keeps budget failures localizable and validates evidence against its exact request", async () => {
    const w = worker();
    const pending = new DiscoveryClient(() => w).query(request(), new AbortController().signal);
    w.onmessage!({ data: { requestId: 1, error: { code: "discovery.budget" } } } as MessageEvent);
    await expect(pending).rejects.toMatchObject({ detail: { code: "discovery.budget" } });
    const input = { ...request(), candidate: 1 };
    const result = discover(input);
    expect(validDiscoveryResult(result, input)).toBe(true);
    expect(validDiscoveryResult(result, { ...input, candidate: 2 })).toBe(false);
    expect(
      validDiscoveryResult(
        {
          kind: "evidence",
          candidate: 1,
          matches: [{ seed: 0, common: 2, score: 1, supports: [2, 2] }],
        },
        input,
      ),
    ).toBe(false);
    expect(validDiscoveryResult(null as unknown as DiscoveryResult, input)).toBe(false);
  });
});
