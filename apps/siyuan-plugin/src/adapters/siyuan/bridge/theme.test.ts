// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { subscribeHostTheme } from "./theme";

it("inherits UI roles, refreshes after stylesheet load and releases the host on frame removal", async () => {
  const frame = document.createElement("iframe");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  document.head.append(link);
  document.body.append(frame);
  const target = frame.contentWindow!;
  const root = target.document.documentElement;
  const publish = vi.fn();
  document.documentElement.dataset.themeMode = "light";
  document.body.style.setProperty("--b3-theme-primary", "#426bbc");
  document.body.style.setProperty("--not-a-theme-role", "private");
  const stop = subscribeHostTheme(target, publish);
  try {
    expect(root.style.getPropertyValue("--b3-theme-primary")).toBe("#426bbc");
    expect(root.style.getPropertyValue("--not-a-theme-role")).toBe("");
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ mode: "light" }));

    document.documentElement.dataset.themeMode = "dark";
    await Promise.resolve();
    expect(root.classList.contains("dark")).toBe(true);
    document.body.style.setProperty("--b3-theme-primary", "#5074c0");
    target.document.body.style.backgroundColor = "#1e1e1e";
    link.dispatchEvent(new Event("load"));
    expect(root.style.getPropertyValue("--b3-theme-primary")).toBe("#5074c0");
    expect(publish).toHaveBeenLastCalledWith({ mode: "dark", background: "rgb(30, 30, 30)" });
    link.dispatchEvent(new Event("load"));
    expect(publish).toHaveBeenCalledTimes(3);

    target.dispatchEvent(new Event("pagehide"));
    document.documentElement.dataset.themeMode = "light";
    await Promise.resolve();
    link.dispatchEvent(new Event("load"));
    expect(publish).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    frame.remove();
    link.remove();
    document.body.style.removeProperty("--b3-theme-primary");
    document.body.style.removeProperty("--not-a-theme-role");
    delete document.documentElement.dataset.themeMode;
  }
});
