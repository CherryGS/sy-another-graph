import { useLocale } from "../../shared/i18n/react";
import { t } from "../../shared/i18n/runtime";
import { presentNodes } from "../presentation/present-nodes";
import { useMemo, useRef, useState } from "react";
import type { CanvasContextTarget, CanvasNode } from "../presentation/types";
import { Focus, Pause, PinOff, Play, RotateCcw, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import { Separator } from "@/shared/ui/separator";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/shared/ui/empty";
import { Spinner } from "@/shared/ui/spinner";
import { cn } from "@/shared/lib/utils";
import { useWorkbenchServices } from "../model/services";
import { GraphLegend } from "./GraphLegend";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import { useWorkbench } from "../model/state";
import { usePanelScrolling } from "../model/use-panel-scrolling";
import { FilterPresetMenu } from "./filters/FilterPresetMenu";
import { GraphSearch } from "./GraphSearch";
import { GraphActions } from "./GraphActions";
import { GraphNotices } from "./GraphNotices";
import { PinRecovery } from "./PinRecovery";
import { GraphContextMenu } from "./GraphContextMenu";
import { ReadDiagnostics } from "./diagnostics/ReadDiagnostics";
import { NodeInspector } from "./inspector/NodeInspector";
import { EdgeInspector } from "./inspector/EdgeInspector";
import { MentionNotice } from "../../modules/mentions/ui/MentionNotice";
import { LayeredLayoutNotice } from "./appearance/LayeredLayoutNotice";

const stageMessageClassName =
  "stage-message absolute top-1/2 left-1/2 flex w-[min(22.5rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 rounded-md bg-background p-3 text-center text-popover-foreground";

export function ExplorePage({ active }: { active: boolean }) {
  useLocale();
  const state = useWorkbench();
  const { Renderer } = useWorkbenchServices();
  const filterHostRef = useRef<HTMLElement>(null);
  const presetAnchorRef = useRef<HTMLSpanElement>(null);
  const [nodeMenu, setNodeMenu] = useState<{
    target: CanvasContextTarget;
    nodes: readonly CanvasNode[];
  } | null>(null);
  const { data, filters, selected, view } = state;
  const panelScrolling = usePanelScrolling();
  const canvasNodes = useMemo(
    () => presentNodes(view, data?.notebooks ?? []),
    [view, data?.notebooks],
  );
  const highlightedIds = useMemo(() => {
    const neighborhood = state.focus
      ? view.nodes.filter((node) => state.focus!.has(node.index)).map((node) => node.id)
      : undefined;
    return state.routeIds ? [...(neighborhood ?? []), ...state.routeIds] : neighborhood;
  }, [state.focus, state.routeIds, view.nodes]);
  const notebookNames = useMemo(
    () => Object.fromEntries(data?.notebooks.map((book) => [book.id, book.name]) ?? []),
    [data],
  );
  const scopeMissing =
    !!data && !!filters.scopeId && !state.sourceLookups?.byId.has(filters.scopeId);
  const hasInspector = !!selected || !!state.inspectedEdge;
  const discoveryLabels = useMemo(() => {
    const candidate = state.discovery.candidate;
    const labels = new Set(state.spotlightIds);
    if (state.routeIds?.length) {
      labels.add(state.routeIds[0]);
      labels.add(state.routeIds[state.routeIds.length - 1]);
    }
    if (candidate !== undefined && state.discovery.index)
      labels.add(state.discovery.index.documents[candidate].id);
    return [...labels];
  }, [state.spotlightIds, state.routeIds, state.discovery.candidate, state.discovery.index]);
  return (
    <div className="explore-page flex size-full min-w-0 flex-col">
      <div
        className="exploration-toolbar flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b bg-background px-2 py-2 text-muted-foreground max-compact:gap-x-2"
        aria-label={t("text.graphActions")}
      >
        <div className="search-tools flex min-w-0 max-w-full grow basis-84 flex-wrap items-center gap-2 max-lg:basis-full">
          <FilterPresetMenu
            state={state}
            editorHost={filterHostRef}
            presetAnchor={presetAnchorRef}
          />
          <GraphSearch state={state} />
        </div>
        <div
          className="neighborhood-tools flex min-w-0 flex-wrap items-center gap-1"
          aria-label={t("text.neighborhoodSettings")}
        >
          {/* Inline-size containment would hide the translated label's intrinsic width. */}
          <FieldGroup className="w-max shrink-0 [container-type:normal]">
            <Field orientation="horizontal" className="w-auto items-center gap-1.5 pr-1">
              <FieldLabel htmlFor="graph-depth" className="text-ui font-normal whitespace-nowrap">
                {t("text.neighborhood")}
              </FieldLabel>
              <Input
                id="graph-depth"
                className="h-7 w-13 shrink-0 px-1.5"
                aria-label={t("text.neighborhoodDepth")}
                type="number"
                min="0"
                max="100"
                value={state.depth}
                onChange={(event) => state.setDepth(Number(event.target.value))}
              />
              <span className="text-xs text-muted-foreground">{t("text.hops")}</span>
            </Field>
          </FieldGroup>
          <ToggleGroup
            size="sm"
            spacing={0.5}
            className="shrink-0"
            aria-label={t("text.traversalDirection")}
            value={[state.direction]}
            onValueChange={([value]) => {
              if (value) state.setDirection(value as GraphDirection);
            }}
          >
            <ToggleGroupItem value="both">{t("text.bothWays")}</ToggleGroupItem>
            <ToggleGroupItem value="out">{t("text.alongArrows")}</ToggleGroupItem>
            <ToggleGroupItem value="in">{t("text.againstArrows")}</ToggleGroupItem>
          </ToggleGroup>
          {state.busy && (
            <span className="flex items-center gap-1 text-xs text-muted-foreground" role="status">
              <Spinner />
              {t("text.updateNeighborhood")}
            </span>
          )}
        </div>
        <div className="display-tools flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 max-narrow:gap-x-1">
          <div className="flex shrink-0 items-center gap-2 max-narrow:gap-1">
            <ToggleGroup
              size="sm"
              spacing={0.5}
              aria-label={t("layout.mode")}
              value={[state.graphSettings.layoutMode]}
              onValueChange={([layoutMode]) => {
                if (layoutMode === "force" || layoutMode === "layered")
                  state.setGraphSettings({ layoutMode });
              }}
            >
              <ToggleGroupItem value="force">{t("layout.force")}</ToggleGroupItem>
              <ToggleGroupItem value="layered">{t("layout.layered")}</ToggleGroupItem>
            </ToggleGroup>
            <Separator orientation="vertical" className="my-1.5" />
            <ToggleGroup
              size="sm"
              spacing={0.5}
              aria-label={t("text.graphDimension")}
              value={[String(state.graphSettings.dimensions)]}
              onValueChange={([value]) => {
                if (value === "2" || value === "3")
                  state.setGraphSettings({ dimensions: Number(value) as 2 | 3 });
              }}
            >
              <ToggleGroupItem value="2" aria-label={t("text.2dMode")}>
                2D
              </ToggleGroupItem>
              <ToggleGroupItem value="3" aria-label={t("text.3dMode")}>
                3D
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex items-center gap-1">
            <GraphLegend
              nodes={canvasNodes}
              searchOrigins={state.searchOrigins}
              colorBy={state.colorBy}
              typeColors={state.graphSettings.typeColors}
              notebookNames={notebookNames}
            />
            <GraphActions state={state} />
          </div>
        </div>
      </div>
      <GraphNotices state={state} />
      <MentionNotice mode={filters.mentions} status={state.mentionState} />
      <LayeredLayoutNotice state={state} />
      {state.showFocusNotice && (
        <Alert className="rounded-none py-2">
          <AlertDescription>{state.focusLabel}</AlertDescription>
        </Alert>
      )}
      {(state.routeIds || state.retryRoute) && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 border-b bg-background py-1 text-xs"
        >
          {state.routeIds && t("text.shortestPathStepsValue", { p0: state.routeIds.length - 1 })}
          {state.retryRoute && (
            <>
              {t("path.failed")}
              <Button variant="outline" size="sm" onClick={state.retryRoute}>
                {t("path.retry")}
              </Button>
            </>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={state.clearRoute}
            aria-label={t("path.clear")}
          >
            <X />
          </Button>
        </div>
      )}
      <div
        className={cn(
          "explore-layout relative min-h-0 min-w-0 flex-1",
          hasInspector &&
            "has-inspector [--inspector-width:--spacing(76)] max-narrow:[--inspector-height:50%] max-compact:[--inspector-width:min(18.75rem,48%)] max-narrow:[--inspector-width:0px]",
        )}
      >
        <section
          ref={filterHostRef}
          className="graph-stage relative isolate size-full min-h-0 min-w-0 overflow-hidden"
          aria-label={t("text.graphCanvas")}
        >
          {/* The preset dropdown anchors to the canvas's left edge, independently of toolbar wrapping. */}
          <span
            ref={presetAnchorRef}
            data-filter-presets-anchor
            aria-hidden
            className="absolute top-0 left-0 size-0"
          />
          <ReadDiagnostics state={state} />
          {data && (
            <div className={cn("size-full", state.hidePendingCanvas && "invisible")}>
              <Renderer
                analysisGraph={state.currentGraph ?? view}
                completeSourceIds={
                  data.warnings.length === 0 && data.skippedReferences === 0
                    ? state.sourceLookups?.byId
                    : undefined
                }
                grouping={state.layoutGrouping.presentation}
                layers={state.layeredLayout.layers}
                relayoutRequest={state.relayoutRequest}
                nodes={canvasNodes}
                edges={view.edges}
                notebookNames={notebookNames}
                selectedId={state.selectedId}
                chosenIds={state.chosenIds}
                manualPins={state.manualPins}
                onPinPositions={state.changeManualPins}
                highlightedIds={state.discovery.spotlight?.ids ?? highlightedIds}
                routeIds={state.routeIds}
                routeDirection={state.direction}
                inspectedEdge={state.inspectedEdge}
                onCloseEdge={state.closeEdge}
                spotlightIds={discoveryLabels}
                evidenceEdges={state.discovery.spotlight?.edges}
                searchOrigins={state.searchOrigins}
                active={active && !state.canvasPending}
                colorBy={state.colorBy}
                settings={state.graphSettings}
                onSelect={state.setSelectedId}
                onClearChosen={state.clearChosen}
                onInspectEdge={state.inspectEdge}
                onOpen={state.openDocument}
                onContextMenu={(target) =>
                  setNodeMenu(target ? { target, nodes: canvasNodes } : null)
                }
                showLabels={state.showLabels}
                showLinks={state.showLinks}
                pointSize={state.pointSize}
                paused={state.paused || panelScrolling}
                fitRequest={state.fitRequest}
              />
            </div>
          )}
          {state.loading && (
            <div className={stageMessageClassName} role="status">
              <Spinner className="size-6" />
              <p>{state.loading}</p>
            </div>
          )}
          {state.error && !state.loading && (
            <Alert
              variant="destructive"
              className="stage-error-banner absolute top-3 left-3 w-[calc(100%-1.5rem)]"
            >
              <AlertDescription>
                <p>{state.error}</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={state.retryGraph ?? (() => void state.load())}
                >
                  {state.retryGraph ? t("text.retryGraph") : t("text.refreshData")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {!state.loading && !state.error && data && !view.nodes.length && (
            <Empty className={stageMessageClassName}>
              <EmptyHeader>
                <EmptyTitle>
                  {scopeMissing
                    ? t("text.theScopeBlockIsNotInTheAcquired")
                    : t("text.noNodesInTheCurrentScope")}
                </EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={state.resetFilters}>
                  {t("text.clearFilters")}
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </section>
        {state.inspectedEdge ? (
          <EdgeInspector
            key={`${state.inspectedEdge.kind}:${state.inspectedEdge.source}:${state.inspectedEdge.target}`}
            state={state}
          />
        ) : (
          selected && <NodeInspector key={selected.id} state={state} />
        )}
      </div>
      <footer className="graph-summary flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-1 text-xs text-muted-foreground">
        <span>
          {t("graph.counts", { nodes: view.nodes.length, edges: view.edges.length })}
          {filters.mentions !== "off" &&
            t("text.textMentionsValue2", { p0: state.mentionState.result.edges.length })}
        </span>
        <PinRecovery pinStatus={state.pinStatus} reloadPins={state.reloadPins} />
        <div className="flex shrink-0 items-center gap-0.5">
          <span className={cn(state.chosenIds.length > 0 && "text-action")}>
            {t("selection.count", { count: state.chosenIds.length })}
          </span>
          {!!state.manualPinIds.size && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("pins.release", { count: state.manualPinIds.size })}
              disabled={state.pinStatus === "loading"}
              title={t("pins.release", { count: state.manualPinIds.size })}
              onClick={() => state.changeManualPins(new Map(), null)}
            >
              <PinOff />
            </Button>
          )}
          {!!state.chosenIds.length && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("text.clearSelection")}
              title={t("text.clearSelectionShiftDoubleClickTheBackground")}
              onClick={state.clearChosen}
            >
              <X />
            </Button>
          )}
        </div>
        <span className="gesture-help ml-auto hidden xl:inline">
          {state.graphSettings.dimensions === 3
            ? t("text.dragTheBackgroundToRotateSpaceDragTo") + " "
            : ""}
          {t("text.shiftClickToSelectMultipleNodesShiftDrag")}
        </span>
        <div
          className="canvas-controls ml-auto flex shrink-0 items-center gap-0.5 xl:ml-0"
          role="group"
          aria-label={t("text.canvasLayoutControls")}
        >
          <Button
            variant="toolbar"
            size="icon-xs"
            aria-label={t("text.fitToCanvas")}
            title={t("text.fitToCanvas")}
            onClick={state.fit}
          >
            <Focus />
          </Button>
          {state.graphSettings.layoutMode === "layered" ? (
            <Button
              variant="toolbar"
              size="icon-xs"
              disabled={!state.layeredLayout.layers}
              aria-label={t("layout.rearrange")}
              title={t("layout.rearrange")}
              onClick={state.relayout}
            >
              <RotateCcw />
            </Button>
          ) : (
            <Button
              variant="toolbar"
              size="icon-xs"
              aria-label={state.paused ? t("text.resumeLayout") : t("text.pauseLayout")}
              title={state.paused ? t("text.resumeLayout") : t("text.pauseLayout")}
              onClick={() => state.setPaused(!state.paused)}
            >
              {state.paused ? <Play /> : <Pause />}
            </Button>
          )}
        </div>
      </footer>
      <GraphContextMenu
        target={active && nodeMenu?.nodes === canvasNodes ? nodeMenu.target : null}
        pinned={!!nodeMenu && state.manualPinIds.has(nodeMenu.target.id)}
        sessionOnly={state.pinStatus === "session"}
        onUnpin={
          state.graphSettings.layoutMode === "force" &&
          state.pinStatus !== "loadFailed" &&
          state.pinStatus !== "loading"
            ? (id) => state.changeManualPins(new Map(), id)
            : undefined
        }
        onClose={() => setNodeMenu(null)}
      />
    </div>
  );
}
