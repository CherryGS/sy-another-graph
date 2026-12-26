// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, it, vi, expect } from "vitest";
import { useManualPins } from "./use-manual-pins";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function embeddedPins() {
  const parent = { postMessage: vi.fn() };
  vi.stubGlobal("parent", parent);
  const { result } = renderHook(useManualPins);
  function respond(response: object, index = -1) {
    const { request } = parent.postMessage.mock.calls.at(index)![0];
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: parent as unknown as Window,
        data: { channel: "sy-another-graph", type: "pin-response", request, ...response },
      }),
    );
  }
  return { parent, result, respond };
}

it("retries reads, retains unsaved changes on reload failure and resumes saving after reload", async () => {
  const { parent, result, respond } = embeddedPins();
  const failed = { ok: false, error: "storage failed" };
  const saved = { ok: true, store: { version: 1, pins: [["remote", [0, 1]]] } };
  await act(async () => respond(failed));
  expect(result.current.pinStatus).toBe("loadFailed");
  act(() => result.current.reloadPins());
  await act(async () => respond(saved));
  act(() => result.current.changeManualPins(new Map(), null));
  act(() => result.current.changeManualPins(new Map([["local", [0, 1]]])));
  await act(async () => respond(failed));
  expect(result.current.pinStatus).toBe("saveFailed");
  const previous = result.current;
  act(() => {
    previous.reloadPins();
    previous.reloadPins();
    previous.changeManualPins(new Map(), null);
  });
  expect(parent.postMessage).toHaveBeenCalledTimes(5);
  await act(async () => respond(saved, -3));
  expect(result.current.pinStatus).toBe("loading");
  await act(async () => respond(failed));
  expect(result.current.pinStatus).toBe("reloadFailed");
  expect([...result.current.manualPinIds]).toEqual(["local"]);
  act(() => result.current.reloadPins());
  await act(async () => respond(saved));
  expect([...result.current.manualPinIds]).toEqual(["remote"]);
  act(() => result.current.changeManualPins(new Map([["next", [1, 1]]])));
  expect(parent.postMessage.mock.calls.at(-1)![0].store.pins).toEqual([
    ["remote", [0, 1]],
    ["next", [1, 1]],
  ]);
  await act(async () => respond(saved));
  expect(result.current.pinStatus).toBe("ready");
});

it("keeps absent pins across moves until explicit release and exposes failed saves", async () => {
  const { parent, result, respond } = embeddedPins();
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
