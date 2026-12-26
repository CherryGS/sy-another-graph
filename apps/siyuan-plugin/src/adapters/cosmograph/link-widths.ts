import type { GraphEdgeKind } from "../../core/graph/types";

/** Per-kind log histograms keep the high-end cutoff bounded in cost even for
 * many unique weights. A floor of four keeps sparse pairs from looking maximal. */
export class LinkWidths {
  private readonly samples = new Map<GraphEdgeKind, { count: number; bins: number[] }>();
  private readonly caps = new Map<GraphEdgeKind, number>();

  sample(kind: GraphEdgeKind, weight: number) {
    if (kind === "hierarchy") return;
    let sample = this.samples.get(kind);
    if (!sample) {
      sample = { count: 0, bins: [] };
      this.samples.set(kind, sample);
    }
    const bucket = Math.ceil(Math.log2(weight));
    sample.bins[bucket] = (sample.bins[bucket] ?? 0) + 1;
    sample.count++;
  }

  private cap(kind: GraphEdgeKind) {
    const cached = this.caps.get(kind);
    if (cached !== undefined) return cached;
    const sample = this.samples.get(kind);
    if (!sample) return 2;
    let remaining = Math.ceil(sample.count * 0.95);
    let bucket = 0;
    while (remaining > (sample.bins[bucket] ?? 0)) {
      remaining -= sample.bins[bucket++] ?? 0;
    }
    const cap = Math.max(2, bucket);
    this.caps.set(kind, cap);
    return cap;
  }

  width(kind: GraphEdgeKind, weight: number) {
    if (kind === "hierarchy") return 0.95;
    const emphasis = Math.min(1, Math.log2(weight) / this.cap(kind));
    if (kind === "reference") return 1.55 + emphasis * 0.8;
    return 0.95 + emphasis * (kind === "text-mention" ? 0.35 : 0.6);
  }
}
