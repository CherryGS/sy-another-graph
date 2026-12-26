import type { CanvasNode } from "./present-nodes";
import { nodeType } from "../../core/scope/graph-model";

export type GraphColorMode = "type" | "notebook" | "branch";

export const NODE_TYPE_COLORS: Readonly<Record<string, string>> = {
  d: "#65b8ff",
  p: "#69d6b4",
  h: "#ffc56a",
  l: "#be9aff",
  i: "#a5d778",
  b: "#ee96bc",
  s: "#a2abc1",
  c: "#f28d70",
  m: "#75d6e7",
  t: "#d6c26d",
  tb: "#8696a8",
  html: "#c792ea",
  iframe: "#82b1ca",
  video: "#ed799c",
  audio: "#d49b6a",
  widget: "#9fbcdf",
  query_embed: "#b6be77",
  av: "#9fd0ce",
  database: "#dbabef",
  "database-item": "#f0b59b",
};

/** Stable IDs determine hue. Vary saturation and lightness too so large branch
 * sets need not cycle through a short list of identical swatches. */
export function categoryColor(key: string): string {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index++)
    hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  const hue = (hash >>> 0) % 360;
  const light = 0.62 + ((hash >>> 10) % 14) / 100;
  const saturation = 0.46 + ((hash >>> 18) % 30) / 100;
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    const value = light - saturation * (1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * value)
      .toString(16)
      .padStart(2, "0");
  };
  return "#" + channel(0) + channel(8) + channel(4);
}

export type TypeColors = Readonly<Record<string, string>>;

export function nodeTypeColor(type: string, overrides?: TypeColors): string {
  if (overrides && Object.hasOwn(overrides, type)) return overrides[type];
  if (Object.hasOwn(NODE_TYPE_COLORS, type)) return NODE_TYPE_COLORS[type];
  return categoryColor(type);
}

export function branchPath(path: string): string {
  return path.split("/").filter(Boolean).slice(0, 2).join("/").replace(/\.sy$/i, "");
}

export function nodeColor(node: CanvasNode, mode: GraphColorMode, overrides?: TypeColors): string {
  if (mode === "type") return nodeTypeColor(nodeType(node), overrides);
  if (mode === "notebook") return node.color;
  const branch = branchPath(node.path);
  return branch ? categoryColor(node.notebook + "/" + branch) : node.color;
}
