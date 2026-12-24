import { prepareDiscovery } from "./algorithm";
import { failureOf } from "../../core/diagnostics/message";
import type { DiscoveryCommand } from "./types";

let query: ReturnType<typeof prepareDiscovery> | undefined;
self.onmessage = ({ data }: MessageEvent<DiscoveryCommand>) => {
  const { requestId, nodes, endpoints } = data;
  try {
    if (endpoints) query = prepareDiscovery(nodes, endpoints);
    if (!query) throw new Error("Missing discovery topology");
    self.postMessage({ requestId, result: query(data) });
  } catch (error) {
    self.postMessage({ requestId, error: failureOf(error) });
  }
};
