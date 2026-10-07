import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { useCurrentUser } from "@/features/auth/api";
import { useDocumentTitle } from "@/lib/use-document-title";

import { AccountCard } from "./components/account-card";
import { ChangePasswordCard } from "./components/change-password-card";
import { SessionsCard } from "./components/sessions-card";

export function SettingsPage() {
  const { t } = useTranslation("settings");
  const me = useCurrentUser();
  useDocumentTitle(t("title"));

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="space-y-6">
        {me ? <AccountCard me={me} /> : null}
        <SessionsCard />
        <ChangePasswordCard username={me?.username} />
      </div>
    </div>
  );
}
