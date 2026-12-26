// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { t } from "../../shared/i18n/runtime";
import { PinRecovery } from "./PinRecovery";

afterEach(cleanup);

it("retries initial reads directly but requires confirmation on every destructive reload", async () => {
  const user = userEvent.setup();
  const reloadPins = vi.fn();
  const { rerender } = render(<PinRecovery pinStatus="loadFailed" reloadPins={reloadPins} />);
  await user.click(screen.getByRole("button", { name: t("pins.retry") }));
  expect(reloadPins).toHaveBeenCalledOnce();
  for (const status of ["saveFailed", "reloadFailed"] as const) {
    reloadPins.mockClear();
    rerender(<PinRecovery pinStatus={status} reloadPins={reloadPins} />);
    await user.click(screen.getByRole("button", { name: t("pins.reload") }));
    await user.click(screen.getByRole("button", { name: t("text.cancel") }));
    expect(reloadPins).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: t("pins.reload") }));
    await user.click(screen.getByRole("button", { name: t("pins.confirmReload") }));
    expect(reloadPins).toHaveBeenCalledOnce();
    rerender(<PinRecovery pinStatus="loading" reloadPins={reloadPins} />);
  }
});
