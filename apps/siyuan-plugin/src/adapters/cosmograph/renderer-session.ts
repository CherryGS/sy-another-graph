import { message as msg, MessageError } from "../../core/diagnostics/message";
import { t } from "../../shared/i18n/runtime";
import type { Cosmograph, CosmographConfig } from "@cosmograph/cosmograph";
import type { GraphTableStore, UploadedGraph } from "./graph-tables";
import type { PreparedGraph } from "./prepare-graph";
import type { CanvasStats } from "../../workbench/presentation/types";
import type { ManualPins } from "../../modules/layout/manual-pins";
import { ForcePositions, progressivePositions } from "./force-positions";
import type { GraphEdge } from "../../core/graph/types";
import type { CameraState, Dimensions } from "./geometry";
import { sampleLayoutBuffer, type LayoutMetrics } from "./layout-sampler";
import {
  captureNodePositions,
  captureViewport,
  restoreNodePositions,
  restoreViewport,
  positionApi,
  type NodePositions,
  type ViewportSnapshot,
  type ViewportApi,
} from "./position-adapter";
import { LAYER_SPACE, type LayerCoordinates } from "../../modules/layout/layers";

type AppliedLayout = LayerCoordinates & { request?: number };
type Renderer = Pick<
  Cosmograph,
  | "setConfig"
  | "reset"
  | "destroy"
  | "stats"
  | "pause"
  | "unpause"
  | "start"
  | "selectPoints"
  | "selectLinks"
  | "setFocusedPoint"
  | "setPinnedPoints"
  | "fitViewByCoordinates"
  | "getPointPositions"
  | "getSimulationSpaceInfo"
  | "isSimulationRunning"
  | "getZoomLevel"
  | "setZoomLevel"
> &
  ViewportApi;
type Tables = Pick<GraphTableStore, "stage" | "commit" | "discard" | "clear" | "active">;
export interface FrameScheduler {
  delay(callback: () => void, milliseconds: number): number;
  cancelDelay(id: number): void;
  frame(callback: () => void): number;
  cancelFrame(id: number): void;
}
interface RendererDiagnostics {
  sessionId: string;
  configurations: number;
  dataRevisions: number;
  lastDataUpdateMs: number | null;
  dimensions: Dimensions;
  camera: CameraState | null;
  highlightedCount: number;
  outlinedCount: number;
  requestedHighlightCount: number;
  inspectedId: string | null;
  chosenIds: readonly string[];
  pinnedCount: number;
  dragCount: number;
  active: boolean;
  positionRestorations: number;
  restoredPointCount: number;
  layoutSnapshot: LayoutMetrics | null;
  layoutSample: number;
  layoutSampledAt: number | null;
  layoutSimulationRunning: boolean | null;
  layoutSpaceInfo: NonNullable<ReturnType<Cosmograph["getSimulationSpaceInfo"]>> | null;
  layoutDataRevision: number | null;
  zoomBefore: number | null;
  zoomAfter: number | null;
}
const browserScheduler: FrameScheduler = {
  delay: (callback, milliseconds) => window.setTimeout(callback, milliseconds),
  cancelDelay: (id) => window.clearTimeout(id),
  frame: (callback) => window.requestAnimationFrame(callback),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
};

function sameIds(left: readonly string[], right: readonly string[]) {
  const members = new Set(left);
  return members.size === new Set(right).size && right.every((id) => members.has(id));
}

// Display options include freshly allocated numeric ranges. Functions and
// non-array objects must keep their identity to reuse an installed configuration.
function sameConfig(a: CosmographConfig, b: CosmographConfig) {
  const keys = Object.keys(a) as (keyof CosmographConfig)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => {
      if (!Object.hasOwn(b, key)) return false;
      const left = a[key],
        right = b[key];
      return (
        left === right ||
        (Array.isArray(left) &&
          Array.isArray(right) &&
          left.length === right.length &&
          left.every((v, i) => v === right[i]))
      );
    })
  );
}

