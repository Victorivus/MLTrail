import { createFileRoute } from "@tanstack/react-router";

import { AdminLayout } from "@/features/admin/admin-layout";
import { requireAdmin } from "@/features/auth/guards";

/** Admins only. The API enforces this too; the guard keeps the pages from existing for others. */
export const Route = createFileRoute("/_app/admin")({
  beforeLoad: requireAdmin,
  component: AdminLayout,
});
