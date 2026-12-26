import { locale, t } from "../../shared/i18n/runtime";
import { useLocale } from "../../shared/i18n/react";

import { useId, useMemo } from "react";
import { List } from "lucide-react";
import { Button } from "@/shared/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/shared/ui/popover";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Separator } from "@/shared/ui/separator";
import { getNodeTypeCounts } from "../../core/graph/graph-summary";
import { NODE_TYPE_LABELS } from "../presentation/graph-labels";
import { NODE_TYPE_COLORS, nodeTypeColor } from "../presentation/node-colors";
import type { GraphNode } from "../../core/graph/types";
import { SEARCH_ORIGIN_LABELS, SEARCH_MATCH_RING_COLOR } from "../presentation/search-origins";
import {
  searchNodeOrigin,
  type SearchOrigin,
  type SearchOrigins,
} from "../../modules/search/origins";

export function GraphLegend({
  nodes,
  searchOrigins,
}: {
  nodes: readonly GraphNode[];
  searchOrigins?: SearchOrigins;
}) {
  useLocale();
  const titleId = useId();
  const origins = useMemo(() => {
    if (!searchOrigins) return null;
    const counts: Record<SearchOrigin, number> = { match: 0, "projected-match": 0, ancestor: 0 };
    for (const node of nodes) counts[searchNodeOrigin(node.id, searchOrigins)!]++;
    return counts;
  }, [nodes, searchOrigins]);
  const types = useMemo(() => {
    const order = Object.keys(NODE_TYPE_COLORS);
    return [...getNodeTypeCounts(nodes)].sort(([left], [right]) => {
      const leftIndex = order.indexOf(left);
      const rightIndex = order.indexOf(right);
      return (
        (leftIndex < 0 ? order.length : leftIndex) - (rightIndex < 0 ? order.length : rightIndex) ||
        left.localeCompare(right)
      );
    });
  }, [nodes]);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="toolbar"
            size="sm"
            className="max-narrow:w-7 max-narrow:px-1"
            title={t("text.legend")}
            disabled={!nodes.length}
          />
        }
      >
        <List data-icon="inline-start" />
        <span className="max-narrow:sr-only">{t("text.legend")}</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-labelledby={titleId}
        className="legend-popover w-[min(20rem,calc(100vw-1.5rem))] gap-0 p-0"
      >
        <PopoverHeader className="mb-2 border-b px-3 py-2">
          <PopoverTitle id={titleId}>{t("text.legend")}</PopoverTitle>
        </PopoverHeader>
        <ScrollArea
          className="legend-scroll h-[min(20rem,max(0px,calc(var(--available-height)-3rem)))]"
          data-scroll-panel
        >
          <div
            role="region"
            aria-label={t("text.nodeTypeList")}
            tabIndex={0}
            className="flex flex-col gap-3 px-3 pb-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
          >
            {origins && (
              <>
                <dl
                  className="flex flex-col gap-2 text-sm"
                  aria-label={t("text.searchOriginLegend")}
                >
                  {(["match", "projected-match", "ancestor"] as const)
                    .filter((origin) => origin !== "projected-match" || origins[origin] > 0)
                    .map((origin) => (
                      <div key={origin} className="flex items-center gap-3">
                        <dt className="flex flex-1 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="flex size-3.5 shrink-0 items-center justify-center rounded-full border-2"
                            style={{
                              borderColor:
                                origin === "ancestor" ? "transparent" : SEARCH_MATCH_RING_COLOR,
                            }}
                          >
                            <span className="size-1 rounded-full bg-foreground" />
                          </span>
                          {origin === "ancestor" ? t("text.noRing") : t("text.magentaRing")} ·{" "}
                          {SEARCH_ORIGIN_LABELS[origin]}
                        </dt>
                        <dd className="tabular-nums">{origins[origin].toLocaleString(locale())}</dd>
                      </div>
                    ))}
                </dl>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("text.magentaRingsMarkSearchMatchesAndTheirDocument")}
                </p>
                <Separator />
              </>
            )}
            <p className="text-sm font-medium">{t("text.nodeTypesAndCounts")}</p>
            <dl className="flex flex-col gap-1 text-sm">
              {types.map(([type, count]) => {
                const label = Object.hasOwn(NODE_TYPE_LABELS, type) ? NODE_TYPE_LABELS[type] : type;
                return (
                  <div className="flex min-w-0 items-center gap-3 py-1.5" key={type}>
                    <dt className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ background: nodeTypeColor(type) }}
                      />
                      <span className="truncate" title={label}>
                        {label}
                      </span>
                    </dt>
                    <dd className="shrink-0 text-right tabular-nums">
                      {count.toLocaleString(locale())}
                    </dd>
                  </div>
                );
              })}
            </dl>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("text.countsReferToTheCurrentGraphDotsShow")}
            </p>
            <div
              className="flex flex-col gap-1 text-xs text-muted-foreground"
              aria-label={t("text.relationshipLineStyles")}
            >
              <span>{t("text.solidBlockReferencesAndDatabaseRelationships")}</span>
              <span>{t("text.dashedContainment")}</span>
              <span>{t("text.goldDottedPossibleTextMentionsInspectTheMatching")}</span>
            </div>
          </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
