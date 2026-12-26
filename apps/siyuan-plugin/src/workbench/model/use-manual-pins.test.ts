// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, it, vi, expect } from "vitest";
import { useManualPins } from "./use-manual-pins";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("keeps absent pins across moves until explicit release and exposes failed saves", async () => {
  const parent = { postMessage: vi.fn() };
  vi.stubGlobal("parent", parent);
  const { result } = renderHook(useManualPins);
  function respond(response: object) {
    const { request } = parent.postMessage.mock.calls.at(-1)![0];
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: parent as unknown as Window,
        data: { channel: "sy-another-graph", type: "pin-response", request, ...response },
      }),
    );
  }
  const hidden = ["hidden", [0.2, 0.3]];
  respond({ ok: true, store: { version: 1, pins: [hidden] } });
  await waitFor(() => expect(result.current.pinStatus).toBe("ready"));
  act(() => result.current.changeManualPins(new Map([["shown", [0, 1]]])));
  expect(parent.postMessage.mock.calls.at(-1)![0]).toMatchObject({
    type: "pin-save",
    store: { pins: [hidden, ["shown", [0, 1]]] },
  });
  respond({ ok: false, error: "write failed" });
  await waitFor(() => expect(result.current.pinStatus).toBe("saveFailed"));
  act(() => result.current.changeManualPins(new Map(), "shown"));
  expect([...result.current.manualPinIds]).toEqual(["hidden"]);
  act(() => result.current.changeManualPins(new Map(), null));
  expect(parent.postMessage.mock.calls.at(-1)![0].store.pins).toEqual([]);
});
