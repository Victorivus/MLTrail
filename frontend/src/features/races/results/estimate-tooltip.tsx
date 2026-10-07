import type { Ref } from "react";
import { useTranslation } from "react-i18next";

/** The shared tooltip for estimated cells; positioned by useEstimateTooltip. */
export function EstimateTooltip({ ref }: { ref: Ref<HTMLDivElement> }) {
  const { t } = useTranslation("races");
  return (
    <div
      ref={ref}
      hidden
      role="tooltip"
      className="pointer-events-none fixed z-50 max-w-64 rounded-md border bg-popover px-3 py-2 text-xs leading-relaxed text-popover-foreground shadow-md"
    >
      <p className="font-semibold">{t("table.estimatedTitle")}</p>
      <p className="text-muted-foreground">{t("table.estimatedBody")}</p>
    </div>
  );
}
