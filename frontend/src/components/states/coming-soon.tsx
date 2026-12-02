import { ConstructionIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";

import { EmptyState } from "./empty-state";

/** Placeholder body for routes whose feature hasn't been built yet. */
export function ComingSoon() {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl border border-dashed bg-card">
      <EmptyState
        icon={ConstructionIcon}
        tone="muted"
        headingLevel={2}
        title={t("states.comingSoon.title")}
        description={t("states.comingSoon.description")}
        action={<Badge variant="accent">{t("states.comingSoon.badge")}</Badge>}
        className="py-16"
      />
    </div>
  );
}
