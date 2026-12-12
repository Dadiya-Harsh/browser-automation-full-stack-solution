export const DARK_THEME_CLASS = "t-dark";
const DARK_QUERY = "(prefers-color-scheme: dark)";

// Dark mode is a token swap: the class on the root redefines the CSS variables in tokens.css.
export function applyTheme(win: Window = window): void {
  if (typeof win.matchMedia !== "function") {
    return;
  }
  const media = win.matchMedia(DARK_QUERY);
  const root = win.document.documentElement;
  root.classList.toggle(DARK_THEME_CLASS, media.matches);
  media.addEventListener("change", (event) => {
    root.classList.toggle(DARK_THEME_CLASS, event.matches);
  });
}
