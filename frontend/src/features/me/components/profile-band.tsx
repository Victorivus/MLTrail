import { PlusIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import type { MyResult } from "@/lib/api/schema";
import { formatCount, formatDistance, formatElevation } from "@/lib/format";

import { profileTotals, skyline } from "../profile";

interface Stat {
  key: string;
  value: string;
  unit?: string;
  label: string;
  sub?: string;
}

function useStats(items: readonly MyResult[]): Stat[] {
  const { t } = useTranslation("me");
  const totals = profileTotals(items);
  const stats: Stat[] = [
    {
      key: "climbed",
      value: formatElevation(totals.climbedM),
      unit: t("results.stats.climbedUnit"),
      label: t("results.stats.climbed"),
      sub: t("results.stats.everests", { count: Number(totals.everests.toFixed(1)) }),
    },
    {
      key: "raced",
      value: formatDistance(totals.km, { fractionDigits: 0 }),
      label: t("results.stats.raced"),
    },
    {
      key: "feet",
      value: t("results.stats.onFeetValue", {
        days: Math.floor(totals.hoursOnFeet / 24),
        hours: totals.hoursOnFeet % 24,
      }),
      label: t("results.stats.onFeet"),
      sub: t("results.stats.hours", { count: totals.hoursOnFeet }),
    },
  ];
  if (totals.best) {
    stats.push({
      key: "best",
      value: t("results.stats.bestValue", { pct: totals.best.top }),
      label: t("results.stats.best", { race: totals.best.item.race_name }),
      sub: t("results.stats.behind", {
        count: totals.behind,
        formatted: formatCount(totals.behind),
      }),
    });
  }
  return stats;
}

function Skyline({ items }: { items: readonly MyResult[] }) {
  const { t } = useTranslation("me");
  const peaks = skyline(items);
  if (peaks.length === 0) return null;
  return (
    <div className="relative mt-2 h-44 sm:h-52" role="img" aria-label={t("results.skyline")}>
      <svg
        viewBox="0 0 1000 200"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        aria-hidden
      >
        {peaks.map((peak) => (
          <polygon
            key={`s${peak.resultId}`}
            points={peak.shoulder}
            className="fill-moss-3"
            opacity={0.7}
          />
        ))}
        {peaks.map((peak, i) => (
          <polygon
            key={peak.resultId}
            points={peak.points}
            className={i % 2 ? "fill-moss" : "fill-moss-2"}
          />
        ))}
      </svg>
      {peaks.map((peak) => (
        <span
          key={peak.resultId}
          aria-hidden
          className="absolute hidden max-w-32 -translate-x-1/2 truncate text-center text-xs leading-tight text-lichen md:block"
          style={{ left: `${peak.leftPct}%`, bottom: `${peak.heightPct + 3}%` }}
        >
          <span className="block truncate font-semibold text-snow">{peak.label}</span>
          {peak.year}
        </span>
      ))}
    </div>
  );
}

/** The alpine header: name, the add button, headline totals and the skyline of races. */
export function ProfileBand({
  name,
  items,
  onAdd,
}: {
  name: string;
  items: readonly MyResult[];
  onAdd: () => void;
}) {
  const { t } = useTranslation("me");
  const stats = useStats(items);
  const hasFinishes = profileTotals(items).finishes > 0;
  return (
    <section className="overflow-hidden rounded-2xl bg-linear-to-b from-forest to-forest-2 text-snow">
      <div className="flex flex-col gap-7 px-5 pt-8 sm:px-8 sm:pt-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="font-display text-4xl leading-none font-extrabold tracking-tight text-balance sm:text-6xl">
            {name}
          </h1>
          <Button
            type="button"
            size="lg"
            onClick={onAdd}
            className="rounded-full bg-snow text-forest hover:bg-glow"
          >
            <PlusIcon aria-hidden />
            {t("results.add")}
          </Button>
        </div>
        {hasFinishes ? (
          <dl
            aria-label={t("results.stats.label")}
            className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4"
          >
            {stats.map((stat) => (
              <div key={stat.key} className="min-w-0">
                <dt className="sr-only">{stat.label}</dt>
                <dd className="font-display text-3xl leading-none font-bold tracking-tight whitespace-nowrap sm:text-[2.75rem]">
                  <span className="num">{stat.value}</span>
                  {stat.unit ? (
                    <span className="ml-1.5 text-lg font-semibold text-glow sm:text-xl">
                      {stat.unit}
                    </span>
                  ) : null}
                </dd>
                <dd className="mt-1.5 text-[0.9375rem]" aria-hidden>
                  {stat.label}
                </dd>
                {stat.sub ? <dd className="num text-[0.8125rem] text-lichen">{stat.sub}</dd> : null}
              </div>
            ))}
          </dl>
        ) : null}
        <Skyline items={items} />
      </div>
      {hasFinishes ? null : <div className="h-8" />}
    </section>
  );
}
