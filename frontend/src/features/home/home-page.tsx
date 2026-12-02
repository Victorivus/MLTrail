import { useState } from "react";
import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { useCurrentUser } from "@/features/auth/api";
import { useDocumentTitle } from "@/lib/use-document-title";

import { CoursesCard } from "./components/courses-card";
import { ModelStatusCard } from "./components/model-status-card";
import { QuickSearch } from "./components/quick-search";
import { RecentRacesCard } from "./components/recent-races-card";

function greetingKey(hour: number) {
  if (hour < 12) return "greeting.morning" as const;
  if (hour < 18) return "greeting.afternoon" as const;
  return "greeting.evening" as const;
}

export function HomePage() {
  const { t } = useTranslation(["home", "common"]);
  const me = useCurrentUser();
  // Read the clock once per mount; the greeting doesn't need to tick.
  const [hour] = useState(() => new Date().getHours());
  useDocumentTitle(t("common:nav.home"));

  return (
    <div className="space-y-8">
      <PageHeader
        title={t(`home:${greetingKey(hour)}`, { name: me?.username ?? "" })}
        description={t("home:subtitle")}
        actions={<QuickSearch />}
        className="sm:items-end"
      />
      <div className="grid gap-4 md:grid-cols-2">
        <ModelStatusCard className="md:col-span-2" />
        <RecentRacesCard />
        <CoursesCard />
      </div>
    </div>
  );
}
