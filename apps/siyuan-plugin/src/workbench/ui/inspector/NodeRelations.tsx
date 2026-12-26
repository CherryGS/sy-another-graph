import { locale } from "../../../shared/i18n/runtime";
import { useLocale } from "../../../shared/i18n/react";
import { t } from "../../../shared/i18n/runtime";
import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  Database,
  FileText,
  Pilcrow,
  Repeat2,
} from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import type { GraphEdge, GraphNode } from "../../../core/graph/types";
import { getGraphLookups } from "../../../core/graph/graph-lookups";
import { nodeType } from "../../../core/scope/graph-model";
import { EDGE_KIND_LABELS, NODE_TYPE_LABELS, nodeLocation } from "../../presentation/graph-labels";
import type { WorkbenchState } from "../../model/state";
import { NativePreviewButton } from "./NativePreviewButton";
import { groupNodeRelations } from "../../model/node-relations";

const PAGE_SIZE = 12;
const GROUPS = [
  {
    key: "outgoing",
    get label() {
      return t("text.outgoingRelationships");
    },
    get description() {
      return t("text.thisNodePointsTo");
    },
    icon: ArrowUpRight,
  },
  {
    key: "incoming",
    get label() {
      return t("text.incomingRelationships");
    },
    get description() {
      return t("text.pointsToThisNode");
    },
    icon: ArrowDownLeft,
  },
  {
    key: "self",
    get label() {
      return t("text.selfRelationships");
    },
    get description() {
      return t("text.thisNodeIsBothTheSourceAndTarget");
    },
    icon: Repeat2,
  },
] as const;

function RelationGroup({
  group,
  edges,
  node,
  state,
}: {
  group: (typeof GROUPS)[number];
  edges: readonly GraphEdge[];
  node: GraphNode;
  state: WorkbenchState;
}) {
  useLocale();
  const [limit, setLimit] = useState(PAGE_SIZE);
  const byIndex = getGraphLookups(state.view).byIndex;
  const Icon = group.icon;
  return (
    <Collapsible defaultOpen>
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            className="group h-7 w-full justify-start gap-1.5 px-1 text-ui font-medium"
          />
        }
      >
        <Icon className="size-3.5 text-action" />
        {group.label}
        <Badge variant="secondary">{edges.length.toLocaleString(locale())}</Badge>
        <ChevronDown
          data-icon="inline-end"
          className="ml-auto size-3.5 text-muted-foreground motion-safe:transition-transform group-data-open:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col">
          {edges.slice(0, limit).map((edge) => {
            const other = byIndex.get(edge.source === node.index ? edge.target : edge.source);
            const type = other && nodeType(other);
            const TypeIcon =
              type === "d" ? FileText : type?.startsWith("database") ? Database : Pilcrow;
            const context =
              other &&
              [type && type !== "d" && (NODE_TYPE_LABELS[type] ?? type), nodeLocation(other)]
                .filter(Boolean)
                .join(" · ");
            return (
              <NativePreviewButton
                key={`${edge.kind}:${edge.source}:${edge.target}`}
                nativeId={other ? state.nativeBlockId(other.id) : null}
                variant="ghost"
                className="h-auto w-full flex-col items-start gap-0.5 px-1.5 py-1.5 text-left"
                onClick={() => state.inspectEdge(edge)}
                aria-label={t("text.valueValueValueViewRelationshipDetails", {
                  p0: group.description,
                  p1: other?.label ?? t("text.unknownEndpoint"),
                  p2: EDGE_KIND_LABELS[edge.kind],
                })}
              >
                <span className="flex w-full min-w-0 items-start gap-1.5">
                  <TypeIcon className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
                  <span
                    data-native-preview-anchor
                    className="line-clamp-2 min-w-0 flex-1 whitespace-normal wrap-anywhere text-left"
                  >
                    {other?.label ?? t("text.unknownEndpoint")}
                  </span>
                  <span
                    className="max-w-1/2 truncate text-xs leading-5 text-muted-foreground"
                    title={EDGE_KIND_LABELS[edge.kind]}
                  >
                    {EDGE_KIND_LABELS[edge.kind]}
                  </span>
                </span>
                {(context || edge.ambiguous || edge.weight > 1) && (
                  <span className="flex w-full items-center gap-1.5 pl-5.5 text-xs text-muted-foreground">
                    {context && (
                      <span className="min-w-0 truncate" title={context}>
                        {context}
                      </span>
                    )}
                    {edge.ambiguous && (
                      <Badge variant="outline">{t("text.sameNameCandidate")}</Badge>
                    )}
                    {edge.weight > 1 && (
                      <span className="ml-auto shrink-0">
                        {edge.weight.toLocaleString(locale())} {t("text.records")}
                      </span>
                    )}
                  </span>
                )}
              </NativePreviewButton>
            );
          })}
          {!edges.length && (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">
              {t("relations.emptyGroup", { group: group.label })}
            </p>
          )}
          {edges.length > limit && (
            <Button
              variant="link"
              size="sm"
              className="mt-1 w-full"
              onClick={() => setLimit((value) => value + PAGE_SIZE)}
            >
              {t("relations.showMore", { group: group.label, count: edges.length - limit })}
            </Button>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function NodeRelations({ node, state }: { node: GraphNode; state: WorkbenchState }) {
  useLocale();
  const incident = getGraphLookups(state.view).incidentEdges(node.index);
  const groups = useMemo(() => groupNodeRelations(node.index, incident), [node.index, incident]);
  return (
    <section aria-label={t("text.visibleRelationships")} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t("text.visibleRelationships")}</h3>
        <Badge variant="secondary">{incident.length.toLocaleString(locale())}</Badge>
      </div>
      {incident.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground">
            {t("text.hoverToPreviewTheSourceClickForRelationship")}
          </p>
          {GROUPS.filter((group) => group.key !== "self" || groups.self.length).map((group) => (
            <RelationGroup
              key={group.key}
              group={group}
              edges={groups[group.key]}
              node={node}
              state={state}
            />
          ))}
        </>
      ) : (
        <p className="py-1 text-xs text-muted-foreground">
          {t("text.noVisibleRelationships")} · {t("text.adjustTheGraphFiltersOrExpansionScope")}
        </p>
      )}
    </section>
  );
}
