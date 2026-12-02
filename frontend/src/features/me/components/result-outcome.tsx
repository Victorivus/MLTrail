import { useTranslation } from "react-i18next";

import type { ResultStatus } from "@/lib/api/schema";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ResultOutcomeProps {
  status: ResultStatus;
  finishSeconds: number | null;
  position: number | null;
  className?: string;
}

/** Finish time (or DNF/DNS/DSQ) over the position, right-aligned in tabular figures. */
export function ResultOutcome({ status, finishSeconds, position, className }: ResultOutcomeProps) {
  const { t } = useTranslation("me");
  const finished = status === "finished" && finishSeconds !== null;
  return (
    <div className={cn("num text-right leading-tight", className)}>
      <p className={cn("text-sm font-semibold", !finished && "text-muted-foreground")}>
        {finished ? formatDuration(finishSeconds) : t(`status.${status}`)}
      </p>
      {position !== null ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("position", { position })}</p>
      ) : null}
    </div>
  );
}
