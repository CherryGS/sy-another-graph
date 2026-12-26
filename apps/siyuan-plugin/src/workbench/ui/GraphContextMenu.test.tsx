// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphContextMenu } from "./GraphContextMenu";
import { t } from "../../shared/i18n/runtime";
afterEach(cleanup);
it.each([true, false])("offers a force-only pin action for pinned=%s", async (pinned) => {
  const user = userEvent.setup();
  const target = { id: "node", label: "A", x: 10, y: 10, pin: vi.fn() };
  const onUnpin = vi.fn();
  const { rerender } = render(
    <GraphContextMenu target={target} onClose={vi.fn()} pinned={pinned} />,
  );
  await screen.findByRole("menuitem", { name: t("graph.copyNodeId") });
  const name = pinned ? t("pins.unpin") : t("pins.pin");
  expect(screen.queryByRole("menuitem", { name })).toBeNull();
  rerender(
    <GraphContextMenu target={target} onClose={vi.fn()} pinned={pinned} onUnpin={onUnpin} />,
  );
  await user.click(await screen.findByRole("menuitem", { name }));
  expect(onUnpin).toHaveBeenCalledTimes(pinned ? 1 : 0);
  expect(target.pin).toHaveBeenCalledTimes(pinned ? 0 : 1);
});
