import { useTranslation } from "react-i18next";

import type { ResultStatus } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

const tones: Record<ResultStatus, string> = {
  finished: "bg-primary-soft text-primary-soft-foreground",
  dnf: "bg-muted text-muted-foreground ring-1 ring-border",
  dns: "bg-transparent text-muted-foreground ring-1 ring-border",
  dsq: "bg-destructive-soft text-destructive",
  unknown: "bg-muted text-muted-foreground",
};

/** DNF / DNS / DSQ as a small label, with the full wording for assistive tech. */
export function StatusBadge({
  status,
  compact = false,
}: {
  status: ResultStatus;
  compact?: boolean;
}) {
  const { t } = useTranslation("races");
  return (
    <span
      title={t(`status.long.${status}`)}
      className={cn(
        "inline-flex items-center rounded px-1.5 py-px text-[0.6875rem] font-semibold tracking-wide",
        compact && "px-1",
        tones[status],
      )}
    >
      <span aria-hidden>{t(`status.${status}`)}</span>
      <span className="sr-only">{t(`status.long.${status}`)}</span>
    </span>
  );
}
