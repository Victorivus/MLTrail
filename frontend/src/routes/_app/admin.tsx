import { createFileRoute } from "@tanstack/react-router";

import { AdminPage } from "@/features/admin/admin-page";
import { requireAdmin } from "@/features/auth/guards";

/** Admins only. The API enforces this too; the guard keeps the page from existing for others. */
export const Route = createFileRoute("/_app/admin")({
  beforeLoad: requireAdmin,
  component: AdminPage,
});
