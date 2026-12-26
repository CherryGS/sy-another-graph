import { useLocale } from "../../../shared/i18n/react";
import { t } from "../../../shared/i18n/runtime";
import { presentNode } from "../../presentation/present-nodes";
import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown, GitBranch, X } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import type { WorkbenchState } from "../../model/state";
import type { GraphNode } from "../../../core/graph/types";
import { nodeColor } from "../../presentation/node-colors";
import { nodeType } from "../../../core/scope/graph-model";
import { NODE_TYPE_LABELS, nodeLocation } from "../../presentation/graph-labels";
import { NodeRelations } from "./NodeRelations";
import { NativePreviewButton } from "./NativePreviewButton";
import { SearchOriginBadge } from "./SearchOriginBadge";
import { searchOriginDescription } from "../../presentation/search-origins";
import { UNREACHABLE } from "../../../modules/layout/layers";
import { InspectorPanel } from "./InspectorPanel";

const TARGET_PAGE_SIZE = 40;

export function NodeInspector({ state }: { state: WorkbenchState }) {
  useLocale();
  const [target, setTarget] = useState("");
  const [choices, setChoices] = useState<{
    graph: WorkbenchState["currentGraph"];
    matches: GraphNode[];
    limit: number;
  } | null>(null);
  if (choices && choices.graph !== state.currentGraph) setChoices(null);
  const submit = (value: string) => {
    const matches = state.findPath(value);
    setChoices(matches ? { graph: state.currentGraph, matches, limit: TARGET_PAGE_SIZE } : null);
  };
  const targetId = useId();
  const node = state.selected;
  if (!node) return null;
  const layer = state.layeredLayout.layers?.distanceById.get(node.id);
  const nativeId = state.nativeBlockId(node.id);
  const location = nodeLocation(node);
  const notebook = state.data?.notebooks.find((book) => book.id === node.notebook);

  return (
    <InspectorPanel aria-label={t("text.nodeDetails")}>
      <Card variant="overlay" className="h-full min-h-0">
        <CardHeader>
          <CardTitle className="flex min-w-0 items-center gap-2">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{
                background: nodeColor(
                  presentNode(node, state.currentGraph, state.data?.notebooks ?? []),
                  state.colorBy,
                  state.graphSettings?.typeColors,
                ),
              }}
            />
            {nativeId ? (
              <NativePreviewButton
                nativeId={nativeId}
                title={t("text.hoverOverTheTitleToPreviewTheSource")}
                variant="ghost"
                className="h-7 min-w-0 flex-1 justify-start px-0.5 font-medium"
                aria-label={t("text.openNodeSourceValue", { p0: node.label })}
                onClick={() => state.openDocument(node.id)}
              >
                <span data-native-preview-anchor className="min-w-0 truncate">
                  {node.label}
                </span>
                <ArrowUpRight data-icon="inline-end" />
              </NativePreviewButton>
            ) : (
              <span className="min-w-0 truncate" title={node.label}>
                {node.label}
              </span>
            )}
          </CardTitle>
          <CardAction>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("text.closeNodeDetails")}
                    onClick={state.closeInspector}
                  />
                }
              >
                <X className="text-muted-foreground" />
              </TooltipTrigger>
              <TooltipContent>{t("text.closeNodeDetails")}</TooltipContent>
            </Tooltip>
          </CardAction>
          <CardDescription className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <span>{NODE_TYPE_LABELS[nodeType(node)] ?? nodeType(node)}</span>
            <SearchOriginBadge id={node.id} origins={state.searchOrigins} />
            {layer !== undefined && (
              <Badge variant="outline">
                {layer === UNREACHABLE
                  ? t("layout.unreachable")
                  : t("layout.hop", { count: layer })}
              </Badge>
            )}
            {node.notebook && (
              <span className="min-w-0 truncate" title={notebook?.name ?? node.notebook}>
                · {notebook?.name ?? node.notebook}
              </span>
            )}
          </CardDescription>
        </CardHeader>
        <ScrollArea data-scroll-panel className="min-h-0 flex-1">
          <CardContent className="flex min-w-0 flex-col gap-2.5">
            {state.searchOrigins && (
              <p className="text-xs text-muted-foreground">
                {searchOriginDescription(node.id, state.searchOrigins)}
              </p>
            )}
            {location && (
              <p className="break-words text-xs leading-relaxed text-muted-foreground">
                {location}
              </p>
            )}
            {node.content &&
              (node.blockType !== "d" || node.content.trim() !== node.label.trim()) && (
                <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {node.content}
                </p>
              )}
            {!nativeId && (
              <p className="text-xs text-muted-foreground">
                {t("text.thisNodeHasNoNativeContextAvailableFor")}
              </p>
            )}
            <NodeRelations node={node} state={state} />
            <Collapsible className="border-t pt-1">
              <CollapsibleTrigger
                render={
                  <Button
                    variant="ghost"
                    className="group h-7 w-full justify-between px-1 text-ui"
                  />
                }
              >
                {t("text.nodeInformation")}
                <ChevronDown
                  data-icon="inline-end"
                  className="motion-safe:transition-transform group-data-open:rotate-180"
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="flex flex-col gap-2 px-2 pb-2 text-xs text-muted-foreground">
                  <code className="break-all">{node.id}</code>
                  {node.path && <p className="break-all">{node.path}</p>}
                  {node.databaseId && (
                    <p className="break-all">
                      {t("text.database2")}
                      {node.databaseId}
                    </p>
                  )}
                  {node.itemId && (
                    <p className="break-all">
                      {t("text.item")}
                      {node.itemId}
                    </p>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
            <Collapsible>
              <CollapsibleTrigger
                render={
                  <Button
                    variant="ghost"
                    className="group h-7 w-full justify-between px-1 text-ui"
                  />
                }
              >
                {t("text.pathFinder")}
                <ChevronDown
                  data-icon="inline-end"
                  className="motion-safe:transition-transform group-data-open:rotate-180"
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <form
                  className="px-2 pb-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!state.busy && target) submit(target);
                  }}
                >
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor={targetId}>{t("text.targetTitleOrId")}</FieldLabel>
                      <Input
                        id={targetId}
                        aria-label={t("text.pathTargetNode")}
                        value={target}
                        onChange={(event) => {
                          setChoices(null);
                          setTarget(event.target.value);
                        }}
                      />
                    </Field>
                    {choices && (
                      <div className="flex min-w-0 flex-col gap-1">
                        <p role="status" className="text-xs text-muted-foreground">
                          {t("path.chooseTarget")}
                        </p>
                        {choices.matches.slice(0, choices.limit).map((match) => {
                          const book = state.data?.notebooks.find(
                            (item) => item.id === match.notebook,
                          );
                          const context = [book?.name, nodeLocation(match)]
                            .filter(Boolean)
                            .join(" · ");
                          return (
                            <Button
                              key={match.id}
                              type="button"
                              variant="outline"
                              className="h-auto min-w-0 flex-col items-start gap-0.5 py-1.5 text-left whitespace-normal"
                              disabled={state.busy}
                              onClick={() => {
                                setTarget(match.id);
                                submit(match.id);
                              }}
                            >
                              {context && <span className="break-all">{context}</span>}
                              <code className="break-all text-xs">{match.id}</code>
                            </Button>
                          );
                        })}
                        {choices.matches.length > choices.limit && (
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            onClick={() =>
                              setChoices({ ...choices, limit: choices.limit + TARGET_PAGE_SIZE })
                            }
                          >
                            {t("text.more")}
                          </Button>
                        )}
                      </div>
                    )}
                    <Button
                      variant="outline"
                      type="submit"
                      className="w-full"
                      disabled={state.busy || !target}
                    >
                      <GitBranch data-icon="inline-start" />
                      {t("text.findPath")}
                    </Button>
                  </FieldGroup>
                </form>
              </CollapsibleContent>
            </Collapsible>
          </CardContent>
        </ScrollArea>
      </Card>
    </InspectorPanel>
  );
}
