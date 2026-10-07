import { cn } from "@/lib/utils";

/**
 * Decorative topographic contour lines, generated (not shipped as an image)
 * so they stay crisp, tiny and themeable through `currentColor`.
 */
interface Peak {
  cx: number;
  cy: number;
  rings: number;
  spacing: number;
  seed: number;
  stretch: number;
}

const PEAKS: Peak[] = [
  { cx: 520, cy: 170, rings: 13, spacing: 26, seed: 1.3, stretch: 1.35 },
  { cx: 120, cy: 560, rings: 10, spacing: 30, seed: 4.1, stretch: 1.15 },
];

function contour({ cx, cy, seed, stretch }: Peak, radius: number): string {
  const points = 72;
  let d = "";
  for (let k = 0; k <= points; k++) {
    const a = (k / points) * Math.PI * 2;
    const wobble =
      1 +
      0.13 * Math.sin(3 * a + seed) +
      0.07 * Math.sin(5 * a + seed * 1.7) +
      0.035 * Math.sin(9 * a + seed * 0.4 + radius / 40);
    const r = radius * wobble;
    const x = cx + r * Math.cos(a) * stretch;
    const y = cy + r * Math.sin(a);
    d += `${k === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return `${d}Z`;
}

const PATHS = PEAKS.flatMap((peak) =>
  Array.from({ length: peak.rings }, (_, i) => ({
    d: contour(peak, 14 + i * peak.spacing),
    index: i === peak.rings - 1 ? 0 : i % 4 === 0 ? 1 : 2,
  })),
);

export function TopoPattern({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 700 700"
      preserveAspectRatio="xMidYMid slice"
      className={cn("pointer-events-none", className)}
      fill="none"
      stroke="currentColor"
    >
      {PATHS.map(({ d, index }, i) => (
        <path
          key={i}
          d={d}
          strokeWidth={index === 1 ? 1.4 : 0.8}
          opacity={index === 1 ? 0.9 : 0.55}
        />
      ))}
    </svg>
  );
}
