import { Link, useRouterState } from "@tanstack/react-router";
import { MenuIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Logo } from "@/components/brand/logo";
import { useCurrentUser } from "@/features/auth/api";
import type { Me } from "@/lib/api/schema";

import { navItemsFor } from "./nav-items";
import { UserAvatar } from "./user-avatar";

// The menus pull in Radix + floating-ui (~30 KB gzip). They load right after
// the shell paints, behind same-size placeholders, to keep first load in budget.
const UserMenu = lazy(() => import("./user-menu").then((m) => ({ default: m.UserMenu })));
const MobileNav = lazy(() => import("./mobile-nav").then((m) => ({ default: m.MobileNav })));

function UserMenuPlaceholder({ me }: { me: Me }) {
  return (
    <span className="flex items-center gap-2 rounded-full p-1 pr-1 sm:pr-2.5" aria-hidden>
      <UserAvatar name={me.username} />
      <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">{me.username}</span>
      <span className="hidden size-4 sm:block" />
    </span>
  );
}

function MobileNavPlaceholder() {
  return (
    <span
      className="-ml-2 inline-flex size-10 items-center justify-center text-muted-foreground md:hidden"
      aria-hidden
    >
      <MenuIcon className="size-5" />
    </span>
  );
}

/** After client-side navigation, move focus to the new page so screen readers announce it. */
function useFocusMainOnNavigate() {
  const mainRef = useRef<HTMLElement>(null);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);
  return mainRef;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const me = useCurrentUser();
  const mainRef = useFocusMainOnNavigate();

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-[60] rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t("skipToContent")}
      </a>

      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-header w-full max-w-6xl items-center gap-2 px-gutter">
          {me ? (
            <Suspense fallback={<MobileNavPlaceholder />}>
              <MobileNav me={me} />
            </Suspense>
          ) : null}

          <Link to="/" className="mr-4 rounded-md" aria-label={t("logoLabel")}>
            <Logo name={t("appName")} />
          </Link>

          <nav aria-label={t("nav.label")} className="hidden h-full md:block">
            <ul className="flex h-full items-center gap-1">
              {navItemsFor(me?.role).map((item) => (
                <li key={item.to} className="h-full">
                  <Link
                    to={item.to}
                    activeOptions={{ exact: item.exact ?? false }}
                    className="relative flex h-full items-center px-3 text-sm font-medium text-muted-foreground transition-colors after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:scale-x-0 after:rounded-full after:bg-primary after:transition-transform hover:text-foreground data-[status=active]:text-foreground data-[status=active]:after:scale-x-100"
                  >
                    {t(`nav.${item.labelKey}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="ml-auto flex items-center gap-1">
            {me ? (
              <Suspense fallback={<UserMenuPlaceholder me={me} />}>
                <UserMenu me={me} />
              </Suspense>
            ) : null}
          </div>
        </div>
      </header>

      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-gutter py-section outline-none"
      >
        {children}
      </main>
    </div>
  );
}
