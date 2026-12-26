import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { getGraphLookups } from "../../core/graph/graph-lookups";
import type { GraphEdge } from "../../core/graph/types";
import type { GraphDirection } from "../../application/sessions/graph-engine";
import { EDGE_KIND_LABELS } from "../../workbench/presentation/graph-labels";
import { pointAt, projectPosition, type AsyncPointGeometry } from "./geometry";
import type { PreparedGraph } from "./prepare-graph";
import { chosenStrokes, overlayStrokes, strokePath } from "./link-overlay-geometry";

export interface LinkOverlayHandle {
  hover(edge?: GraphEdge): void;
  refresh(projectionOnly?: boolean): void;
}

interface Props {
  ref: Ref<LinkOverlayHandle>;
  geometry: AsyncPointGeometry;
  data: PreparedGraph;
  chosenIds?: readonly string[];
  routeIds?: readonly string[] | null;
  routeDirection?: GraphDirection;
  locked?: GraphEdge | null;
  inspect: (edge: GraphEdge) => void;
  close: () => void;
}

export function LinkOverlay({
  ref,
  geometry,
  data,
  chosenIds,
  routeIds,
  routeDirection,
  locked,
  inspect,
  close,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const accents = useRef<SVGPathElement>(null);
  const [preview, setPreview] = useState<{ data: PreparedGraph; edge: GraphEdge } | null>(null);
  if (preview && (preview.data !== data || locked)) setPreview(null);
  const timer = useRef<number | undefined>(undefined);
  const refresh = useRef<(projectionOnly?: boolean) => void>(() => {});
  const pair = locked ?? (preview?.data === data ? preview.edge : null);
  const graph = useMemo(() => ({ nodes: data.indexToNode, edges: data.indexToEdge }), [data]);
  const chosen = useMemo(() => chosenStrokes(graph, chosenIds), [graph, chosenIds]);
  const strokes = useMemo(
    () => overlayStrokes(graph, routeIds, pair, routeDirection),
    [graph, routeIds, pair, routeDirection],
  );
  const hover = (edge?: GraphEdge) => {
    window.clearTimeout(timer.current);
    if (locked) return;
    timer.current = window.setTimeout(
      () => setPreview(edge ? { data, edge } : null),
      edge ? 200 : 160,
    );
  };
  useImperativeHandle(ref, () => ({
    hover,
    refresh: (projectionOnly) => refresh.current(projectionOnly),
  }));
  useLayoutEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      window.clearTimeout(timer.current);
      setPreview(null);
      if (locked) close();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [locked, close]);
  useLayoutEffect(() => {
    return () => window.clearTimeout(timer.current);
  }, [data, locked]);

  useLayoutEffect(() => {
    if ((!strokes.length && !chosen.length) || !svg.current) return;
    const abort = new AbortController();
    const lookup = getGraphLookups(graph);
    const paths = Array.from(svg.current.querySelectorAll("path"));
    const lines = [...strokes, ...chosen].map(({ a, b, bend }, i) => ({
      from: data.idToIndex.get(lookup.byIndex.get(a)!.id)!,
      to: data.idToIndex.get(lookup.byIndex.get(b)!.id)!,
      bend,
      path: paths[i],
    }));
    const dimensions = geometry.is3D ? 3 : 2;
    let frame = 0,
      pending = false,
      dirty = true,
      retried = false,
      nextRead = 0;
    const points = new Map<number, ReturnType<typeof pointAt>>();
    const draw = () => {
      let accentPath = "";
      for (const line of lines) {
        const a = points.get(line.from),
          b = points.get(line.to);
        const p = a && projectPosition(geometry, a),
          q = b && projectPosition(geometry, b);
        const radius = (index: number) => {
          const pos = points.get(index);
          return (
            Math.max(
              4,
              geometry.getPointScreenRadiusByIndex(index, pos?.length === 3 ? pos : undefined) || 0,
            ) + 2
          );
        };
        const d =
          p && q ? strokePath(p, q, line.bend, radius(line.from), radius(line.to), !line.path) : "";
        if (line.path) line.path.setAttribute("d", d);
        else accentPath += d;
      }
      accents.current?.setAttribute("d", accentPath);
    };
    const schedule = (projectionOnly = false) => {
      if (abort.signal.aborted) return;
      if (!projectionOnly) dirty = true;
      if (!frame) frame = requestAnimationFrame(tick);
    };
    function tick(now: number) {
      frame = 0;
      if (points.size) draw();
      if (!dirty || pending) return;
      if (now < nextRead) {
        schedule();
        return;
      }
      pending = true;
      dirty = false;
      // One outstanding read per overlay. Retain only the points used by visible strokes.
      void geometry
        .getPointPositionsAsync({ dimensions, signal: abort.signal })
        .then((positions) => {
          if (abort.signal.aborted || Boolean(geometry.is3D) !== (dimensions === 3)) return;
          if (positions.length !== dimensions * data.pointsCount)
            throw new Error("Route positions do not match the displayed graph");
          retried = false;
          for (const { from, to } of lines) {
            points.set(from, pointAt(positions, from, dimensions));
            points.set(to, pointAt(positions, to, dimensions));
          }
          draw();
        })
        .catch((failure: unknown) => {
          if (!abort.signal.aborted) {
            if (!retried && failure instanceof Error && failure.name === "AbortError") {
              retried = true;
              dirty = true;
              return;
            }
            points.clear();
            draw();
          }
        })
        .finally(() => {
          pending = false;
          nextRead = performance.now() + 50;
          if (dirty) schedule();
        });
    }
    refresh.current = schedule;
    schedule();
    return () => {
      abort.abort();
      cancelAnimationFrame(frame);
      refresh.current = () => {};
    };
  }, [strokes, chosen, geometry, data, graph]);
  if (!strokes.length && !chosen.length) return null;
  const byIndex = getGraphLookups(graph).byIndex;
  return (
    <>
      {!!chosen.length && (
        <svg className="ag-chosen-links" aria-hidden="true">
          <path ref={accents} />
        </svg>
      )}
      <svg className="ag-link-overlay" ref={svg}>
        {strokes.map(({ edge, route, relationships }, i) => (
          <path
            key={i}
            data-route={route}
            data-current={edge === pair}
            onPointerEnter={() => {
              window.clearTimeout(timer.current);
              if (route) hover(edge);
            }}
            onPointerLeave={() => hover()}
            onClick={(event) => {
              event.stopPropagation();
              inspect(edge);
            }}
          >
            <title>
              {relationships
                .map(
                  (item) =>
                    `${byIndex.get(item.source)?.label} → ${byIndex.get(item.target)?.label} · ${EDGE_KIND_LABELS[item.kind]} × ${item.weight}`,
                )
                .join("\n")}
            </title>
          </path>
        ))}
      </svg>
    </>
  );
}
