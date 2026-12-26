import { message, MessageError } from "../../core/diagnostics/message";
import type { GraphDataset } from "../../core/graph/types";
import type { CurrentGraph } from "../../core/scope/graph-model";
import { MentionClient, type MentionInput, type MentionSnapshot } from "./client";
import { mentionScope, withMentionEdges } from "./graph-integration";

export type ComparisonSettings = Pick<
  MentionInput,
  "chosenIds" | "mode" | "excludedPhrases" | "excludedPatterns"
>;

export function mentionsEnabled(settings: ComparisonSettings) {
  return settings.mode !== "off" && (settings.mode !== "selected" || settings.chosenIds.length > 0);
}

/** Reuse one private index across the two projections without changing the
 * active graph's scope, query, or name-exclusion baseline. */
export async function compareMentionScopes(
  data: GraphDataset,
  pair: { before: CurrentGraph; after: CurrentGraph },
  settings: ComparisonSettings,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!mentionsEnabled(settings)) return { ...pair, partial: false };
  const blocks = data.mentionBlocks;
  if (!blocks) throw new MessageError(message("text.refreshTheGraphToReadTheTextNeeded"));
  let publish: (snapshot: MentionSnapshot) => void;
  const client = new MentionClient(
    () => new Worker(new URL("./mentions.worker.ts", import.meta.url), { type: "module" }),
    (snapshot) => publish(snapshot),
  );
  let partial = false;
  const query = async (graph: CurrentGraph) => {
    signal.throwIfAborted();
    const input = { ...settings, blocks, scope: mentionScope(data, graph) };
    return new Promise<CurrentGraph>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      publish = (snapshot) => {
        if (snapshot.input !== input || snapshot.pending) return;
        signal.removeEventListener("abort", abort);
        if (snapshot.error) return reject(new MessageError(snapshot.error));
        const { result, progress } = snapshot;
        partial ||=
          result.truncated ||
          !!(progress.skippedKeywords || progress.skippedSources || progress.limitedSources);
        resolve(withMentionEdges(graph, result.edges));
      };
      client.update(input);
    });
  };
  try {
    const before = await query(pair.before);
    const after = pair.before === pair.after ? before : await query(pair.after);
    return { before, after, partial };
  } finally {
    client.dispose();
  }
}