/** One queue owns source tables, GPU rebuilds, interactions, and final destruction. */
export class RendererSession {
  private readonly graph: Renderer;
  private readonly tables: Tables;
  private readonly drain: () => Promise<void>;
  private readonly closeDatabase: () => Promise<void>;
  private readonly reportError: (error: unknown) => void;
  private readonly scheduler: FrameScheduler;
  private queue: Promise<void> = Promise.resolve();
  private disposal: Promise<void> | undefined;
  private revision = 0;
  private closed = false;
  private ready = false;
  private staging: AbortController | undefined;
  private currentData: PreparedGraph | null = null;
  private currentConfig: CosmographConfig | null = null;
  // Only a verified configuration can be reactivated after suspension.
  private installed: { revision: number; options: CosmographConfig } | undefined;
  private currentLayout: AppliedLayout | undefined;
  private desiredOutlines: readonly number[] = [];
  private outlineRevision = 0;
  private selectedId: string | null = null;
  private chosenIds: readonly string[] = [];
  private spotlightIds: readonly string[] = [];
  private highlightedIds: readonly string[] = [];
  private evidenceEdges: readonly GraphEdge[] | undefined;
  private edgeIndices: { data: PreparedGraph; indices: Map<GraphEdge, number> } | undefined;
  private selectionDirty = true;
  private pinsDirty = true;
  private active = true;
  private visibilityRevision = 0;
  private paused = false;
  private needsSimulationRestart = false;
  // Keep the first fit pending through empty or hidden initial views. Later data
  // replacements retain the camera unless the user explicitly calls fit().
  private needsFit = true;
  private fitRevision = 0;
  private fitDelay: number | undefined;
  private fitFrame: number | undefined;
  private refreshFrame: number | undefined;
  // Follow the actual GPU tables even when React supersedes a queued configuration.
  private gpuView = "";
  private readonly cameras = new Map<string, ViewportSnapshot>();
  private readonly fittedLayers = new Set<string>();
  private readonly forcePositions = new ForcePositions();
  private lastSource?: WeakRef<{ has(id: string): boolean }>;
  private manualPins: ManualPins = new Map();
  private onPinPositions?: (pins: ManualPins) => void;
  private restorePins = false;
  get extent() {
    return this.graph.getSimulationSpaceInfo()?.effectiveSize ?? LAYER_SPACE;
  }
  // Keep latent Z through a later 2D projection, including subsequent data rebuilds.
  private coordinateStride: Dimensions = 2;
  private readonly diagnosticListeners = new Set<() => void>();
  private diagnosticState: RendererDiagnostics = {
    sessionId: `renderer-${crypto.randomUUID()}`,
    configurations: 0,
    dataRevisions: 0,
    lastDataUpdateMs: null,
    dimensions: 2,
    camera: null,
    highlightedCount: 0,
    outlinedCount: 0,
    requestedHighlightCount: 0,
    inspectedId: null,
    chosenIds: [],
    pinnedCount: 0,
    dragCount: 0,
    active: true,
    positionRestorations: 0,
    restoredPointCount: 0,
    layoutSnapshot: null,
    layoutSample: 0,
    layoutSampledAt: null,
    layoutSimulationRunning: null,
    layoutSpaceInfo: null,
    layoutDataRevision: null,
    zoomBefore: null,
    zoomAfter: null,
  };

  constructor(
    graph: Renderer,
    tables: Tables,
    drain: () => Promise<void>,
    closeDatabase: () => Promise<void>,
    reportError: (error: unknown) => void,
    scheduler = browserScheduler,
  ) {
    this.graph = graph;
    this.tables = tables;
    this.drain = drain;
    this.closeDatabase = closeDatabase;
    this.reportError = reportError;
    this.scheduler = scheduler;
  }

  retainSourcePositions(source: { has(id: string): boolean }) {
    if (this.lastSource?.deref() === source || !this.ready || this.closed) return;
    this.lastSource = new WeakRef(source);
    this.forcePositions.retain(source);
  }

  get displayed() {
    return this.currentData;
  }
  get positionDimensions(): Dimensions {
    return this.coordinateStride;
  }
  getDiagnostics = () => this.diagnosticState;
  subscribe = (listener: () => void) => {
    this.diagnosticListeners.add(listener);
    return () => {
      this.diagnosticListeners.delete(listener);
    };
  };
  get counts() {
    return {
      nodes: this.graph.stats.pointsCount,
      links: this.graph.stats.linksCount,
    };
  }
  get isInteractive() {
    return this.active && this.hasData;
  }
  private get hasData() {
    return !this.closed && this.ready && (this.currentData?.pointsCount ?? 0) > 0;
  }
  private get simulationPaused() {
    return this.paused || !this.active || this.currentConfig?.enableSimulation === false;
  }

  initialize(config: CosmographConfig) {
    return this.enqueue(async () => {
      if (!this.closed) {
        await this.graph.setConfig({ ...config, fitViewOnInit: false });
        this.publishDiagnostics({
          configurations: this.diagnosticState.configurations + 1,
        });
      }
    });
  }

  /** Invalidate callbacks immediately, before a replacement's preparation has completed. */
  suspend() {
    this.revision++;
    this.ready = false;
    this.staging?.abort();
    this.cancelFit();
    this.cancelRefresh();
    this.outlineRevision++;
  }

