import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";
import { requireAdmin } from "@/features/auth/guards";

/** Admins only. The API enforces this too; the guard keeps the page from existing for others. */
export const Route = createFileRoute("/_app/admin")({
  beforeLoad: requireAdmin,
  component: AdminPage,
});

function AdminPage() {
  const { t } = useTranslation("pages");
  return <PlaceholderPage title={t("admin.title")} description={t("admin.description")} />;
}
