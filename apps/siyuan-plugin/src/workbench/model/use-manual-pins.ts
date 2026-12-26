import { useEffect, useMemo, useRef, useState } from "react";
import { PinClient } from "../../modules/presets/client";
import type { ManualPins } from "../../modules/layout/manual-pins";

export function useManualPins() {
  const [manualPins, setPins] = useState<ManualPins>(new Map());
  const latest = useRef(manualPins);
  const host = useRef<PinClient | null>(null);
  const [pinStatus, setStatus] = useState<
    "loading" | "ready" | "session" | "loadFailed" | "saveFailed"
  >(() => (typeof window !== "undefined" && window.parent === window ? "session" : "loading"));
  const operation = useRef(0);
  useEffect(() => {
    if (window.parent === window) return;
    const client = new PinClient(window);
    host.current = client;
    void client.load().then(
      (store) => {
        if (host.current !== client) return;
        latest.current = new Map(store?.pins);
        setPins(latest.current);
        setStatus("ready");
      },
      () => {
        if (host.current === client) setStatus("loadFailed");
      },
    );
    return () => {
      host.current = null;
      client.dispose();
    };
  }, []);
  const manualPinIds = useMemo(() => new Set(manualPins.keys()), [manualPins]);
  const changeManualPins = (updates: ManualPins, release?: string | null) => {
    if (pinStatus === "loading" || pinStatus === "loadFailed") return;
    const next = new Map(latest.current);
    if (release === null) next.clear();
    else if (release !== undefined) next.delete(release);
    for (const [id, point] of updates) next.set(id, point);
    latest.current = next;
    setPins(next);
    const client = host.current;
    if (!client) return;
    const request = ++operation.current;
    const finish = (status: "ready" | "saveFailed") => {
      if (client === host.current && request === operation.current) setStatus(status);
    };
    void client.save({ version: 1, pins: [...next] }).then(
      () => finish("ready"),
      () => finish("saveFailed"),
    );
  };
  return { manualPins, manualPinIds, pinStatus, changeManualPins };
}
