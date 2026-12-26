import { createContext } from "react";

export type WorkbenchTheme = {
  mode: "light" | "dark";
  background: string;
};

export const ThemeContext = createContext<WorkbenchTheme | null>(null);
