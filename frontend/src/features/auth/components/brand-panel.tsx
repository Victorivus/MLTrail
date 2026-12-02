import { ActivityIcon, MountainIcon, RouteIcon, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Logo } from "@/components/brand/logo";
import { TopoPattern } from "@/components/brand/topo-pattern";
import { formatDistance, formatDuration, formatElevation } from "@/lib/format";

/** A made-up but plausible ultra profile for the illustration (x: 0–600, y: 0–120). */
const PROFILE = (() => {
  const points: [number, number][] = [];
  for (let x = 0; x <= 600; x += 6) {
    const t = x / 600;
    const y =
      70 -
      34 * Math.sin(t * Math.PI * 2.3 + 0.4) -
      16 * Math.sin(t * Math.PI * 6.1 + 1.2) -
      7 * Math.sin(t * Math.PI * 13.7) +
      10 * t;
    points.push([x, Math.max(8, Math.min(112, y))]);
  }
  const line = points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y.toFixed(1)}`).join("");
  return { line, area: `${line}L600 120L0 120Z`, points };
})();

const CHECKPOINTS = [0.18, 0.41, 0.63, 0.86].map((t) => {
  const index = Math.round(t * (PROFILE.points.length - 1));
  return PROFILE.points[index] ?? [0, 0];
});

function ProfileIllustration() {
  return (
    <svg viewBox="0 0 600 120" className="h-28 w-full" aria-hidden preserveAspectRatio="none">
      <defs>
        <linearGradient id="brand-profile-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={PROFILE.area} fill="url(#brand-profile-fill)" className="text-brand-panel-muted" />
      {CHECKPOINTS.map(([x, y]) => (
        <line
          key={x}
          x1={x}
          x2={x}
          y1={y}
          y2={120}
          className="stroke-brand-panel-muted"
          strokeOpacity="0.45"
          strokeDasharray="2 4"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <path
        d={PROFILE.line}
        fill="none"
        className="stroke-brand-panel-accent"
        strokeWidth="2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Feature({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <li className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/8 ring-1 ring-white/10">
        <Icon className="size-4 text-brand-panel-accent" aria-hidden />
      </span>
      <span>{children}</span>
    </li>
  );
}

/** The left half of the login and invite screens (lg and up). */
export function BrandPanel() {
  const { t } = useTranslation(["auth", "common"]);
  return (
    <aside className="relative isolate hidden flex-col justify-between overflow-hidden bg-brand-panel p-10 text-brand-panel-foreground lg:flex xl:p-14">
      <TopoPattern className="absolute inset-0 -z-10 size-full text-brand-panel-muted opacity-[0.16]" />
      <div
        className="absolute inset-x-0 bottom-0 -z-10 h-2/3 bg-gradient-to-t from-brand-panel to-transparent"
        aria-hidden
      />

      <Logo name={t("common:appName")} inverted />

      <div className="max-w-md">
        <h2 className="text-4xl leading-[1.08] font-semibold tracking-tight xl:text-[2.75rem]">
          {t("auth:brand.headline")}
        </h2>
        <p className="mt-5 text-lg leading-relaxed text-brand-panel-muted">
          {t("auth:brand.pitch")}
        </p>
        <ul className="mt-8 space-y-3.5 text-[0.9375rem]">
          <Feature icon={MountainIcon}>{t("auth:brand.featureResults")}</Feature>
          <Feature icon={ActivityIcon}>{t("auth:brand.featureModel")}</Feature>
          <Feature icon={RouteIcon}>{t("auth:brand.featureCourses")}</Feature>
        </ul>
      </div>

      <div aria-hidden>
        <ProfileIllustration />
        <div className="num mt-3 flex justify-between text-xs font-medium text-brand-panel-muted">
          <span>{formatDistance(171.6)}</span>
          <span>{formatElevation(9940, { signed: true })}</span>
          <span>{formatDuration(99_665)}</span>
        </div>
      </div>
    </aside>
  );
}
