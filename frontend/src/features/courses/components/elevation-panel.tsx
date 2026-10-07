import { LoaderCircleIcon, SatelliteIcon, SmartphoneIcon, TriangleAlertIcon } from "lucide-react";
import { RadioGroup, Slider } from "radix-ui";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatElevation } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useEditor } from "../editor/context";
import { SMOOTHING_MAX_M, SMOOTHING_MIN_M, type ElevationSource } from "../lib/profile";

function percent(value: number): string {
  return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(
    value,
  );
}

/** Elevation source (terrain model or GPX) and smoothing, with D+/D- for both sources. */
export function ElevationPanel() {
  const { t } = useTranslation("courses");
  const { course, source, setSource, smoothing, setSmoothing, totals, totalsEstimated } =
    useEditor();
  const id = useId();
  const demStatus = course.dem_status;
  const demDisabled = demStatus !== "ready";

  const options: { value: ElevationSource; icon: typeof SatelliteIcon; hint: string }[] = [
    { value: "dem", icon: SatelliteIcon, hint: t("elevation.demHint") },
    { value: "gpx", icon: SmartphoneIcon, hint: t("elevation.gpxHint") },
  ];

  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle>{t("elevation.title")}</CardTitle>
        <CardDescription>{t("elevation.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <RadioGroup.Root
          value={source}
          onValueChange={(value) => {
            if (value === "dem" || value === "gpx") setSource(value);
          }}
          aria-label={t("elevation.source")}
          className="grid gap-2"
        >
          {options.map(({ value, icon: Icon, hint }) => {
            const disabled = value === "dem" && demDisabled;
            const total = totals[value];
            return (
              <RadioGroup.Item
                key={value}
                value={value}
                disabled={disabled}
                aria-describedby={`${id}-${value}`}
                className={cn(
                  "group flex w-full items-start gap-3 rounded-lg border bg-card px-3 py-2.5 text-left transition-colors",
                  "hover:bg-subtle data-[state=checked]:border-primary data-[state=checked]:bg-primary-soft/50",
                  "disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-card",
                )}
              >
                <span
                  className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-input group-data-[state=checked]:border-primary"
                  aria-hidden
                >
                  <RadioGroup.Indicator className="size-2 rounded-full bg-primary" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                    {value === "dem" ? t("elevation.dem") : t("elevation.gpx")}
                  </span>
                  <span
                    id={`${id}-${value}`}
                    className="mt-0.5 block text-xs leading-relaxed text-muted-foreground"
                  >
                    {hint}
                  </span>
                  <span className="num mt-1.5 block text-[0.8125rem] font-medium">
                    {value === "dem" && demStatus === "pending" ? (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <LoaderCircleIcon
                          className="size-3.5 animate-spin motion-reduce:animate-none"
                          aria-hidden
                        />
                        {t("dem.pending")}
                      </span>
                    ) : total ? (
                      <>
                        {totalsEstimated ? <span aria-hidden>≈ </span> : null}
                        {t("elevation.gainLoss", {
                          gain: formatElevation(total.gain_m),
                          loss: formatElevation(total.loss_m),
                        })}
                      </>
                    ) : (
                      <span className="text-muted-foreground">{t("elevation.noElevation")}</span>
                    )}
                  </span>
                </span>
              </RadioGroup.Item>
            );
          })}
        </RadioGroup.Root>

        {demStatus === "pending" ? (
          <p
            className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"
            aria-live="polite"
          >
            <LoaderCircleIcon
              className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden
            />
            {t("elevation.demPending")}
          </p>
        ) : demStatus === "unavailable" ? (
          <p className="flex items-start gap-2 text-xs leading-relaxed text-terracotta-soft-foreground">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t("elevation.demUnavailable", {
              coverage:
                course.dem_coverage !== null
                  ? t("elevation.coverage", { value: percent(course.dem_coverage) })
                  : "",
            })}
          </p>
        ) : null}

        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <label id={`${id}-smoothing`} className="text-sm font-medium">
              {t("elevation.smoothing")}
            </label>
            <span className="num text-sm font-semibold">
              {t("elevation.smoothingValue", { value: smoothing })}
            </span>
          </div>
          <Slider.Root
            value={[smoothing]}
            min={SMOOTHING_MIN_M}
            max={SMOOTHING_MAX_M}
            step={1}
            onValueChange={([value]) => {
              if (value !== undefined) setSmoothing(value);
            }}
            className="relative flex h-5 w-full touch-none items-center select-none"
          >
            <Slider.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-muted">
              <Slider.Range className="absolute h-full bg-primary" />
            </Slider.Track>
            <Slider.Thumb
              aria-labelledby={`${id}-smoothing`}
              aria-describedby={`${id}-smoothing-hint`}
              aria-valuetext={t("elevation.smoothingValue", { value: smoothing })}
              className="block size-5 rounded-full border-2 border-primary bg-card shadow-sm transition-transform hover:scale-110 focus-visible:ring-4 focus-visible:ring-ring/25 focus-visible:outline-none"
            />
          </Slider.Root>
          <p id={`${id}-smoothing-hint`} className="text-xs leading-relaxed text-muted-foreground">
            {t("elevation.smoothingHint")}
            {totalsEstimated ? <> {t("elevation.estimated")}.</> : null}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
