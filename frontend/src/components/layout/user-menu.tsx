import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, LogOutIcon, SettingsIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLogout } from "@/features/auth/api";
import type { Me } from "@/lib/api/schema";

import { ThemeRadioItems } from "./theme-toggle";
import { UserAvatar } from "./user-avatar";

export function UserMenu({ me }: { me: Me }) {
  const { t } = useTranslation();
  const logout = useLogout();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex items-center gap-2 rounded-full p-1 pr-1 transition-colors hover:bg-accent data-[state=open]:bg-accent sm:pr-2.5"
        aria-label={t("userMenu.trigger")}
      >
        <UserAvatar name={me.username} />
        <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">
          {me.username}
        </span>
        <ChevronDownIcon className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <div className="flex items-center gap-3 px-2.5 py-2">
          <UserAvatar name={me.username} className="size-9" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{me.username}</p>
            <p className="truncate text-xs text-muted-foreground">{me.email}</p>
          </div>
          {me.role === "admin" ? <Badge variant="accent">{t("userMenu.role.admin")}</Badge> : null}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link to="/settings">
              <SettingsIcon aria-hidden />
              {t("userMenu.settings")}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <ThemeRadioItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
          <LogOutIcon aria-hidden />
          {logout.isPending ? t("userMenu.loggingOut") : t("userMenu.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
