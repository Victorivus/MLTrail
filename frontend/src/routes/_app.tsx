import { createFileRoute, Outlet } from "@tanstack/react-router";

import { AppShell } from "@/components/layout/app-shell";
import { NotFound } from "@/components/states/not-found";
import { requireUser } from "@/features/auth/guards";

/** Pathless layout for every authenticated page: the guard plus the app shell. */
export const Route = createFileRoute("/_app")({
  beforeLoad: requireUser,
  component: AppLayout,
  notFoundComponent: () => <NotFound />,
});

function AppLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
