import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { LAYER_SPACE, type LayerBand } from "../../modules/layout/layers";
import { t } from "../../shared/i18n/runtime";
import type { ProjectionApi } from "./geometry";

interface Props {
  ref: Ref<() => void>;
  bands: readonly LayerBand[];
  geometry: ProjectionApi;
  extent: number;
}

/** Bands denote the original hop columns, even after a manual point drag. */
export function LayerBands({ ref, bands, geometry, extent }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const project = () => {
    const host = root.current;
    if (!host || geometry.is3D) return;
    const scale = extent / LAYER_SPACE;
    const x = (v: number) => geometry.spaceToScreenPosition([v * scale, extent / 2])?.[0];
    const width = host.clientWidth;
    bands.forEach((band, i) => {
      const element = host.children[i] as HTMLElement;
      const left = Math.max(0, x(band.left) ?? width);
      const right = Math.min(width, x(band.right) ?? 0);
      element.style.left = left + "px";
      element.style.width = Math.max(0, right - left) + "px";
      element.hidden = right <= left;
    });
  };
  useImperativeHandle(ref, () => project);
  useLayoutEffect(project);
  return (
    <div ref={root} className="pointer-events-none absolute inset-0" aria-hidden="true">
      {bands.map(({ distance }) => (
        <div key={distance} className="ag-layer-band">
          {t("layout.band", { count: distance })}
        </div>
      ))}
    </div>
  );
}
