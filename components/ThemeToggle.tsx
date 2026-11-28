"use client";

import { useSyncExternalStore } from "react";
import { currentTheme, setTheme, subscribeTheme } from "@/lib/laundry/theme";
import { MoonIcon, SunIcon } from "./icons";

/** A round button that switches between light and dark mode. It shows the mode it switches to. */
export function ThemeToggle() {
  // The server can't know the theme; it renders light and the browser corrects it right away.
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "light" as const);
  const next = theme === "dark" ? "light" : "dark";

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={next === "dark" ? "다크 모드로 전환" : "라이트 모드로 전환"}
      title={next === "dark" ? "다크 모드" : "라이트 모드"}
      onClick={() => setTheme(next)}
    >
      {next === "dark" ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}
