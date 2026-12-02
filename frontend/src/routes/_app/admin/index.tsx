import { createFileRoute } from "@tanstack/react-router";

import { AdminPeoplePage } from "@/features/admin/admin-page";

export const Route = createFileRoute("/_app/admin/")({
  component: AdminPeoplePage,
});
