import { createFileRoute } from "@tanstack/react-router";

import { FullPageRouteError } from "@/components/states/route-error";
import { redirectIfLoggedIn } from "@/features/auth/guards";
import { InvitePage } from "@/features/auth/pages/invite-page";

export const Route = createFileRoute("/invite/$token")({
  beforeLoad: ({ context }) => redirectIfLoggedIn({ context, target: "/" }),
  component: InvitePage,
  errorComponent: FullPageRouteError,
});
