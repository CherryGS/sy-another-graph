import { message as msg, failureOf, type Failure } from "../../core/diagnostics/message";
import { useLocale } from "../../shared/i18n/react";
import { explorationLabel } from "../presentation/exploration";
import {
  hasExplorationNotice,
  type ExplorationSummary,
} from "../../application/sessions/exploration-result";
import { userMessage } from "../presentation/errors";
import { useGraphExport } from "./use-graph-export";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useWorkbenchServices } from "./services";
import { sourceProgress } from "../presentation/source-progress";
import { type GraphEdge } from "../../core/graph/types";
import { useProjection } from "./use-projection";
import {
  resolveOpenBlock,
  createViewProjector,
  type CurrentGraph,
} from "../../core/scope/graph-model";
import type { GraphColorMode } from "../presentation/node-colors";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import { EMPTY_SELECTION, retainSelection, selectNode } from "../../application/sessions/selection";
import { useGraphEngine } from "./use-graph-engine";
import { pathTargets, useRoute } from "./use-route";
import { useManualPins } from "./use-manual-pins";
import { useLayeredLayout } from "./use-layered-layout";
import { useDiscovery } from "./use-discovery";
import { ExplorationRequest } from "../../application/sessions/exploration-request";
import { normalizeVisualPreferences, useVisualPreferences } from "./visual-preferences";
import { normalizeGraphSettings, type GraphSettings } from "../presentation/settings";
import { getGraphLookups, pairEdges, searchGraphNodes } from "../../core/graph/graph-lookups";
import { withMentionEdges } from "../../modules/mentions/graph-integration";
import { useMentions } from "../../modules/mentions/use-mentions";
import { useWorkbenchFilters } from "./use-workbench-filters";
import { useGraphTabState } from "./use-graph-tab-state";
import { buildSearchOrigins } from "../../modules/search/origins";
import { contentExclusionRules } from "../../modules/content-exclusions/rules";
import { useContentExclusions } from "../../modules/content-exclusions/use-content-exclusions";
import { useLayoutGrouping } from "./use-layout-grouping";

const NATIVE_ID = /^\d{14}-[a-z0-9]{7}$/;
const CHANNEL = "sy-another-graph";
const emptyView = { nodes: [], edges: [] };
const emptyIds: ReadonlySet<string> = new Set();

type ExplorationResult = ExplorationSummary & {
  graph: CurrentGraph;
  chosenKey: string;
  depth: number;
  direction: GraphDirection;
  indices: Set<number>;
};

// Keep mount-lifetime closures independent of the render that first supplied graph data.
function useGraphEntry(
  requests: ExplorationRequest,
  setSelection: (value: typeof EMPTY_SELECTION) => void,
  setInspectedEdge: (value: null) => void,
  setExploration: (value: null) => void,
  setBusy: (value: boolean) => void,
  setFitRequest: React.Dispatch<React.SetStateAction<number>>,
) {
  useEffect(() => {
    const ownership = requests;
    return () => {
      ownership.cancel();
    };
  }, [requests]);

  return useCallback(() => {
    requests.cancel();
    setSelection({ ...EMPTY_SELECTION });
    setInspectedEdge(null);
    setExploration(null);
    setBusy(false);
    setFitRequest((value) => value + 1);
    window.location.hash = "#/";
  }, [requests, setSelection, setInspectedEdge, setExploration, setBusy, setFitRequest]);
}

