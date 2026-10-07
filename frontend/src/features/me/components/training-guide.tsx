import { CalendarClockIcon, Layers3Icon, ShuffleIcon, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function Tip({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-terracotta-soft text-terracotta-soft-foreground">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">{body}</p>
      </div>
    </li>
  );
}

/** Why the minimum is 3 and why variety helps (spec 06). */
export function TrainingGuide({ min }: { min: number }) {
  const { t } = useTranslation("me");
  return (
    <Card className="bg-subtle shadow-none">
      <CardHeader>
        <CardTitle className="text-sm">{t("results.guide.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-4">
          <Tip
            icon={Layers3Icon}
            title={t("results.guide.minimum", { min })}
            body={t("results.guide.minimumBody")}
          />
          <Tip
            icon={ShuffleIcon}
            title={t("results.guide.variety")}
            body={t("results.guide.varietyBody")}
          />
          <Tip
            icon={CalendarClockIcon}
            title={t("results.guide.recent")}
            body={t("results.guide.recentBody")}
          />
        </ul>
      </CardContent>
    </Card>
  );
}
