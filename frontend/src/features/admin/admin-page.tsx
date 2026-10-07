import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { useCurrentUser } from "@/features/auth/api";
import { useDocumentTitle } from "@/lib/use-document-title";

import { InviteCard } from "./components/invite-card";
import { UsersCard } from "./components/users-card";

export function AdminPage() {
  const { t } = useTranslation("admin");
  const me = useCurrentUser();
  useDocumentTitle(t("title"));

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} />
      <div className="space-y-6">
        <InviteCard />
        <UsersCard currentUserId={me?.id ?? -1} />
      </div>
    </div>
  );
}
