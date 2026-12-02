import type { ReactNode } from "react";

import { useDocumentTitle } from "@/lib/use-document-title";

import { PageHeader } from "./page-header";
import { ComingSoon } from "./states/coming-soon";

/** A route that exists (and is linked) but whose feature lands in a later phase. */
export function PlaceholderPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  useDocumentTitle(title);
  return (
    <div className="space-y-8">
      <PageHeader title={title} description={description} />
      {children}
      <ComingSoon />
    </div>
  );
}
