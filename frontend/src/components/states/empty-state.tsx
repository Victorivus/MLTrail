import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  /** The next step: usually one <Button>. */
  action?: ReactNode;
  /** `tone="accent"` uses terracotta for the icon, for a primary call to action. */
  tone?: "primary" | "accent" | "muted";
  /** Heading level for the title, so it fits the page outline. */
  headingLevel?: 2 | 3;
  className?: string;
}

const toneClasses = {
  primary: "bg-primary-soft text-primary-soft-foreground ring-primary/10",
  accent: "bg-terracotta-soft text-terracotta-soft-foreground ring-terracotta/10",
  muted: "bg-muted text-muted-foreground ring-border",
} as const;

/** "Nothing here yet" with the one thing to do next (docs/refactor/06-frontend.md). */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  tone = "primary",
  headingLevel = 3,
  className,
}: EmptyStateProps) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-6 py-10 text-center text-balance",
        className,
      )}
    >
      <div
        className={cn(
          "mb-4 flex size-12 items-center justify-center rounded-xl ring-8",
          toneClasses[tone],
        )}
      >
        <Icon className="size-6" aria-hidden strokeWidth={1.75} />
      </div>
      <Heading className="text-base font-semibold tracking-tight">{title}</Heading>
      {description ? (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
