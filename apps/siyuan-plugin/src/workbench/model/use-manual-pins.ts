import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PinClient } from "../../modules/presets/client";
import type { ManualPins } from "../../modules/layout/manual-pins";

export function useManualPins() {
  const [manualPins, setPins] = useState<ManualPins>(new Map());
  const latest = useRef(manualPins);
  const host = useRef<PinClient | null>(null);
  const [pinStatus, setStatus] = useState<
    "loading" | "ready" | "session" | "loadFailed" | "saveFailed" | "reloadFailed" | "saving"
  >(() => (typeof window !== "undefined" && window.parent === window ? "session" : "loading"));
  const operation = useRef(0);
  const reading = useRef(false);
  const read = useCallback((client: PinClient, failure: "loadFailed" | "reloadFailed") => {
    reading.current = true;
    const request = ++operation.current;
    const current = () => host.current === client && operation.current === request;
    void client.load().then(
      (store) => {
        if (!current()) return;
        reading.current = false;
        latest.current = new Map(store?.pins);
        setPins(latest.current);
        setStatus("ready");
      },
      () => {
        if (!current()) return;
        reading.current = false;
        setStatus(failure);
      },
    );
  }, []);
  useEffect(() => {
    if (window.parent === window) return;
    const client = new PinClient(window);
    host.current = client;
    read(client, "loadFailed");
    return () => {
      host.current = null;
      client.dispose();
    };
  }, [read]);
  const reloadPins = () => {
    const client = host.current;
    if (!client || reading.current || latest.current !== manualPins) return;
    if (pinStatus !== "loadFailed" && pinStatus !== "saveFailed" && pinStatus !== "reloadFailed")
      return;
    setStatus("loading");
    read(client, pinStatus === "loadFailed" ? "loadFailed" : "reloadFailed");
  };
  const manualPinIds = useMemo(() => new Set(manualPins.keys()), [manualPins]);
  const changeManualPins = (updates: ManualPins, release?: string | null) => {
    if (reading.current || pinStatus === "loading" || pinStatus === "loadFailed") return;
    const next = new Map(latest.current);
    if (release === null) next.clear();
    else if (release !== undefined) next.delete(release);
    for (const [id, point] of updates) next.set(id, point);
    latest.current = next;
    setPins(next);
    const client = host.current;
    if (!client) return;
    setStatus("saving");
    const request = ++operation.current;
    const finish = (status: "ready" | "saveFailed") => {
      if (client === host.current && request === operation.current) setStatus(status);
    };
    void client.save({ version: 1, pins: [...next] }).then(
      () => finish("ready"),
      () => finish("saveFailed"),
    );
  };
  return { manualPins, manualPinIds, pinStatus, changeManualPins, reloadPins };
}
