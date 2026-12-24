import DiscoveryWorker from "./discovery.worker.ts?worker";
import { isFailure, MessageError, message } from "../../core/diagnostics/message";
import {
  DISCOVERY_LIMITS,
  type DiscoveryCommand,
  type DiscoveryRequest,
  type DiscoveryResult,
} from "./types";

export interface DiscoveryWorkerPort {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(value: DiscoveryCommand, transfer: Transferable[]): void;
  terminate(): void;
}

export function validDiscoveryResult(result: DiscoveryResult, request: DiscoveryRequest): boolean {
  if (!result || typeof result !== "object") return false;
  const index = (n: number) => Number.isInteger(n) && n >= 0 && n < request.nodes;
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const score = (n: number) => Number.isFinite(n) && n > 0 && n <= 1 + Number.EPSILON * 16;
  const seeds = new Set(request.seeds);
  if (request.candidate === undefined)
    return (
      result.kind === "candidates" &&
      count(result.total) &&
      result.total <= request.nodes &&
      Array.isArray(result.candidates) &&
      result.candidates.length <= DISCOVERY_LIMITS.candidates &&
      result.candidates.length <= result.total &&
      new Set(result.candidates.map((item) => item?.node)).size === result.candidates.length &&
      result.candidates.every(
        (item) =>
          item &&
          index(item.node) &&
          !seeds.has(item.node) &&
          seeds.has(item.bestSeed) &&
          score(item.score) &&
          count(item.common) &&
          item.common > 0 &&
          item.common <= request.nodes &&
          count(item.matchedSeeds) &&
          item.matchedSeeds > 0 &&
          item.matchedSeeds <= seeds.size,
      )
    );
  return (
    result.kind === "evidence" &&
    result.candidate === request.candidate &&
    Array.isArray(result.matches) &&
    result.matches.length <= seeds.size &&
    new Set(result.matches.map((item) => item?.seed)).size === result.matches.length &&
    result.matches.every(
      (item) =>
        item &&
        seeds.has(item.seed) &&
        score(item.score) &&
        count(item.common) &&
        item.common > 0 &&
        item.common <= request.nodes &&
        Array.isArray(item.supports) &&
        item.supports.length === Math.min(item.common, DISCOVERY_LIMITS.supports) &&
        item.supports.every(index) &&
        new Set(item.supports).size === item.supports.length,
    )
  );
}

/** Each worker owns exactly one immutable topology. A synchronous query can only be interrupted by termination. */
export class DiscoveryClient {
  private worker: DiscoveryWorkerPort | null = null;
  private endpoints: Uint32Array | null = null;
  private sequence = 0;
  private cancel: (() => void) | null = null;
  private readonly create: () => DiscoveryWorkerPort;

  constructor(create: () => DiscoveryWorkerPort = () => new DiscoveryWorker()) {
    this.create = create;
  }

  dispose() {
    this.cancel?.();
    this.stop();
  }

  private stop() {
    if (this.worker) {
      this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
      this.worker.terminate();
    }
    this.worker = null;
    this.endpoints = null;
  }

  async query(request: DiscoveryRequest, signal: AbortSignal): Promise<DiscoveryResult> {
    signal.throwIfAborted();
    this.cancel?.();
    if (this.endpoints !== request.endpoints) this.stop();
    const first = !this.worker;
    const worker = (this.worker ??= this.create());
    this.endpoints = request.endpoints;
    const requestId = ++this.sequence;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        this.cancel = null;
        worker.onmessage = null;
        worker.onerror = worker.onmessageerror = () => {
          if (this.worker === worker) this.stop();
        };
      };
      const fail = (error: unknown) => {
        if (this.cancel !== abort) return;
        cleanup();
        this.stop();
        reject(error);
      };
      const abort = () => fail(new DOMException("Discovery request replaced", "AbortError"));
      const invalid = () => fail(new MessageError(message("discovery.invalidResult")));
      const timeout = setTimeout(
        () => fail(new MessageError(message("discovery.timeout"))),
        60_000,
      );
      this.cancel = abort;
      signal.addEventListener("abort", abort, { once: true });
      worker.onerror = (event) => fail(new Error(event.message));
      worker.onmessageerror = invalid;
      worker.onmessage = ({ data }) => {
        if (this.cancel !== abort) return;
        if (
          !data ||
          typeof data !== "object" ||
          !("requestId" in data) ||
          typeof data.requestId !== "number"
        )
          return invalid();
        if (data.requestId !== requestId) {
          if (
            Number.isSafeInteger(data.requestId) &&
            data.requestId > 0 &&
            data.requestId < requestId
          )
            return;
          return invalid();
        }
        if ("error" in data && isFailure(data.error)) return fail(new MessageError(data.error));
        const result = "result" in data ? (data.result as DiscoveryResult) : null;
        if (!result || !validDiscoveryResult(result, request)) return invalid();
        cleanup();
        resolve(result);
      };
      try {
        const { nodes, seeds, rule, candidate } = request;
        const payload: DiscoveryCommand = { requestId, nodes, seeds, rule, candidate };
        if (first) {
          const endpoints = new Uint32Array(request.endpoints);
          worker.postMessage({ ...payload, endpoints }, [endpoints.buffer]);
        } else worker.postMessage(payload, []);
      } catch (error) {
        fail(error);
      }
    });
  }
}
