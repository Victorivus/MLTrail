import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";

import { AppErrorBoundary } from "@/components/states/app-error-boundary";
import { ErrorState } from "@/components/states/error-state";
import { ApiContext } from "@/lib/api/context";
import { ThemeProvider } from "@/lib/theme/theme-provider";

import type { App as AppInstance } from "./router";

function CrashScreen({ error }: { error: unknown }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <ErrorState error={error} onRetry={() => window.location.reload()} />
    </div>
  );
}

export function App({ app }: { app: AppInstance }) {
  return (
    <AppErrorBoundary fallback={(error) => <CrashScreen error={error} />}>
      <ThemeProvider>
        <QueryClientProvider client={app.queryClient}>
          <ApiContext value={app.api}>
            <RouterProvider router={app.router} />
          </ApiContext>
        </QueryClientProvider>
      </ThemeProvider>
    </AppErrorBoundary>
  );
}
