import { createFileRoute, Outlet } from "@tanstack/react-router";

import { AppShell } from "@/components/layout/app-shell";
import { NotFound } from "@/components/states/not-found";
import { Toaster } from "@/components/ui/toaster";
import { requireUser } from "@/features/auth/guards";
import { TrainingWatcher } from "@/features/me/training-watcher";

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
      {/* App-wide: a training keeps being followed (and announced) on every page. */}
      <TrainingWatcher />
      <Toaster />
    </AppShell>
  );
}
