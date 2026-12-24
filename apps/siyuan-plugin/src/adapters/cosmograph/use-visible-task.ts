import { useEffect, useLayoutEffect, useRef } from "react";

/** Defer new canvas work while hidden. Hiding alone keeps a running or completed
 * task intact. A new task retires the old one before controls can resume. */
export function useVisibleTask(visible: boolean, task: () => void | (() => void), retry = 0) {
  const cleanup = useRef<(() => void) | null>(null);
  useLayoutEffect(
    () => () => {
      cleanup.current?.();
      cleanup.current = null;
    },
    [task, retry],
  );
  useEffect(() => {
    if (visible && !cleanup.current) cleanup.current = task() ?? (() => {});
  }, [visible, task, retry]);
}
