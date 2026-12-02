import { Link, Outlet } from "@tanstack/react-router";
import { DatabaseIcon, UsersIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";

const SECTIONS = [
  { to: "/admin", key: "people", icon: UsersIcon, exact: true },
  { to: "/admin/ingestion", key: "ingestion", icon: DatabaseIcon, exact: false },
] as const;

/** The admin area: one header, a tab per section, the section below. */
export function AdminLayout() {
  const { t } = useTranslation("admin");

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} />
      <nav
        aria-label={t("sections.label")}
        className="-mx-gutter overflow-x-auto border-b px-gutter sm:mx-0 sm:px-0"
      >
        <ul className="flex gap-1">
          {SECTIONS.map(({ to, key, icon: Icon, exact }) => (
            <li key={key}>
              <Link
                to={to}
                activeOptions={{ exact }}
                activeProps={{ "aria-current": "page" }}
                className="-mb-px flex h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
              >
                <Icon className="size-4" aria-hidden />
                {t(`sections.${key}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </div>
  );
}
