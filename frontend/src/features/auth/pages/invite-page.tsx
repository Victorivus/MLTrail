import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useDocumentTitle } from "@/lib/use-document-title";

import { AuthLayout } from "../components/auth-layout";
import { InviteForm } from "../components/invite-form";

const route = getRouteApi("/invite/$token");

export function InvitePage() {
  const { t } = useTranslation("auth");
  const { token } = route.useParams();
  const navigate = useNavigate();
  useDocumentTitle(t("invite.title"));

  return (
    <AuthLayout>
      <h1 className="text-[1.75rem] font-semibold tracking-tight">{t("invite.title")}</h1>
      <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">
        {t("invite.subtitle")}
      </p>
      <div className="mt-8">
        <InviteForm token={token} onSuccess={() => navigate({ to: "/", replace: true })} />
      </div>
    </AuthLayout>
  );
}
