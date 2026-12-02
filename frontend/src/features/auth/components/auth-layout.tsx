import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Logo } from "@/components/brand/logo";
import { TopoPattern } from "@/components/brand/topo-pattern";
import { ThemeCycleButton } from "@/components/layout/theme-cycle-button";

import { BrandPanel } from "./brand-panel";

/** Split screen for /login and /invite: brand panel on wide screens, the form on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <BrandPanel />
      <div className="relative isolate flex min-w-0 flex-col overflow-hidden">
        <TopoPattern className="absolute inset-x-0 top-0 -z-10 h-72 w-full [mask-image:linear-gradient(to_bottom,black,transparent)] text-topo opacity-[0.07] lg:hidden" />
        <header className="flex h-header items-center justify-between px-gutter">
          <span className="lg:invisible">
            <Logo name={t("appName")} />
          </span>
          <ThemeCycleButton />
        </header>
        <main
          id="main"
          className="flex flex-1 items-start justify-center px-gutter pt-10 pb-16 sm:items-center sm:pt-6"
        >
          <div className="w-full max-w-[25rem]">{children}</div>
        </main>
      </div>
    </div>
  );
}
