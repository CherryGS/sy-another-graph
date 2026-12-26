// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { t } from "../../../shared/i18n/runtime";
import type { WorkbenchState } from "../../model/state";
import { DEFAULT_GRAPH_SETTINGS } from "../../presentation/settings";
import { SettingsPanel } from "./SettingsPanel";
import { GraphLegend } from "../GraphLegend";

afterEach(cleanup);
const nodes = [
  {
    id: "a",
    index: 0,
    notebook: "one",
    path: "/root/branch.sy",
    humanPath: "/Root/Branch",
    label: "Branch",
    color: "#aabbcc",
    degree: 0,
  },
];

it("edits type colors and link weighting without changing the size metric", async () => {
  const user = userEvent.setup();
  const setGraphSettings = vi.fn();
  const state = {
    view: { nodes },
    colorBy: "type",
    graphSettings: DEFAULT_GRAPH_SETTINGS,
    pointSize: 4,
    showLabels: true,
    showLinks: true,
    setGraphSettings,
  } as unknown as WorkbenchState;
  render(<SettingsPanel state={state} />);
  await user.click(screen.getByRole("button", { name: t("text.graphSettings") }));
  expect(await screen.findByText(t("settings.neighbors"))).toBeTruthy();
  await user.click(screen.getByText(t("settings.typeColors")));
  fireEvent.change(screen.getByLabelText(t("text.document")), { target: { value: "#123456" } });
  expect(setGraphSettings).toHaveBeenCalledWith({ typeColors: { d: "#123456" } });
  await user.click(screen.getByRole("switch", { name: t("settings.weightWidths") }));
  expect(setGraphSettings).toHaveBeenCalledWith({ weightWidths: false });
});

it("lists the active branch alongside the type counts", async () => {
  const user = userEvent.setup();
  render(
    <GraphLegend nodes={nodes} colorBy="branch" notebookNames={{ one: "Book" }} typeColors={{}} />,
  );
  await user.click(screen.getByRole("button", { name: t("text.legend") }));
  expect(await screen.findByText("Book / Root/Branch")).toBeTruthy();
  expect(screen.getByText(t("text.document"))).toBeTruthy();
});
