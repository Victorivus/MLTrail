import { useTranslation } from "react-i18next";

import { UserAvatar } from "@/components/layout/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Me } from "@/lib/api/schema";

export function AccountCard({ me }: { me: Me }) {
  const { t } = useTranslation(["settings", "common"]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:account.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <UserAvatar name={me.username} className="size-14 text-base" />
        <dl className="grid flex-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">
              {t("settings:account.username")}
            </dt>
            <dd className="mt-1 truncate font-medium">{me.username}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">
              {t("settings:account.email")}
            </dt>
            <dd className="mt-1 truncate font-medium">{me.email}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">
              {t("settings:account.role")}
            </dt>
            <dd className="mt-1">
              <Badge variant={me.role === "admin" ? "accent" : "default"}>
                {t(`common:userMenu.role.${me.role}`)}
              </Badge>
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
