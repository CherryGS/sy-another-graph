import type { GraphColorMode } from "./node-colors";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import type { GraphEdge } from "../../core/graph/types";
import type { GraphSettings } from "./settings";
import type { SearchOrigins } from "../../modules/search/origins";
import type { GraphLike } from "../../core/graph/graph-lookups";
import type { ManualPins } from "../../modules/layout/manual-pins";
import type { GraphLayers } from "../../modules/layout/layers";
import type { CommunityPartition } from "../../modules/communities/community-client";
import type { GroupingMode } from "../../modules/layout-groups/model";

import type { CanvasNode } from "./present-nodes";
export type { CanvasNode } from "./present-nodes";
export type CanvasEdge = GraphEdge;

export interface CanvasSelectEvent {
  shiftKey: boolean;
  detail: number;
  button?: number;
}

export interface CanvasContextTarget {
  id: string;
  label: string;
  pin?: () => void;
  x: number;
  y: number;
}

export interface CanvasStats {
  pointsCount: number;
  linksCount: number;
  preparationMs: number;
  renderingMs: number;
}

export interface GraphCanvasProps {
  /** Semantic topology is independent of color, prepared rows and hidden isolates. */
  analysisGraph: GraphLike;
  /** All acquired identities, before any projection. Omitted on partial reads. */
  completeSourceIds?: { has(id: string): boolean };
  grouping?: GraphGrouping;
  layers?: GraphLayers;
  relayoutRequest?: number;
  nodes: readonly CanvasNode[];
  edges: readonly CanvasEdge[];
  /** The node being inspected. It has no implicit chosen membership. */
  selectedId: string | null;
  manualPins?: ManualPins;
  onPinPositions?: (pins: ManualPins) => void;
  /** The only set that receives persistent chosen labels. */
  chosenIds: readonly string[];
  highlightedIds?: readonly string[];
  routeIds?: readonly string[] | null;
  routeDirection?: GraphDirection;
  inspectedEdge?: GraphEdge | null;
  onCloseEdge?: () => void;
  spotlightIds?: readonly string[];
  /** Exact real reference edges temporarily emphasized by relationship discovery. */
  evidenceEdges?: readonly GraphEdge[];
  /** Search origin markings are independent of selection, focus, and pinning. */
  searchOrigins?: SearchOrigins;
  active?: boolean;
  colorBy?: GraphColorMode;
  settings?: GraphSettings;
  notebookNames?: Readonly<Record<string, string>>;
  onSelect: (id: string | null, event?: CanvasSelectEvent) => void;
  onClearChosen: () => void;
  onInspectEdge: (edge: CanvasEdge) => void;
  onOpen: (id: string) => void;
  onContextMenu?: (target: CanvasContextTarget | null) => void;
  showLabels: boolean;
  showLinks: boolean;
  pointSize: number;
  paused: boolean;
  fitRequest: number;
  onReady?: (stats: CanvasStats) => void;
}

/** Membership is revision-owned layout metadata, independent of graph topology. */
export interface GraphGrouping {
  mode: GroupingMode;
  strength: number;
  resolution: number;
  background: boolean;
  graph: GraphLike | null;
  partition?: CommunityPartition;
  pending: boolean;
  error?: string;
}
