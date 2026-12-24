interface SourceUpdateTarget {
  sourceChanged(version: number): void;
  setActive(active: boolean): void;
}

export function subscribeSourceRefresh(target: Window, refresh: SourceUpdateTarget) {
  let hostActive = true;
  const visibility = () =>
    refresh.setActive(hostActive && target.document.visibilityState !== "hidden");
  const message = (event: MessageEvent) => {
    if (
      target.parent === target ||
      event.source !== target.parent ||
      event.origin !== target.location.origin
    )
      return;
    const data = event.data;
    if (data?.channel !== "sy-another-graph") return;
    if (data.type === "source-changed" && typeof data.version === "number")
      refresh.sourceChanged(data.version);
    if (data.type === "host-visibility" && typeof data.active === "boolean") {
      hostActive = data.active;
      visibility();
    }
  };
  target.addEventListener("message", message);
  target.document.addEventListener("visibilitychange", visibility);
  visibility();
  // Subscribe before sampling. The first full read covers this version, while
  // a newer notification during the read still schedules a follow-up.
  const version = Number(target.frameElement?.getAttribute("data-atlas-source-version"));
  if (Number.isSafeInteger(version) && version > 0) refresh.sourceChanged(version);
  return () => {
    target.removeEventListener("message", message);
    target.document.removeEventListener("visibilitychange", visibility);
  };
}
