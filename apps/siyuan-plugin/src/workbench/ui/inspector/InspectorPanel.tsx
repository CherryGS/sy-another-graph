import type { ComponentProps } from "react";
import { cn } from "@/shared/lib/utils";

/** Node and relationship inspection share one overlay geometry; neither reallocates the canvas. */
export function InspectorPanel({ className, ...props }: ComponentProps<"aside">) {
  return (
    <aside
      className={cn(
        "inspector-panel absolute inset-y-0 right-0 w-(--inspector-width) min-w-0 overflow-hidden border-l bg-background max-narrow:top-auto max-narrow:h-(--inspector-height) max-narrow:w-full max-narrow:border-t max-narrow:border-l-0",
        className,
      )}
      {...props}
    />
  );
}
