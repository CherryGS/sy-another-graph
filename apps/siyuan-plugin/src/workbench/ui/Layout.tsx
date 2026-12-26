import { useEffect, useLayoutEffect, useState } from "react";
import { ThemeContext, type WorkbenchTheme } from "@/shared/ui/theme";
import { subscribeHostTheme } from "../../adapters/siyuan/bridge/theme";
import { Outlet } from "@tanstack/react-router";
import { toast } from "sonner";
import { Toaster } from "@/shared/ui/sonner";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { ExplorePage } from "./ExplorePage";
import { useHostVisibility } from "../../adapters/siyuan/bridge/host-visibility";
import { useWorkbench } from "../model/state";

export function Layout() {
  const state = useWorkbench();
  const hostActive = useHostVisibility();
  const [theme, setTheme] = useState<WorkbenchTheme | null>(null);
  useLayoutEffect(() => subscribeHostTheme(window, setTheme), []);
  useEffect(() => {
    if (state.toast) toast(state.toast, { id: "atlas-status" });
  }, [state.toast]);
  return (
    <ThemeContext.Provider value={theme}>
      <TooltipProvider>
        <div
          className="workbench flex size-full min-w-0 flex-col bg-background text-foreground"
          data-host-active={hostActive}
          data-snapshot={state.data?.loadedAt}
        >
          <main className="main-content relative min-h-0 min-w-0 flex-1">
            <ExplorePage active={hostActive} />
            <Outlet />
          </main>
          <Toaster theme={theme?.mode} closeButton />
        </div>
      </TooltipProvider>
    </ThemeContext.Provider>
  );
}
