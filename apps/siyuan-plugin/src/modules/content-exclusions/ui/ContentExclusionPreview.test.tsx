// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GraphDataset, GraphEdgeKind } from "../../../core/graph/types";
import { DEFAULT_PROJECTION_RULES } from "../../../core/scope/rules";
import { t } from "../../../shared/i18n/runtime";
import type { MentionRequest } from "../../mentions/protocol";
import { defaultExclusionPipeline } from "../pipeline-model";
import { runExclusionPipeline } from "../pipeline";
import { ContentExclusionPreview } from "./ContentExclusionPreview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const data: GraphDataset = {
  nodes: ["A", "B", "C", "P"].map((id, index) => ({
    id,
    index,
    label: id,
    blockType: id === "P" ? "p" : "d",
    rootId: id === "P" ? "A" : id,
    notebook: "",
    path: "",
  })),
  edges: [{ source: 3, target: 1, kind: "reference", weight: 1 }],
  notebooks: [],
  source: "siyuan",
  loadedAt: "",
  loadMs: 0,
  referenceCount: 1,
  skippedReferences: 0,
  warnings: [],
  mentionBlocks: [],
};
const context = { projection: DEFAULT_PROJECTION_RULES, pipeline: defaultExclusionPipeline() };
const options = {
  context,
  result: runExclusionPipeline(data, [{ kind: "id", value: "P", scope: "document" }], context),
  labels: { reference: "Reference", "text-mention": "Mention" } as Record<GraphEdgeKind, string>,
  chosenIds: ["A"],
  manualPinIds: new Set<string>(),
  hideIsolated: true,
  mode: "selected" as const,
  excludedPhrases: ["test"],
  excludedPatterns: ["^other$"],
};
const props = {
  data,
  options,
  title: "Details",
  pending: false,
  total: true,
  onOpen: vi.fn(),
  onLocate: vi.fn(),
  canLocate: () => false,
};

it("keeps partial and unavailable diagnostics on an unchanged exclusion prefix", async () => {
  const unchanged = { ...options, result: runExclusionPipeline(data, [], context) };
  const limited = { ...data, skippedReferences: 1, mentionBlocks: undefined };
  const user = userEvent.setup();
  const { rerender } = render(
    <ContentExclusionPreview {...props} data={limited} options={{ ...unchanged, chosenIds: [] }} />,
  );
  await user.click(screen.getByText(t("contentExclusions.net")));
  await screen.findByText("Newly hidden isolates 0");
  expect(screen.getByText(t("contentExclusions.partial"))).toBeTruthy();
  expect(screen.queryByText(/Mentions unavailable/)).toBeNull();

  rerender(<ContentExclusionPreview {...props} data={limited} options={unchanged} />);
  await screen.findByText(/Mentions unavailable/);
  expect(screen.queryByText(/Newly hidden isolates/)).toBeNull();
  expect(screen.getByText("Lost relationships 0")).toBeTruthy();
});

it("compares both scopes on demand with the same settings, shows lost and revealed edges and discloses limits", async () => {
  const requests: MentionRequest[] = [];
  const terminate = vi.fn();
  class FakeWorker extends EventTarget {
    terminate = terminate;
    postMessage(request: MentionRequest) {
      requests.push(request);
      if (request.kind !== "query") return;
      const target = request.scopeRevision === 1 ? 2 : 1;
      const edge = {
        source: 0,
        target,
        kind: "text-mention",
        weight: 1,
        provenance: [{ sourceId: "A", targetId: data.nodes[target].id }],
      };
      queueMicrotask(() =>
        this.dispatchEvent(
          new MessageEvent("message", {
            data: {
              ...request,
              kind: "result",
              result: { edges: [edge], truncated: target === 2 },
            },
          }),
        ),
      );
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  const user = userEvent.setup();
  render(<ContentExclusionPreview {...props} />);
  expect(requests).toEqual([]);
  await user.click(screen.getByText(t("contentExclusions.net")));
  await screen.findByText(t("contentExclusions.partial"));
  expect(requests).toMatchObject([
    { kind: "load", excludedPhrases: ["test"], excludedPatterns: ["^other$"] },
    { kind: "scope", scope: { explicitPairs: [[0, 1]] } },
    { kind: "query", mode: "selected", chosenIds: ["A"] },
    { kind: "scope", scope: { explicitPairs: [] } },
    { kind: "query", mode: "selected", chosenIds: ["A"] },
  ]);
  expect(terminate).toHaveBeenCalledOnce();
  expect(screen.getByText("New relationships 1")).toBeTruthy();
  expect(screen.getByText("Newly hidden isolates 1")).toBeTruthy();
  await user.click(screen.getByText("Lost relationships 2"));
  expect(screen.getByText("Reference")).toBeTruthy();
  expect(screen.getByText("Mention")).toBeTruthy();
});

it("disposes an obsolete query and reports unavailable display counts without suppressing native losses", async () => {
  const terminate = vi.fn();
  const postMessage = vi.fn();
  vi.stubGlobal(
    "Worker",
    class extends EventTarget {
      terminate = terminate;
      postMessage = postMessage;
    },
  );
  const user = userEvent.setup();
  const { rerender } = render(<ContentExclusionPreview {...props} />);
  await user.click(screen.getByText(t("contentExclusions.net")));
  await waitFor(() => expect(postMessage).toHaveBeenCalled());
  expect(screen.getByText(t("contentExclusions.previewPending"))).toBeTruthy();
  rerender(<ContentExclusionPreview {...props} data={{ ...data, mentionBlocks: undefined }} />);
  await screen.findByText(/Mentions unavailable/);
  expect(terminate).toHaveBeenCalledOnce();
  expect(screen.queryByText(/Newly hidden isolates/)).toBeNull();
  expect(screen.getByText("Lost relationships 1")).toBeTruthy();
  await user.click(screen.getByText("Source blocks removed 1"));
  await user.click(screen.getByRole("button", { name: "P" }));
  expect(props.onOpen).toHaveBeenCalledWith("P");
});