  update(
    data: PreparedGraph,
    config: CosmographConfig,
    layout?: AppliedLayout,
  ): Promise<CanvasStats | null> {
    this.suspend();
    const revision = this.revision;
    return this.enqueue(async () => {
      if (!this.isCurrent(revision)) return null;
      const started = performance.now();
      const dataChanged =
        this.currentData?.pointKey !== data.pointKey || this.currentData.linkKey !== data.linkKey;
      const callbacks = { revision, options: config };
      let uploaded: UploadedGraph | undefined;
      let configurationStarted = false;
      let appliedConfig: CosmographConfig | null = null;
      let outlinedIndices: number[] = [];
      let positionsBefore: NodePositions | null = null;
      let restoredPointCount: number | null = null;
      let viewportBefore: ViewportSnapshot | null = null;
      try {
        // Label/crossfilter reads have their own queues inside Cosmograph.
        await this.drain();
        if (!this.isCurrent(revision)) return null;
        // The active tables identify the actual GPU topology, including a completed
        // configuration that was superseded before it could be published to React.
        const activeTables = this.tables.active;
        const previousData = activeTables?.prepared;
        const replacesTables =
          previousData?.pointKey !== data.pointKey || previousData.linkKey !== data.linkKey;
        if (
          !dataChanged &&
          activeTables &&
          previousData === this.currentData &&
          previousData !== data &&
          this.installed &&
          sameConfig(this.installed.options, config) &&
          layout === this.currentLayout &&
          this.graph.stats.pointsCount === data.pointsCount &&
          this.graph.stats.linksCount === data.linksCount
        ) {
          // The GPU rows and callbacks still match. Replace all UI lookups at
          // once, including the edge objects used by the evidence mask.
          activeTables.prepared = data;
          this.currentData = data;
          this.edgeIndices = undefined;
          this.installed.revision = revision;
          this.ready = true;
          // Suspension can cancel an outline update after controls have run.
          this.selectionDirty ||=
            !!this.evidenceEdges?.length ||
            this.desiredOutlines !== this.currentConfig?.outlinedPointIndices;
          this.desiredOutlines = this.currentConfig?.outlinedPointIndices ?? [];
          this.applyControls();
          this.scheduleFit(0);
          data.ipc = null;
          return {
            pointsCount: data.pointsCount,
            linksCount: data.linksCount,
            preparationMs: data.preparationMs,
            renderingMs: performance.now() - started,
          };
        }
        this.installed = undefined;
        const layered = config.enableSimulation === false;
        const view = (layered ? "layer" : "force") + (config.spaceDimensions ?? 2);
        const changingView = view !== this.gpuView;
        const transfer = changingView || replacesTables;
        if (
          transfer &&
          this.gpuView &&
          previousData &&
          previousData.pointsCount > 0 &&
          this.graph.stats.pointsCount === previousData.pointsCount
        ) {
          this.graph.pause();
          positionsBefore = captureNodePositions(
            this.graph,
            previousData.idToIndex,
            this.coordinateStride,
          );
          viewportBefore = captureViewport(this.graph);
          if (viewportBefore) this.cameras.set(this.gpuView, viewportBefore);
          if (this.gpuView.startsWith("force")) {
            this.forcePositions.capture(
              previousData.indexToId,
              positionsBefore,
              this.graph.is3D ? "3d" : "2d",
            );
          }
        }
        const viewportToRestore = transfer ? this.cameras.get(view) : null;
        if (data.pointsCount === 0) {
          await this.graph.reset(false);
          await this.drain();
          await this.tables.clear();
          this.publishDiagnostics({
            highlightedCount: 0,
            outlinedCount: 0,
            requestedHighlightCount: 0,
            inspectedId: null,
            chosenIds: [],
            pinnedCount: 0,
          });
        } else {
          this.staging = new AbortController();
          try {
            uploaded = await this.tables.stage(data, this.staging.signal);
          } finally {
            this.staging = undefined;
          }
          if (!this.isCurrent(revision)) {
            await this.tables.discard(uploaded);
            return null;
          }
          let rebuildError: Error | undefined;
          let dragMoved = false;
          configurationStarted = true;
          outlinedIndices = this.chosenIndices(data);
          appliedConfig = {
            ...data.config,
            ...config,
            points: uploaded.points,
            links: uploaded.links,
            fitViewOnInit: false,
            // Native preservation copies coordinates before rebuilding Cosmos but
            // cannot preserve its 2D camera and may rescale copied coordinates.
            preservePointPositionsOnDataUpdate: false,
            outlinedPointIndices: outlinedIndices,
            onGraphRebuildError: (error) => {
              rebuildError = error;
            },
            onClick: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onClick?.(...args);
            },
            onLabelClick: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onLabelClick?.(...args);
            },
            onLinkClick: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onLinkClick?.(...args);
            },
            onLinkMouseOver: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onLinkMouseOver?.(...args);
            },
            onLinkMouseOut: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onLinkMouseOut?.(...args);
            },
            onPointMouseOver: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onPointMouseOver?.(...args);
            },
            onPointMouseOut: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onPointMouseOut?.(...args);
            },
            onSimulationTick: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onSimulationTick?.(...args);
            },
            onZoom: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onZoom?.(...args);
            },
            onResize: (...args) => {
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onResize?.(...args);
            },
            onDragStart: (...args) => {
              dragMoved = false;
              if (this.isCurrent(callbacks.revision) && this.isInteractive)
                config.onDragStart?.(...args);
            },
            onDrag: (...args) => {
              if (!this.isCurrent(callbacks.revision) || !this.isInteractive) return;
              dragMoved ||= Math.abs(args[0].dx) + Math.abs(args[0].dy) > 0;
              config.onDrag?.(...args);
            },
            onDragEnd: (...args) => {
              if (!this.isCurrent(callbacks.revision)) return;
              try {
                if (this.isInteractive) {
                  if (dragMoved) this.saveMovedPins();
                  if (dragMoved)
                    this.publishDiagnostics({
                      dragCount: this.diagnosticState.dragCount + 1,
                    });
                  config.onDragEnd?.(...args);
                }
              } finally {
                dragMoved = false;
                // Cosmos reheats even paused layouts at drag start and does not restore pause.
                // Its remaining drag-end handlers only redraw, so this is the final simulation state.
                if (this.simulationPaused) this.runControl(() => this.graph.pause());
              }
            },
            onPointsFiltered: (...args) => {
              if (!this.isCurrent(callbacks.revision) || !this.hasData) return;
              this.publishDiagnostics({
                highlightedCount: args[1]?.length ?? 0,
              });
              config.onPointsFiltered?.(...args);
            },
          };
          await this.graph.setConfig(appliedConfig);
          if (appliedConfig.spaceDimensions === 3) this.coordinateStride = 3;
          if (this.paused || !this.active || appliedConfig.enableSimulation === false)
            this.graph.pause();
          await this.drain();
          // The completed config references these tables, even when superseded meanwhile.
          await this.tables.commit(uploaded);
          if (rebuildError) {
            this.gpuView = "";
            throw rebuildError;
          }
          if (!this.closed && layered && transfer) {
            // Remember native coordinates before deterministic planes replace them.
            // This also captures a first native Z when a 2D force view enters 3D layers.
            const initial = captureNodePositions(this.graph, data.idToIndex, this.coordinateStride);
            this.forcePositions.capture(data.indexToId, initial, "initial");
          }
          this.gpuView = view;
          if (
            !this.closed &&
            transfer &&
            (positionsBefore ||
              viewportToRestore ||
              this.forcePositions.size ||
              this.manualPins.size)
          ) {
            // Finish continuity for this actual table revision even when another
            // update is queued. The next job must read matching IDs and coordinates.
            this.graph.pause();
            this.graph.setPinnedPoints(this.fixedIndices(data, layered));
            if (!layered) {
              const { positions, restored } = progressivePositions(
                data,
                this.forcePositions,
                this.manualPins,
                this.extent,
              );
              restoreNodePositions(this.graph, data.indexToId, positions, this.coordinateStride);
              restoredPointCount = restored;
              this.restorePins = false;
              if (replacesTables && restored) this.needsSimulationRestart = true;
            } else if (!layout && positionsBefore) {
              restoredPointCount = restoreNodePositions(
                this.graph,
                data.indexToId,
                positionsBefore,
                this.coordinateStride,
              );
            }
            if (viewportToRestore) restoreViewport(this.graph, viewportToRestore);
            // Programmatic zoom may enable simulation; keep it paused until the
            // current update applies the user/visibility controls.
            this.graph.pause();
          }
          this.publishDiagnostics({
            configurations: this.diagnosticState.configurations + 1,
          });
        }
        if (!this.isCurrent(revision)) return null;
        if (layout && data.pointsCount > 0 && (layout !== this.currentLayout || dataChanged)) {
          if (
            config.enableSimulation !== false ||
            layout.dimensions !== (this.graph.is3D ? 3 : 2) ||
            layout.positions.length !== data.pointsCount * layout.dimensions ||
            !layout.positions.every(Number.isFinite)
          )
            throw new Error("Layer coordinates do not match the displayed graph");
          this.graph.pause();
          const api = positionApi(this.graph);
          // A prior 3D session retains XYZ buffers even when currently displayed in 2D.
          const scale =
            (this.graph.getSimulationSpaceInfo()?.effectiveSize ?? LAYER_SPACE) / LAYER_SPACE;
          const positions = Float32Array.from(
            { length: data.pointsCount * this.coordinateStride },
            (_, offset) => {
              const axis = offset % this.coordinateStride;
              return axis < layout.dimensions
                ? layout.positions[
                    Math.floor(offset / this.coordinateStride) * layout.dimensions + axis
                  ] * scale
                : 0;
            },
          );
          api.setPointPositions(positions, {
            dimensions: this.coordinateStride,
            dontRescale: true,
          });
          api.render(undefined, 0);
          if (
            !this.fittedLayers.has(view) ||
            (this.currentLayout && layout.request !== this.currentLayout.request)
          )
            this.needsFit = true;
        }
        // Keep the last applied identity while awaiting new seeds/data. Appearance
        // changes must not erase drags or reapply a previously completed layout.
        this.currentLayout =
          config.enableSimulation === false ? (layout ?? this.currentLayout) : undefined;
        const stats = this.graph.stats;
        if (stats.pointsCount !== data.pointsCount || stats.linksCount !== data.linksCount) {
          throw new MessageError(
            msg("text.theGraphIsIncompleteExpectedValueNodesAnd", {
              p0: data.pointsCount,
              p1: data.linksCount,
              p2: stats.pointsCount,
              p3: stats.linksCount,
            }),
          );
        }
        if (this.currentData !== data) this.edgeIndices = undefined;
        this.currentData = data;
        const forceKeys = [
          "enableSimulation",
          "simulationRepulsion",
          "simulationGravity",
          "simulationLinkDistance",
          "simulationLinkSpring",
          "simulationFriction",
          "simulationCollision",
          "simulationCollisionPadding",
          "simulationDecay",
          "simulationCluster",
          "pointClusterBy",
          "pointClusterByFn",
        ] as const;
        if (
          !dataChanged &&
          this.currentConfig &&
          appliedConfig &&
          forceKeys.some((key) => this.currentConfig![key] !== appliedConfig![key])
        )
          this.needsSimulationRestart = true;
        this.currentConfig = appliedConfig;
        this.desiredOutlines = outlinedIndices;
        this.publishDiagnostics({
          outlinedCount: outlinedIndices.length,
          dimensions: this.graph.is3D ? 3 : 2,
          camera: this.graph.is3D ? (this.graph.getCameraState?.() ?? null) : null,
          positionRestorations:
            this.diagnosticState.positionRestorations + (restoredPointCount === null ? 0 : 1),
          restoredPointCount: restoredPointCount ?? 0,
          zoomBefore:
            viewportBefore?.dimensions === 2
              ? viewportBefore.zoom
              : viewportToRestore?.dimensions === 2
                ? viewportToRestore.zoom
                : null,
          zoomAfter: this.graph.is3D ? null : (this.graph.getZoomLevel() ?? null),
        });
        this.ready = true;
        if (dataChanged)
          this.publishDiagnostics({
            dataRevisions: this.diagnosticState.dataRevisions + 1,
          });
        this.selectionDirty = true;
        this.pinsDirty = true;
        this.applyControls();
        this.scheduleFit(dataChanged ? 180 : 0);
        const renderingMs = performance.now() - started;
        if (dataChanged) this.publishDiagnostics({ lastDataUpdateMs: renderingMs });
        // Failed configurations can also commit tables. Only a verified render retires the bytes.
        if (this.isCurrent(revision)) {
          this.installed = appliedConfig ? callbacks : undefined;
          data.ipc = null;
        }
        return {
          pointsCount: stats.pointsCount,
          linksCount: stats.linksCount,
          preparationMs: data.preparationMs,
          renderingMs,
        };
      } catch (error) {
        // Keep a failed config's source alive until the next config or destruction has drained it.
        if (uploaded && uploaded !== this.tables.active) {
          if (configurationStarted) await this.tables.commit(uploaded);
          else await this.tables.discard(uploaded);
        }
        if (!this.isCurrent(revision)) return null;
        this.ready = false;
        this.installed = undefined;
        throw error;
      }
    });
  }

  controls(
    selectedId: string | null,
    paused: boolean,
    highlightedIds: readonly string[] = [],
    chosenIds: readonly string[] = [],
    spotlightIds: readonly string[] = [],
    evidenceEdges?: readonly GraphEdge[],
  ) {
    if (this.closed) return;
    const chosenChanged = !sameIds(this.chosenIds, chosenIds);
    const selectionChanged =
      this.selectedId !== selectedId ||
      !sameIds(this.highlightedIds, highlightedIds) ||
      !sameIds(this.spotlightIds, spotlightIds) ||
      this.evidenceEdges !== evidenceEdges ||
      chosenChanged;
    const changed = selectionChanged || this.paused !== paused;
    this.selectionDirty ||= selectionChanged;
    this.pinsDirty ||= chosenChanged;
    this.selectedId = selectedId;
    this.highlightedIds = [...highlightedIds];
    this.chosenIds = [...new Set(chosenIds)];
    this.spotlightIds = [...spotlightIds];
    this.evidenceEdges = evidenceEdges;
    this.paused = paused;
    if (changed && this.hasData) this.runControl(() => this.applyControls());
  }

  /** The custom Shift drag shares diagnostics and pause restoration with native dragging. */
  groupDragFinished(moved: boolean) {
    if (!this.hasData) return;
    if (moved && this.active) this.saveMovedPins();
    if (moved && this.active)
      this.publishDiagnostics({
        dragCount: this.diagnosticState.dragCount + 1,
      });
    if (this.simulationPaused) this.runControl(() => this.graph.pause());
  }

  /** Visibility never invalidates data, rebuilds the graph, or resets the camera. */
  setActive(active: boolean) {
    if (this.closed || this.active === active) return;
    this.active = active;
    this.publishDiagnostics({ active });
    this.visibilityRevision++;
    this.cancelFit();
    this.cancelRefresh();
    // During preparation, runControl skips unready data but the old simulation can still run.
    if (!active && !this.ready && this.currentData?.pointsCount) {
      try {
        this.graph.pause();
      } catch (error) {
        this.reportError(error);
      }
      return;
    }
    this.runControl(() => this.applyControls());
    if (active && this.hasData) {
      const revision = this.revision;
      const visibilityRevision = this.visibilityRevision;
      this.refreshFrame = this.scheduler.frame(() => {
        if (
          !this.isCurrent(revision) ||
          visibilityRevision !== this.visibilityRevision ||
          !this.isInteractive
        )
          return;
        this.refreshFrame = undefined;
        // Reapply the public camera state to redraw a settled/paused layout.
        this.runControl(() => {
          if (this.graph.is3D) {
            const viewport = captureViewport(this.graph);
            if (viewport) restoreViewport(this.graph, viewport);
          } else {
            const zoom = this.graph.getZoomLevel();
            if (zoom !== undefined && Number.isFinite(zoom) && zoom > 0)
              this.graph.setZoomLevel(zoom, 0);
          }
          if (this.simulationPaused) this.graph.pause();
        });
        this.scheduleFit(0);
      });
    }
  }

  fit() {
    if (this.closed) return;
    this.needsFit = true;
    this.scheduleFit(0);
  }

  dispose() {
    if (this.disposal) return this.disposal;
    this.closed = true;
    this.suspend();
    this.disposal = this.enqueue(async () => {
      const failures: unknown[] = [];
      try {
        await this.drain();
      } catch (error) {
        failures.push(error);
      }
      try {
        await this.graph.destroy();
      } catch (error) {
        failures.push(error);
      }
      try {
        await this.drain();
        await this.tables.clear();
      } catch (error) {
        failures.push(error);
      }
      try {
        await this.closeDatabase();
      } catch (error) {
        failures.push(error);
      }
      this.currentData = null;
      this.edgeIndices = undefined;
      this.evidenceEdges = undefined;
      this.currentConfig = null;
      this.installed = undefined;
      this.currentLayout = undefined;
      this.cameras.clear();
      this.forcePositions.clear();
      this.lastSource = undefined;
      this.diagnosticListeners.clear();
      if (failures.length)
        throw new AggregateError(failures, t("text.failedToReleaseGraphResources"));
    });
    return this.disposal;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private isCurrent(revision: number) {
    return !this.closed && revision === this.revision;
  }

  private applyControls() {
    if (!this.hasData || !this.currentData) return;
    if (this.active && this.selectionDirty) {
      const index =
        this.selectedId === null ? undefined : this.currentData.idToIndex.get(this.selectedId);
      const selected = new Set<number>();
      const highlights = [...this.chosenIds, ...this.spotlightIds, ...this.highlightedIds];
      // Inspection keeps a point bright within an existing mask, but never starts one.
      if (index !== undefined && highlights.length) selected.add(index);
      for (const id of highlights) {
        const highlighted = this.currentData.idToIndex.get(id);
        if (highlighted !== undefined) selected.add(highlighted);
      }
      // Cosmograph selection is only a visual mask. It never defines our chosen/fixed set.
      if (this.evidenceEdges?.length) {
        if (this.edgeIndices?.data !== this.currentData)
          this.edgeIndices = {
            data: this.currentData,
            indices: new Map(this.currentData.indexToEdge.map((edge, index) => [edge, index])),
          };
        const links = this.evidenceEdges.flatMap((edge) => {
          const index = this.edgeIndices!.indices.get(edge);
          return index === undefined ? [] : [index];
        });
        // Set real edge evidence first, then add the point mask without adding
        // unrelated incident links. This never changes our chosen/pinned set.
        this.graph.selectLinks(links, false, false);
        this.graph.selectPoints([...selected], true, false);
      } else this.graph.selectPoints(selected.size ? [...selected] : null, false, true);
      this.graph.setFocusedPoint(this.inspectionFocusIndex());
      this.scheduleOutlines(this.chosenIndices(this.currentData));
      this.publishDiagnostics({
        requestedHighlightCount: selected.size,
        inspectedId: index === undefined ? null : this.currentData.indexToId[index],
      });
      this.selectionDirty = false;
    }
    if (this.active && this.pinsDirty) {
      const layered = this.currentConfig?.enableSimulation === false;
      const indices = this.fixedIndices(this.currentData, layered);
      if (!layered && this.restorePins) {
        const positions = new Map<string, readonly number[]>();
        const extent = this.extent;
        for (const [id, pin] of this.manualPins)
          if (this.currentData.idToIndex.has(id))
            positions.set(
              id,
              pin.map((value) => value * extent),
            );
        if (positions.size)
          restoreNodePositions(
            this.graph,
            this.currentData.indexToId,
            positions,
            this.coordinateStride,
          );
        this.restorePins = false;
      }
      this.graph.setPinnedPoints(indices);
      this.publishDiagnostics({
        chosenIds: this.chosenIndices(this.currentData).map(
          (index) => this.currentData!.indexToId[index],
        ),
        pinnedCount: indices.length,
      });
      this.pinsDirty = false;
    }
    if (this.simulationPaused) this.graph.pause();
    else if (this.needsSimulationRestart) {
      this.needsSimulationRestart = false;
      this.graph.start(0.3);
    } else this.graph.unpause();
  }

  private runControl(operation: () => void) {
    if (!this.hasData) return;
    try {
      operation();
    } catch (error) {
      this.ready = false;
      this.installed = undefined;
      this.reportError(error);
    }
  }

  private fixedIndices(data: PreparedGraph, layered: boolean) {
    const chosen = this.chosenIndices(data);
    if (layered || !this.manualPins.size) return chosen;
    const indices = new Set(chosen);
    for (const id of this.manualPins.keys()) {
      const index = data.idToIndex.get(id);
      if (index !== undefined) indices.add(index);
    }
    return [...indices].sort((a, b) => a - b);
  }

  setManualPins(pins: ManualPins | undefined, onChange: (pins: ManualPins) => void) {
    this.onPinPositions = onChange;
    if (!pins || pins === this.manualPins) return false;
    this.manualPins = pins;
    this.restorePins = pins.size > 0;
    this.pinsDirty = true;
    this.runControl(() => this.applyControls());
    return this.isInteractive && pins.size > 0 && this.currentConfig?.enableSimulation !== false;
  }

  pin(id: string) {
    if (this.isInteractive && this.currentData?.idToIndex.has(id)) this.saveMovedPins([id]);
  }

  private saveMovedPins(ids: Iterable<string> = this.manualPins.keys()) {
    if (!this.currentData || this.currentConfig?.enableSimulation === false || !this.onPinPositions)
      return;
    const data = this.currentData;
    const visible = [...ids].filter((id) => data.idToIndex.has(id));
    if (!visible.length) return;
    this.runControl(() => {
      const dimensions = this.coordinateStride;
      const positions = positionApi(this.graph).getPointPositions({ dimensions });
      if (!positions || positions.length !== data.pointsCount * dimensions)
        throw new MessageError(msg("text.nodeCoordinatesDoNotMatchTheGraphThe"));
      const extent = this.extent;
      const updates = new Map<string, readonly number[]>();
      for (const id of visible) {
        const offset = data.idToIndex.get(id)! * dimensions;
        const point = positions.subarray(offset, offset + dimensions);
        if (!point.every(Number.isFinite)) continue;
        const pin = Array.from(point, (value) => Math.max(0, Math.min(1, value / extent)));
        const previous = this.manualPins.get(id);
        if (!this.graph.is3D && previous) {
          if (previous.length === 3) pin[2] = previous[2];
          else pin.length = 2;
        }
        if (!previous || pin.some((value, i) => value !== previous[i])) updates.set(id, pin);
      }
      if (updates.size) this.onPinPositions?.(updates);
    });
  }

  private chosenIndices(data: PreparedGraph) {
    const indices = new Set<number>();
    for (const id of this.chosenIds) {
      const index = data.idToIndex.get(id);
      if (index !== undefined) indices.add(index);
    }
    return [...indices].sort((left, right) => left - right);
  }

  private inspectionFocusIndex() {
    // Inspecting one chosen member must not replace its common chosen outline
    // with the visually stronger native focus ring.
    if (this.selectedId === null || this.chosenIds.includes(this.selectedId)) return undefined;
    return this.currentData?.idToIndex.get(this.selectedId);
  }

  private scheduleOutlines(indices: number[]) {
    if (
      indices.length === this.desiredOutlines.length &&
      indices.every((index, position) => index === this.desiredOutlines[position])
    )
      return;
    this.desiredOutlines = indices;
    const revision = this.revision;
    const outlineRevision = ++this.outlineRevision;
    void this.enqueue(async () => {
      if (
        !this.isCurrent(revision) ||
        outlineRevision !== this.outlineRevision ||
        !this.hasData ||
        !this.currentConfig
      )
        return;
      // This changes only Cosmos's outline mask; all data columns and source tables retain identity.
      const config = { ...this.currentConfig, outlinedPointIndices: indices };
      const installed = this.installed;
      this.installed = undefined;
      await this.graph.setConfig(config);
      this.publishDiagnostics({
        configurations: this.diagnosticState.configurations + 1,
      });
      if (!this.isCurrent(revision)) return;
      this.currentConfig = config;
      this.installed = installed;
      this.graph.setFocusedPoint(this.inspectionFocusIndex());
      this.publishDiagnostics({ outlinedCount: indices.length });
    }).catch((error: unknown) => {
      if (this.isCurrent(revision)) {
        this.ready = false;
        this.reportError(error);
      }
    });
  }

  private publishDiagnostics(change: Partial<RendererDiagnostics>) {
    this.diagnosticState = { ...this.diagnosticState, ...change };
    for (const listener of this.diagnosticListeners) listener();
  }

  private cancelFit() {
    this.fitRevision++;
    if (this.fitDelay !== undefined) this.scheduler.cancelDelay(this.fitDelay);
    if (this.fitFrame !== undefined) this.scheduler.cancelFrame(this.fitFrame);
    this.fitDelay = undefined;
    this.fitFrame = undefined;
  }

  private cancelRefresh() {
    if (this.refreshFrame !== undefined) this.scheduler.cancelFrame(this.refreshFrame);
    this.refreshFrame = undefined;
  }

  private scheduleFit(delay: number) {
    if (!this.needsFit || !this.isInteractive) return;
    this.cancelFit();
    const revision = this.revision;
    const fitRevision = this.fitRevision;
    this.fitDelay = this.scheduler.delay(() => {
      if (!this.isCurrent(revision) || fitRevision !== this.fitRevision || !this.isInteractive)
        return;
      this.fitDelay = undefined;
      this.fitFrame = this.scheduler.frame(() => {
        if (!this.isCurrent(revision) || fitRevision !== this.fitRevision || !this.isInteractive)
          return;
        this.fitFrame = undefined;
        this.needsFit = false;
        if (this.currentLayout) this.fittedLayers.add(this.gpuView);
        // Replace fitView's own readback with one shared by fitting and diagnostics.
        // These public coordinate-fit APIs change only the camera, not topology or alpha.
        this.runControl(() => {
          const dimensions = this.graph.is3D ? 3 : 2;
          const wasRunning = this.graph.isSimulationRunning;
          const positions = this.graph.getPointPositions({ dimensions });
          if (!positions?.length) return;
          const layoutSampledAt = performance.now();
          const spaceInfo = this.graph.getSimulationSpaceInfo();
          const layoutSpaceInfo = spaceInfo ? { ...spaceInfo } : null;
          const layoutSnapshot = sampleLayoutBuffer(positions, dimensions);
          if (dimensions === 3) this.graph.fitViewByCoordinates(Array.from(positions), 0, 0.15);
          else this.graph.setZoomTransformByPointPositions(positions, 0, undefined, 0.15);
          // Also preserve a naturally settled layout, independent of the user's pause toggle.
          if (wasRunning === false && Boolean(this.graph.isSimulationRunning)) this.graph.pause();
          this.publishDiagnostics({
            layoutSnapshot,
            layoutSpaceInfo,
            layoutSample: this.diagnosticState.layoutSample + 1,
            layoutSampledAt,
            layoutSimulationRunning: wasRunning ?? null,
            layoutDataRevision: this.diagnosticState.dataRevisions,
          });
        });
      });
    }, delay);
  }
}
