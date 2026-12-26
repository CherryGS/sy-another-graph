import type { WorkbenchTheme } from "../../../shared/ui/theme";

// An iframe has its own cascade. Only inherit the host's UI roles, never its selectors.
const properties = [
  "--b3-theme-background",
  "--b3-theme-on-background",
  "--b3-theme-surface",
  "--b3-theme-on-surface",
  "--b3-theme-primary",
  "--b3-theme-primary-text",
  "--b3-theme-on-primary",
  "--b3-theme-primary-lightest",
  "--b3-theme-error-text",
  "--b3-border-color",
];

export function subscribeHostTheme(target: Window, publish: (theme: WorkbenchTheme) => void) {
  // frameElement is null both in standalone previews and across origins.
  const host = target.frameElement?.ownerDocument;
  const root = target.document.documentElement;
  let current: WorkbenchTheme | undefined;
  const sync = () => {
    const mode = host?.documentElement.dataset.themeMode === "light" ? "light" : "dark";
    root.classList.toggle("dark", mode === "dark");
    if (host?.defaultView) {
      const styles = host.defaultView.getComputedStyle(host.body);
      for (const property of properties) {
        root.style.setProperty(property, styles.getPropertyValue(property).trim());
      }
      root.style.setProperty("--host-font", styles.fontFamily);
    }
    // WebGL needs the resolved color, including any CSS fallback.
    const background = target.getComputedStyle(target.document.body).backgroundColor;
    if (current?.mode === mode && current.background === background) return;
    current = { mode, background };
    publish(current);
  };
  sync();
  if (!host) return () => {};
  const observer = new MutationObserver(sync);
  observer.observe(host.documentElement, {
    attributeFilter: ["data-theme-mode", "data-light-theme", "data-dark-theme"],
  });
  // SiYuan may set the mode before the replacement stylesheet has loaded.
  const onLoad = (event: Event) => {
    if ((event.target as Element)?.matches?.('link[rel="stylesheet"]')) sync();
  };
  const stop = () => {
    observer.disconnect();
    host.head.removeEventListener("load", onLoad, true);
    target.removeEventListener("pagehide", stop);
  };
  // SiYuan can remove the iframe without unmounting the React tree first.
  host.head.addEventListener("load", onLoad, true);
  target.addEventListener("pagehide", stop);
  return stop;
}
