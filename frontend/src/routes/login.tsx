import { createFileRoute } from "@tanstack/react-router";

import { FullPageRouteError } from "@/components/states/route-error";
import { redirectIfLoggedIn } from "@/features/auth/guards";
import { LoginPage } from "@/features/auth/pages/login-page";

interface LoginSearch {
  /** Where to return after signing in (checked by safeRedirect before use). */
  redirect?: string | undefined;
}

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
  }),
  beforeLoad: ({ context, search }) => redirectIfLoggedIn({ context, target: search.redirect }),
  component: LoginPage,
  errorComponent: FullPageRouteError,
});
