/**
 * Chart colours: the chrome comes from the CSS design tokens (so light and
 * dark themes follow globals.css); compared runners use a colour-blind-safe
 * categorical palette (Okabe–Ito, lightened for dark backgrounds) and also
 * differ by dash pattern, so colour is never the only cue.
 */
import type { ResolvedTheme } from "@/lib/theme/theme";

export interface ChartTokens {
  foreground: string;
  muted: string;
  border: string;
  card: string;
  primary: string;
  accent: string;
}

const FALLBACK: ChartTokens = {
  foreground: "#1c1917",
  muted: "#57534e",
  border: "#e2dfd8",
  card: "#ffffff",
  primary: "#1f5135",
  accent: "#a8461f",
};

/** Reads the current theme's tokens from :root (call again after a theme change). */
export function readChartTokens(): ChartTokens {
  if (typeof document === "undefined") return FALLBACK;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    foreground: read("--foreground", FALLBACK.foreground),
    muted: read("--muted-foreground", FALLBACK.muted),
    border: read("--border", FALLBACK.border),
    card: read("--card", FALLBACK.card),
    primary: read("--primary", FALLBACK.primary),
    accent: read("--terracotta", FALLBACK.accent),
  };
}

const RUNNER_COLORS: Record<ResolvedTheme, readonly string[]> = {
  light: ["#0072b2", "#d55e00", "#cc79a7", "#b07d00", "#3d8fc4"],
  dark: ["#6cb8f0", "#f08c4a", "#e39bc9", "#f2c14e", "#a7d8f7"],
};

/** Dash patterns, in the same order as the colours: solid, dash, dot, dash-dot, long dash. */
export const RUNNER_DASHES: readonly (number[] | "solid")[] = [
  "solid",
  [8, 4],
  [2, 3],
  [9, 3, 2, 3],
  [16, 5],
];

/** SVG `stroke-dasharray` equivalents of RUNNER_DASHES, for the HTML legend. */
export const RUNNER_DASHARRAYS: readonly string[] = ["", "8 4", "2 3", "9 3 2 3", "16 5"];

export function runnerColor(theme: ResolvedTheme, index: number): string {
  const palette = RUNNER_COLORS[theme];
  return palette[index % palette.length] ?? palette[0] ?? "#0072b2";
}

/** `#rrggbb` + alpha → rgba(), for translucent bands. */
export function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match?.[1]) return hex;
  const value = Number.parseInt(match[1], 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}
