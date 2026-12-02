import { useTranslation } from "react-i18next";

import { GRADE_CLASSES } from "../lib/gradient";
import { useVizColors } from "../lib/viz-colors";

/** The gradient classes with their colours and labels, for the map and the profile strip. */
export function GradeLegend({ className }: { className?: string }) {
  const { t } = useTranslation("courses");
  const { colors } = useVizColors();
  return (
    <div className={className}>
      <p className="sr-only">{t("map.legendLabel")}</p>
      <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label={t("map.legend")}>
        {Array.from({ length: GRADE_CLASSES }, (_, i) => (
          <li
            key={i}
            className="num flex items-center gap-1.5 text-[0.75rem] text-muted-foreground"
          >
            <span
              className="h-2 w-4 rounded-full"
              style={{ background: colors.grades[i] }}
              aria-hidden
            />
            {t(`grade.${i}` as "grade.0")}
          </li>
        ))}
      </ul>
    </div>
  );
}