export function useWorkbenchState() {
  useLocale();
  const { workspace } = useWorkbenchServices();
  const source = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
  const data = source.data;
  // Bind projection and its explanations to exactly the same immutable facts.
  const nodes = data?.nodes,
    edges = data?.edges;
  const facts = useMemo(() => (nodes && edges ? { nodes, edges } : null), [nodes, edges]);
  const dataRef = workspace.dataRef;
  const load = workspace.refresh;
  const loading = sourceProgress(
    source.progress ?? (!data && !source.error ? { phase: "preparing" } : null),
  );
  const error = source.error ? userMessage(source.error) : "";
  const [toast, setToast] = useState<Failure>("");
  const [selection, setSelection] = useState({ ...EMPTY_SELECTION });
  const [inspectedEdge, setInspectedEdge] = useState<{
    source: string;
    target: string;
    kind: GraphEdge["kind"];
  } | null>(null);
  const [depth, setDepthState] = useState(1);
  const [direction, setDirection] = useState<GraphDirection>("both");
  const [exploration, setExploration] = useState<ExplorationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [requests] = useState(() => new ExplorationRequest());
  const { preferences, setPreferences } = useVisualPreferences();
  const [legacyGrouping] = useState(() => preferences.legacyGrouping);
  const { showLabels, showLinks, pointSize, colorBy, graphSettings } = preferences;
  const setShowLabels = (showLabels: boolean) =>
    setPreferences((value) => ({ ...value, showLabels }));
  const setShowLinks = (showLinks: boolean) => setPreferences((value) => ({ ...value, showLinks }));
  const setPointSize = (pointSize: number) =>
    setPreferences((value) => normalizeVisualPreferences({ ...value, pointSize }));
  const setColorBy = (colorBy: GraphColorMode) =>
    setPreferences((value) => ({ ...value, colorBy }));
  const setGraphSettings = (patch: Partial<GraphSettings>) =>
    setPreferences((value) => ({
      ...value,
      graphSettings: normalizeGraphSettings({
        ...value.graphSettings,
        ...patch,
      }),
    }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [fitRequest, setFitRequest] = useState(0);
  const [relayoutRequest, setRelayoutRequest] = useState(0);
  const [readIssuesOpen, setReadIssuesOpen] = useState(false);
  const fitted = useRef(false);
  useEffect(() => {
    if (!data || fitted.current) return;
    fitted.current = true;
    // eslint-disable-next-line react/set-state-in-effect -- Fit only the initial snapshot of this view.
    setFitRequest((value) => value + 1);
  }, [data]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const enterGraph = useGraphEntry(
    requests,
    setSelection,
    setInspectedEdge,
    setExploration,
    setBusy,
    setFitRequest,
  );
  const { filters, setFilters, resetFilters, filterPresets, matchedIds, searchIds, searchScope } =
    useWorkbenchFilters(data, dataRef, enterGraph, loading, load, legacyGrouping);
  const graphTabState = useGraphTabState(
    filters,
    data,
    filterPresets.activeName,
    filterPresets.modified,
    searchScope,
  );

  const {
    notebook,
    references,
    hierarchy,
    excludeIds,
    exclusionRules,
    hiddenTypes,
    documentsOnly,
    databases,
    scopeId,
    includeChildDocuments,
  } = filters;
  const contentRules = useMemo(
    () => contentExclusionRules(excludeIds, exclusionRules),
    [excludeIds, exclusionRules],
  );
  const projectionRules = useMemo(
    () => ({
      notebook,
      references,
      hierarchy,
      excludeIds: [],
      hiddenTypes,
      documentsOnly,
      databases,
      scopeId,
      includeChildDocuments,
    }),
    [
      notebook,
      references,
      hierarchy,
      hiddenTypes,
      documentsOnly,
      databases,
      scopeId,
      includeChildDocuments,
    ],
  );
  const exclusionContext = useMemo(
    () => ({
      pipeline: filters.exclusionPipeline,
      projection: projectionRules,
      searchIds: searchIds ? [...searchIds] : undefined,
    }),
    [filters.exclusionPipeline, projectionRules, searchIds],
  );
  const contentExclusions = useContentExclusions(facts, contentRules, 0, exclusionContext);
  const projection = useProjection(
    facts,
    projectionRules,
    searchIds,
    contentExclusions.excludedIds,
  );
  const { graph: baseGraph, pending: projecting } = projection;
  // A pending projection can leave the previous canvas mounted. Only a refresh
  // within the same scope may keep that noninteractive image on screen.
  const boundary = useMemo(
    () => ({ exclusionContext, contentRules }),
    [exclusionContext, contentRules],
  );
  const [displayBoundary, setDisplayBoundary] = useState<typeof boundary | null>(null);
  if (baseGraph && displayBoundary !== boundary) setDisplayBoundary(boundary);
  const projectionError = projection.error === undefined ? "" : userMessage(projection.error);
  const searchOrigins = useMemo(
    () => (baseGraph && matchedIds ? buildSearchOrigins(baseGraph, matchedIds) : undefined),
    [baseGraph, matchedIds],
  );
  const availableSelection = useMemo(
    () => (baseGraph ? retainSelection(selection, baseGraph.eligibleIds) : selection),
    [selection, baseGraph],
  );
  const chosenIds = availableSelection.chosenIds;
  const chosenKey = useMemo(() => JSON.stringify(chosenIds), [chosenIds]);
  const pins = useManualPins();
  const exemptIds = useMemo(
    () => new Set([...chosenIds, ...pins.manualPinIds]),
    [chosenIds, pins.manualPinIds],
  );
  const mentionState = useMentions(
    data,
    baseGraph,
    filters.mentions,
    chosenIds,
    filters.excludedMentionPhrases,
    filters.excludedMentionPatterns,
  );
  const mentionsPending =
    filters.mentions !== "off" &&
    !mentionState.error &&
    (filters.mentions !== "selected" || chosenIds.length > 0) &&
    (!mentionState.ready || mentionState.pending);
  const currentGraph = useMemo(
    () => (baseGraph ? withMentionEdges(baseGraph, mentionState.result.edges) : null),
    [baseGraph, mentionState.result.edges],
  );
  const {
    loaded,
    current: engine,
    loading: engineLoading,
    error: engineError,
    retry: retryEngine,
  } = useGraphEngine(currentGraph, setToast, projecting);
  const route = useRoute(mentionsPending || source.refreshing ? null : loaded, direction, setToast);
  const layeredLayout = useLayeredLayout(
    currentGraph,
    loaded,
    graphSettings.layoutMode === "layered",
    chosenIds,
    direction,
    mentionsPending || source.refreshing,
    engineError,
  );
  const discovery = useDiscovery(
    filters.references ? baseGraph : null,
    chosenIds,
    source.refreshing,
  );

  useEffect(() => {
    // eslint-disable-next-line react/set-state-in-effect -- Scope/source/type changes invalidate selections and pins against the same graph used for traversal.
    setSelection(availableSelection);
  }, [availableSelection]);

  // Source scope and type projection have already produced the complete background.
  const backgroundIds = currentGraph?.eligibleIds ?? emptyIds;

  useEffect(() => {
    const ownership = requests;
    ownership.cancel();
    if (!loaded || !chosenIds.length) {
      // eslint-disable-next-line react/set-state-in-effect -- Cancel busy state belonging to an obsolete graph query.
      setBusy(false);
      return;
    }
    let active = true;
    const seeds = chosenIds
      .map((id) => loaded.topology.idToDense.get(id))
      .filter((index): index is number => index !== undefined);
    // eslint-disable-next-line react/set-state-in-effect -- Reflect an asynchronous graph computation.
    setBusy(true);
    const pending = ownership.neighborhood(loaded.engine, seeds, direction, depth);
    const requestToken = ownership.currentToken;
    void pending
      .then((result) => {
        if (!active || !result || ownership.currentToken !== requestToken) return;
        setExploration({
          kind: "neighborhood",
          graph: loaded.graph,
          chosenKey,
          direction,
          depth,
          indices: new Set(
            Array.from(result.indices, (index) => loaded.topology.denseToSource[index]),
          ),
          truncated: result.truncated,
        });
      })
      .catch((failure: unknown) => {
        if (active && ownership.currentToken === requestToken) {
          setToast(failureOf(failure));
          // A failed replacement must not silently keep a different hop/direction result.
          setExploration((previous) =>
            previous?.graph === loaded.graph &&
            previous.chosenKey === chosenKey &&
            previous.kind === "neighborhood" &&
            (previous.depth !== depth || previous.direction !== direction)
              ? null
              : previous,
          );
        }
      })
      .finally(() => {
        if (active && ownership.currentToken === requestToken) setBusy(false);
      });
    return () => {
      active = false;
      ownership.cancel();
    };
  }, [loaded, chosenIds, chosenKey, direction, depth, requests]);

  // These snapshots only have meaning for the exact revision that supplied their indices.
  if (exploration && exploration.graph !== currentGraph) setExploration(null);

  const activeExploration =
    exploration?.graph === currentGraph &&
    exploration.chosenKey === chosenKey &&
    exploration.depth === depth &&
    exploration.direction === direction
      ? exploration
      : null;
  const viewProjector = useMemo(
    () => (currentGraph ? createViewProjector(currentGraph) : null),
    [currentGraph],
  );
  const focus = activeExploration?.indices ?? null;
  const view = useMemo(
    () =>
      viewProjector
        ? viewProjector.project(backgroundIds, exemptIds, filters.hideIsolated)
        : emptyView,
    [viewProjector, backgroundIds, exemptIds, filters.hideIsolated],
  );
  const sourceLookups = useMemo(() => (data ? getGraphLookups(data) : null), [data]);
  const layoutGrouping = useLayoutGrouping(currentGraph, view.nodes, filters.grouping, facts);
  const currentLookups = useMemo(
    () => (currentGraph ? getGraphLookups(currentGraph) : null),
    [currentGraph],
  );
  const selectedId = availableSelection.inspectedId;
  const selected = selectedId ? (currentLookups?.byId.get(selectedId) ?? null) : null;
  const edge = useMemo(() => {
    if (!inspectedEdge || !currentLookups) return null;
    const source = currentLookups.byId.get(inspectedEdge.source)?.index;
    const target = currentLookups.byId.get(inspectedEdge.target)?.index;
    if (source === undefined || target === undefined) return null;
    return (
      pairEdges(view, source, target).find(
        (item) =>
          item.source === source && item.target === target && item.kind === inspectedEdge.kind,
      ) ?? null
    );
  }, [inspectedEdge, currentLookups, view]);
  if (inspectedEdge && currentGraph && !edge && !mentionsPending && !mentionState.error)
    setInspectedEdge(null);
  const spotlightIds = useMemo(
    () =>
      edge && currentLookups
        ? [...new Set([edge.source, edge.target])].flatMap((index) => {
            const node = currentLookups.byIndex.get(index);
            return node ? [node.id] : [];
          })
        : [],
    [edge, currentLookups],
  );
  const deferredQuery = useDeferredValue(filters.query);
  const results = useMemo(
    () => searchGraphNodes({ nodes: view.nodes }, deferredQuery),
    [deferredQuery, view.nodes],
  );

  const setSelectedId = (id: string | null, event?: { shiftKey: boolean; detail: number }) => {
    if (id && !currentGraph?.eligibleIds.has(id)) return;
    setInspectedEdge(null);
    setSelection((previous) => selectNode(previous, id, event?.shiftKey));
  };
  const clearChosen = () => {
    requests.cancel();
    setSelection({ ...EMPTY_SELECTION });
    setInspectedEdge(null);
    setExploration(null);
    setBusy(false);
  };
  const inspectEdge = (edge: GraphEdge) => {
    if (!currentGraph || !pairEdges(view, edge.source, edge.target).includes(edge)) return;
    const source = currentLookups?.byIndex.get(edge.source);
    const target = currentLookups?.byIndex.get(edge.target);
    if (source && target)
      setInspectedEdge({ source: source.id, target: target.id, kind: edge.kind });
  };
  const setDepth = (value: number) => {
    if (Number.isSafeInteger(value) && value >= 0 && value <= 100) setDepthState(value);
  };
  const findPath = (targetId: string) => {
    if (contentExclusions.pending || contentExclusions.error) {
      setToast(msg("contentExclusions.unavailable"));
      return;
    }
    if (source.refreshing || projecting) {
      setToast(msg("text.sourceDataIsUpdatingWaitBeforeFindingA"));
      return;
    }
    if (mentionsPending) {
      setToast(msg("text.textMentionsAreStillBeingCalculatedPathsIncluding"));
      return;
    }
    const loadedGraph = engine.current;
    if (!loadedGraph || loadedGraph.graph !== currentGraph || !selected) {
      setToast(msg("text.selectValidStartAndEndNodesInThe"));
      return;
    }
    const matches = pathTargets(loadedGraph.graph, targetId);
    if (matches.length > 1) return matches;
    if (!matches.length) {
      setToast(msg("text.selectValidStartAndEndNodesInThe"));
      return;
    }
    route.setIntent({ from: selected.id, to: matches[0].id });
  };
  const openNativeBlock = (nativeId: string | null) => {
    if (!nativeId || !NATIVE_ID.test(nativeId)) {
      setToast(msg("text.thisNodeHasNoNativeContextAvailableIn"));
      return;
    }
    if (window.parent !== window)
      window.parent.postMessage(
        { channel: CHANNEL, type: "open-block", id: nativeId },
        window.location.origin,
      );
    else setToast(msg("text.openTheGraphInASiyuanPluginTab2"));
  };
  const openDocument = (id: string) =>
    openNativeBlock(data && currentGraph ? resolveOpenBlock(id, data, currentGraph) : null);
  const openReadIssueSource = (id: string) => {
    const node = sourceLookups?.byId.get(id);
    openNativeBlock(node?.entity === "block" ? node.id : null);
  };

  const graphExport = useGraphExport(
    data,
    view,
    source.refreshing || !contentExclusions.excludedIds || !baseGraph,
    mentionsPending,
    setToast,
  );

  return {
    data,
    facts,
    baseGraph,
    currentGraph,
    layeredLayout,
    discovery,
    addChosen: (id: string) => {
      if (!currentGraph?.eligibleIds.has(id)) return;
      setSelection((previous) =>
        previous.chosenIds.includes(id)
          ? previous
          : {
              ...previous,
              chosenIds: [...previous.chosenIds, id],
              multiple: true,
            },
      );
    },
    relayoutRequest,
    relayout: () => {
      setRelayoutRequest((value) => value + 1);
      setFitRequest((value) => value + 1);
    },
    sourceLookups,
    backgroundIds,
    currentLookups,
    canvasPending: !baseGraph,
    hidePendingCanvas: !baseGraph && displayBoundary !== boundary,
    projecting,
    loading:
      loading ||
      (projecting ? sourceProgress({ phase: "preparing" }) : "") ||
      (contentExclusions.pending ? userMessage(msg("contentExclusions.pending")) : ""),
    error: error || contentExclusions.error || projectionError || engineError,
    retryGraph:
      error || contentExclusions.error
        ? undefined
        : projectionError
          ? projection.retry
          : engineError
            ? retryEngine
            : undefined,
    toast: toast ? userMessage(toast) : "",
    setToast,
    load,
    filters,
    contentRules,
    exclusionContext,
    contentExclusions,
    layoutGrouping,
    setFilters,
    resetFilters,
    filterPresets,
    searchOrigins,
    graphTabState,
    mentionState,
    selectedId,
    setSelectedId,
    selected,
    chosenIds,
    ...pins,
    clearChosen,
    closeInspector: () => setSelection((previous) => ({ ...previous, inspectedId: null })),
    inspectedEdge: edge,
    inspectEdge,
    closeEdge: () => setInspectedEdge(null),
    spotlightIds,
    focus,
    routeIds: route.ids,
    retryRoute: route.retry,
    clearRoute: () => route.setIntent(null),
    focusLabel: explorationLabel(activeExploration),
    showFocusNotice: hasExplorationNotice(activeExploration),
    view,
    results,
    depth,
    setDepth,
    showLabels,
    setShowLabels,
    showLinks,
    setShowLinks,
    pointSize,
    setPointSize,
    colorBy,
    setColorBy,
    graphSettings,
    setGraphSettings,
    resetAppearance: () => setPreferences(normalizeVisualPreferences({ legacyGrouping })),
    filtersOpen,
    setFiltersOpen,
    direction,
    setDirection,
    paused,
    setPaused,
    fitRequest,
    fit: () => setFitRequest((value) => value + 1),
    busy:
      source.refreshing ||
      projecting ||
      contentExclusions.pending ||
      busy ||
      route.pending ||
      (chosenIds.length > 0 && engineLoading) ||
      mentionsPending,
    findPath,
    openDocument,
    nativeBlockId: (id: string) =>
      data && currentGraph ? resolveOpenBlock(id, data, currentGraph) : null,
    canOpen: (id: string) => !!(data && currentGraph && resolveOpenBlock(id, data, currentGraph)),
    ...graphExport,
    readIssuesOpen,
    setReadIssuesOpen,
    openReadIssueSource,
  };
}
