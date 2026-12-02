import { useMemo, useSyncExternalStore } from "react";

/**
 * The course visualisation palette, read from the `--course-viz-*` tokens in
 * course-viz.css for the active theme. Canvas libraries (MapLibre, ECharts)
 * can't use CSS variables, so they get resolved hex values; the fallbacks are
 * the light theme, for environments without styles (tests).
 */
export interface VizColors {
  grades: string[];
  casing: string;
  line: string;
  lineAlt: string;
  segA: string;
  segB: string;
  split: string;
  waypoint: string;
  cursor: string;
  axis: string;
  grid: string;
  cumulative: string;
  surface: string;
}

const LIGHT: VizColors = {
  grades: ["#f3d35b", "#f2a33a", "#e36a2c", "#c33b3b", "#8e2556", "#4f1a5a"],
  casing: "#1c1917",
  line: "#1f3a2b",
  lineAlt: "#78716c",
  segA: "#2f7a52",
  segB: "#9ab8a6",
  split: "#a8461f",
  waypoint: "#1c1917",
  cursor: "#1c1917",
  axis: "#57534e",
  grid: "#e2dfd8",
  cumulative: "#1f5135",
  surface: "#ffffff",
};

export function readVizColors(element: Element = document.documentElement): VizColors {
  const style = getComputedStyle(element);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(`--course-viz-${name}`).trim() || fallback;
  return {
    grades: LIGHT.grades.map((fallback, i) => read(`grade-${i}`, fallback)),
    casing: read("casing", LIGHT.casing),
    line: read("line", LIGHT.line),
    lineAlt: read("line-alt", LIGHT.lineAlt),
    segA: read("seg-a", LIGHT.segA),
    segB: read("seg-b", LIGHT.segB),
    split: read("split", LIGHT.split),
    waypoint: read("waypoint", LIGHT.waypoint),
    cursor: read("cursor", LIGHT.cursor),
    axis: read("axis", LIGHT.axis),
    grid: read("grid", LIGHT.grid),
    cumulative: read("cumulative", LIGHT.cumulative),
    surface: read("surface", LIGHT.surface),
  };
}

function subscribeToTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => {
    observer.disconnect();
  };
}

function appliedTheme(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/**
 * Re-read whenever the theme class on <html> changes. Watching the class (not
 * the theme context) matters: the provider applies it in an effect, after
 * its children have rendered.
 */
export function useVizColors(): { colors: VizColors; theme: "light" | "dark" } {
  const theme = useSyncExternalStore(subscribeToTheme, appliedTheme, () => "light" as const);
  // The theme is what changes the computed style, so it is the memo's real input.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const colors = useMemo(() => readVizColors(), [theme]);
  return { colors, theme };
}

/** `#rrggbb` (or `#rgb`) with an alpha, as rgba() for canvas libraries. */
export function withAlpha(hex: string, alpha: number): string {
  let value = hex.replace("#", "");
  if (value.length === 3) value = value.replace(/./g, "$&$&");
  const n = Number.parseInt(value, 16);
  if (value.length !== 6 || Number.isNaN(n)) return hex;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
