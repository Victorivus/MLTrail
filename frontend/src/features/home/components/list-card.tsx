import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";

/** A Home card: title, a "view all" link and a short list (or its empty/error state). */
export function ListCard({
  title,
  viewAll,
  children,
}: {
  title: string;
  viewAll?:
    { label: string; to: NonNullable<LinkProps["to"]>; search?: LinkProps["search"] } | undefined;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle>{title}</CardTitle>
        {viewAll ? (
          <Link
            to={viewAll.to}
            search={viewAll.search}
            className="-my-1 inline-flex items-center gap-1 rounded-md px-1 py-1 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline"
          >
            {viewAll.label}
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </Link>
        ) : null}
      </CardHeader>
      <div className="flex flex-1 flex-col px-2 pt-2 pb-3 sm:px-3">{children}</div>
    </Card>
  );
}

/** Stretches the row's link over the whole row, so all of it is clickable. */
const ROW_LINK_CLASS =
  "outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring";

/** One linked row in a ListCard; `renderLink` gets the class that makes the row clickable. */
export function ListRow({
  icon,
  subtitle,
  trailing,
  renderLink,
}: {
  icon: ReactNode;
  subtitle: ReactNode;
  trailing?: ReactNode;
  renderLink: (className: string) => ReactNode;
}) {
  return (
    <li className="relative flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-accent">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{renderLink(ROW_LINK_CLASS)}</p>
        <p className="mt-0.5 truncate text-[0.8125rem] text-muted-foreground">{subtitle}</p>
      </div>
      {trailing}
    </li>
  );
}
