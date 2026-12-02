import { Link } from "@tanstack/react-router";
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { dismissToast, useToasts, type ToastVariant } from "@/lib/toast";
import { cn } from "@/lib/utils";

const icons = {
  default: InfoIcon,
  success: CircleCheckIcon,
  destructive: CircleAlertIcon,
} satisfies Record<ToastVariant, unknown>;

const iconTone = {
  default: "text-muted-foreground",
  success: "text-primary",
  destructive: "text-destructive",
} satisfies Record<ToastVariant, string>;

/** Renders toasts from `toast()` (src/lib/toast.ts). Mount once, in the app layout. */
export function Toaster() {
  const { t } = useTranslation();
  const items = useToasts();

  return (
    <section
      aria-label={t("toasts.label")}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:right-0 sm:items-end sm:p-6"
    >
      {/* Polite: a finished training should not interrupt what the user is reading. */}
      <ol aria-live="polite" className="flex w-full flex-col gap-2 sm:w-96">
        {items.map((item) => {
          const variant = item.variant ?? "default";
          const Icon = icons[variant];
          return (
            // No role="status" here: it would replace the list item role, and the list is
            // already a polite live region.
            <li
              key={item.id}
              className={cn(
                "pointer-events-auto grid grid-cols-[auto_1fr_auto] items-start gap-3 rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg shadow-black/10",
                "animate-in duration-200 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none",
              )}
            >
              <Icon className={cn("mt-0.5 size-5", iconTone[variant])} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{item.title}</p>
                {item.description ? (
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                ) : null}
                {item.action ? (
                  <Link
                    to={item.action.to}
                    onClick={() => dismissToast(item.id)}
                    className="mt-2 inline-block rounded text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {item.action.label}
                  </Link>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                className="-mt-1 -mr-1 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                aria-label={t("actions.close")}
              >
                <XIcon className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
