import type { CanvasSelectEvent } from "../../workbench/presentation/types";

type CanvasClick =
  | { kind: "inspect"; id: string | null; event: CanvasSelectEvent }
  | { kind: "open"; id: string }
  | { kind: "none" };

/** Node circles and both label layers share one gesture meaning. */
export function canvasClick(id: string | null, event: CanvasSelectEvent): CanvasClick {
  if (event.button !== undefined && event.button !== 0) return { kind: "none" };
  if (event.detail === 2) {
    if (!id) return { kind: "none" };
    if (!event.shiftKey) return { kind: "open", id };
    // Each Shift-click toggles membership, including the second click of a double-click.
  }
  return {
    kind: "inspect",
    id,
    event: { shiftKey: event.shiftKey, detail: event.detail },
  };
}
