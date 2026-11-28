/**
 * Light / dark mode. The choice is a per-browser convenience kept in
 * localStorage; without one the page follows the device's setting. The
 * stylesheet applies `data-theme` on <html> over the device setting.
 */
export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "laundry-theme";

/** Fired on window when the theme is switched, so every toggle updates. */
export const THEME_EVENT = "laundry-theme-change";

/**
 * Runs in <head> before the page draws, so a saved choice never flashes the
 * other theme first. Storage can be unavailable (private windows); then the
 * device setting applies.
 */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The theme showing now: the saved choice, or the device's. */
export function currentTheme(): Theme {
  const chosen = document.documentElement.dataset.theme;

  if (chosen === "light" || chosen === "dark") return chosen;

  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** Shows `theme` and remembers it for this browser. */
export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;

  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Not saved, but still switched for this visit.
  }

  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Calls `onChange` when the theme is switched or the device setting changes. */
export function subscribeTheme(onChange: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", onChange);
  window.addEventListener(THEME_EVENT, onChange);

  return () => {
    media.removeEventListener("change", onChange);
    window.removeEventListener(THEME_EVENT, onChange);
  };
}
