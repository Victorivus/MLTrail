// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** WCAG 2.2 contrast checks for the design tokens in globals.css, both themes. */

const css = readFileSync(resolve(import.meta.dirname, "globals.css"), "utf8");

function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("}", start));
  return new Map(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1] ?? "", m[2] ?? ""]),
  );
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const TEXT = 4.5;
const NON_TEXT = 3;

// [foreground, background, minimum ratio]
const pairs: [string, string, number][] = [
  ["foreground", "background", TEXT],
  ["card-foreground", "card", TEXT],
  ["popover-foreground", "popover", TEXT],
  ["muted-foreground", "background", TEXT],
  ["muted-foreground", "card", TEXT],
  ["muted-foreground", "muted", TEXT],
  ["muted-foreground", "subtle", TEXT],
  ["primary-foreground", "primary", TEXT],
  ["primary-foreground", "primary-hover", TEXT],
  ["primary", "background", TEXT],
  ["primary", "card", TEXT],
  ["primary-soft-foreground", "primary-soft", TEXT],
  ["secondary-foreground", "secondary", TEXT],
  ["accent-foreground", "accent", TEXT],
  ["terracotta", "background", TEXT],
  ["terracotta", "card", TEXT],
  ["terracotta-foreground", "terracotta", TEXT],
  ["terracotta-soft-foreground", "terracotta-soft", TEXT],
  ["destructive", "background", TEXT],
  ["destructive", "card", TEXT],
  ["destructive", "destructive-soft", TEXT],
  ["destructive-foreground", "destructive", TEXT],
  ["brand-panel-foreground", "brand-panel", TEXT],
  ["brand-panel-muted", "brand-panel", TEXT],
  ["brand-panel-accent", "brand-panel", TEXT],
  ["ring", "background", NON_TEXT],
  ["ring", "card", NON_TEXT],
  ["input", "card", NON_TEXT],
  ["input", "background", NON_TEXT],
];

describe.each([
  ["light", ":root"],
  ["dark", ".dark"],
])("%s theme", (_name, selector) => {
  const theme = tokens(selector);

  it.each(pairs)("%s on %s meets %s:1", (fg, bg, min) => {
    const a = theme.get(fg);
    const b = theme.get(bg);
    expect(a, `--${fg} missing`).toBeDefined();
    expect(b, `--${bg} missing`).toBeDefined();
    expect(contrast(a ?? "", b ?? "")).toBeGreaterThanOrEqual(min);
  });
});
