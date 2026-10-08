import { useTranslation } from "react-i18next";

import { useCurrentUser } from "@/features/auth/api";
import { useDocumentTitle } from "@/lib/use-document-title";

import { InviteCard } from "./components/invite-card";
import { InvitesCard } from "./components/invites-card";
import { UsersCard } from "./components/users-card";

/** /admin: invites and user accounts. */
export function AdminPeoplePage() {
  const { t } = useTranslation("admin");
  const me = useCurrentUser();
  useDocumentTitle(t("title"));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-2">
        <InviteCard />
        <InvitesCard />
      </div>
      <UsersCard currentUserId={me?.id ?? -1} />
    </div>
  );
}
