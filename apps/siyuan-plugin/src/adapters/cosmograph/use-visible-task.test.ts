// @vitest-environment jsdom
import { renderHook, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useVisibleTask } from "./use-visible-task";

afterEach(cleanup);

it("cancels the obsolete task and defers an explicit retry while hidden", () => {
  const stop = vi.fn();
  const task = vi.fn(() => stop);
  const hook = renderHook(({ visible, retry }) => useVisibleTask(visible, task, retry), {
    initialProps: { visible: true, retry: 0 },
  });
  hook.rerender({ visible: false, retry: 1 });
  expect(stop).toHaveBeenCalledOnce();
  expect(task).toHaveBeenCalledOnce();
  hook.rerender({ visible: true, retry: 1 });
  expect(task).toHaveBeenCalledTimes(2);
});

it("keeps unchanged work through hide/show and starts only the latest hidden replacement", () => {
  const stop = vi.fn();
  const first = vi.fn(() => stop);
  const skipped = vi.fn(() => stop);
  const latest = vi.fn(() => stop);
  const hook = renderHook(({ visible, task }) => useVisibleTask(visible, task), {
    initialProps: { visible: false, task: first },
  });
  expect(first).not.toHaveBeenCalled();
  hook.rerender({ visible: true, task: first });
  hook.rerender({ visible: false, task: first });
  hook.rerender({ visible: true, task: first });
  expect(first).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();
  hook.rerender({ visible: false, task: skipped });
  expect(stop).toHaveBeenCalledOnce();
  hook.rerender({ visible: false, task: latest });
  expect(latest).not.toHaveBeenCalled();
  hook.rerender({ visible: true, task: latest });
  expect(skipped).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledOnce();
  hook.unmount();
  expect(stop).toHaveBeenCalledTimes(2);
});
