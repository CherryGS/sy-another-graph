import { describe, expect, it, vi } from "vitest";
import { PIN_STORAGE_FILE, PinStorage } from "./preset-storage";
import { readPinStore } from "../../../modules/layout/manual-pins";

describe("workspace pins", () => {
  it.each([
    { version: 2, pins: [] },
    {
      version: 1,
      pins: [
        ["a", [0, 1]],
        ["a", [0, 1]],
      ],
    },
    {
      version: 1,
      pins: [
        ["a", [0, 1]],
        ["bad", [1, NaN]],
      ],
    },
    { version: 1, pins: [["a", [1, 2]]] },
    { version: 1, pins: [["a", [0]]] },
  ])("rejects malformed pin files as a whole", (input) => expect(readPinStore(input)).toBeNull());

  it("verifies the independent file on load and before every write, including after a failed read", async () => {
    const valid = {
      version: 1,
      pins: [
        ["a", [0.2, 0.3]],
        ["hidden", [0.4, 0.5, 0.6]],
      ],
    };
    let disk: unknown = { version: 1, pins: [["bad", [null, 0]]] };
    const port = { loadData: vi.fn(async () => valid), saveData: vi.fn(async () => ({ code: 0 })) };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(disk)));
    const origin = "https://example.org";
    let reply: (value: unknown) => void;
    const source = { postMessage: (response: unknown) => reply(response) };
    const storage = new PinStorage(
      port,
      (event) => event.source === (source as unknown as Window),
      origin,
      fetcher,
    );
    function send(type: string, store?: unknown) {
      return new Promise((resolve) => {
        reply = resolve;
        storage.handle({
          source,
          origin,
          data: { type, request: "pins", channel: "sy-another-graph", store },
        } as unknown as MessageEvent);
      });
    }
    expect(await send("pin-load")).toMatchObject({
      ok: false,
      type: "pin-response",
      error: { code: "pins.loadFailed" },
    });
    disk = valid;
    expect(await send("pin-save", valid)).toMatchObject({ ok: false });
    expect(await send("pin-load")).toMatchObject({ ok: true, store: valid });
    expect(port.loadData).toHaveBeenCalledWith(PIN_STORAGE_FILE);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/file/getFile",
      expect.objectContaining({
        body: JSON.stringify({ path: "/data/storage/petal/sy-another-graph/manual-pins.json" }),
      }),
    );
    disk = { version: 2, pins: [] };
    expect(await send("pin-save", valid)).toMatchObject({
      ok: false,
      error: { code: "pins.saveFailed" },
    });
    expect(port.saveData).not.toHaveBeenCalled();
    disk = { version: 1, pins: [["other-window", [0, 1]]] };
    expect(await send("pin-save", valid)).toMatchObject({ ok: false });
    expect(port.saveData).not.toHaveBeenCalled();
    const updated = { version: 1, pins: [["other-window", [0.2, 0.3]]] };
    const reload = send("pin-load");
    expect(await reload).toMatchObject({ ok: true, store: disk });
    expect(await send("pin-save", updated)).toMatchObject({ ok: true });
    expect(port.saveData).toHaveBeenCalledWith(PIN_STORAGE_FILE, updated);
    storage.dispose();
  });
});
