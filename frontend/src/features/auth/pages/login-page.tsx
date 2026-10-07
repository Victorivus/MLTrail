import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { MailIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useDocumentTitle } from "@/lib/use-document-title";

import { AuthLayout } from "../components/auth-layout";
import { LoginForm } from "../components/login-form";
import { safeRedirect } from "../redirect";

const route = getRouteApi("/login");

export function LoginPage() {
  const { t } = useTranslation("auth");
  const { redirect } = route.useSearch();
  const navigate = useNavigate();
  useDocumentTitle(t("login.title"));

  return (
    <AuthLayout>
      <h1 className="text-[1.75rem] font-semibold tracking-tight">{t("login.title")}</h1>
      <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">
        {t("login.subtitle")}
      </p>
      <div className="mt-8">
        <LoginForm onSuccess={() => navigate({ href: safeRedirect(redirect), replace: true })} />
      </div>
      <p className="mt-10 flex items-start gap-2.5 border-t pt-6 text-sm leading-relaxed text-muted-foreground">
        <MailIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        {t("login.inviteOnly")}
      </p>
    </AuthLayout>
  );
}
