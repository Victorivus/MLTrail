import { Link } from "@tanstack/react-router";
import { LogOutIcon, MenuIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useLogout } from "@/features/auth/api";
import type { Me } from "@/lib/api/schema";

import { navItemsFor } from "./nav-items";
import { ThemeSegmented } from "./theme-toggle";
import { UserAvatar } from "./user-avatar";

const linkClass =
  "flex h-11 items-center gap-3 rounded-lg px-3 text-[0.9375rem] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[status=active]:bg-primary-soft data-[status=active]:text-primary-soft-foreground";

/** The navigation drawer below the md breakpoint. */
export function MobileNav({ me }: { me: Me }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const logout = useLogout();
  const close = () => setOpen(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="-ml-2 md:hidden"
          aria-label={t("nav.openMenu")}
        >
          <MenuIcon className="size-5" aria-hidden />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" closeLabel={t("actions.close")} className="gap-0 p-0">
        <div className="flex h-header items-center border-b px-4">
          <SheetTitle asChild>
            <span>
              <Logo name={t("appName")} />
            </span>
          </SheetTitle>
          <SheetDescription className="sr-only">{t("nav.menuTitle")}</SheetDescription>
        </div>

        <nav aria-label={t("nav.label")} className="flex-1 overflow-y-auto p-3">
          <ul className="grid gap-1">
            {navItemsFor(me.role).map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  activeOptions={{ exact: item.exact ?? false }}
                  className={linkClass}
                  onClick={close}
                >
                  <item.icon className="size-[1.125rem]" aria-hidden />
                  {t(`nav.${item.labelKey}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="space-y-3 border-t p-3">
          <div className="flex items-center gap-3 px-1 py-1">
            <UserAvatar name={me.username} className="size-9" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{me.username}</p>
              <p className="truncate text-xs text-muted-foreground">{me.email}</p>
            </div>
          </div>
          <ThemeSegmented />
          <Separator />
          <div className="grid gap-1">
            <Link to="/settings" className={linkClass} onClick={close}>
              <SettingsIcon className="size-[1.125rem]" aria-hidden />
              {t("userMenu.settings")}
            </Link>
            <button
              type="button"
              className={linkClass}
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOutIcon className="size-[1.125rem]" aria-hidden />
              {logout.isPending ? t("userMenu.loggingOut") : t("userMenu.logout")}
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
