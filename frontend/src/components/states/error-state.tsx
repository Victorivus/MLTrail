import { CheckIcon, CopyIcon, RotateCwIcon, TriangleAlertIcon, WifiOffIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";

export interface ErrorStateProps {
  error: unknown;
  /** Shows a "Try again" button. */
  onRetry?: () => void;
  retrying?: boolean;
  /** Overrides the default title. */
  title?: string;
  /** Inline inside a card instead of filling the page area. */
  compact?: boolean;
  className?: string;
}

function useErrorMessage(error: unknown): string {
  const { t } = useTranslation();
  if (!isApiError(error)) return t("states.error.unexpected");
  if (error.isNetworkError) return t("states.error.network");
  if (error.status >= 500) return t("states.error.server");
  if (error.status === 404) return t("states.error.notFound");
  return error.detail ?? t("states.error.generic");
}

function RequestId({ id }: { id: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked; the id is still selectable.
    }
  }

  return (
    <div className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
      <span>{t("states.error.requestId")}</span>
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.6875rem] text-foreground select-all">
        {id}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex size-6 items-center justify-center rounded hover:bg-accent hover:text-foreground"
        aria-label={t("states.error.copyRequestId", { id })}
      >
        {copied ? (
          <CheckIcon className="size-3.5 text-primary" aria-hidden />
        ) : (
          <CopyIcon className="size-3.5" aria-hidden />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? t("actions.copied") : ""}
      </span>
    </div>
  );
}

/** What went wrong, a way to retry, and a reference id for support. */
export function ErrorState({
  error,
  onRetry,
  retrying = false,
  title,
  compact = false,
  className,
}: ErrorStateProps) {
  const { t } = useTranslation();
  const message = useErrorMessage(error);
  const requestId = isApiError(error) ? error.requestId : undefined;
  const Icon = isApiError(error) && error.isNetworkError ? WifiOffIcon : TriangleAlertIcon;

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center text-center",
        compact ? "px-4 py-8" : "px-6 py-16",
        className,
      )}
    >
      <div className="mb-4 flex size-12 items-center justify-center rounded-xl bg-destructive-soft text-destructive ring-8 ring-destructive/10">
        <Icon className="size-6" aria-hidden strokeWidth={1.75} />
      </div>
      <h2 className="text-base font-semibold tracking-tight">{title ?? t("states.error.title")}</h2>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-balance text-muted-foreground">
        {message}
      </p>
      {onRetry ? (
        <Button variant="outline" className="mt-5" onClick={onRetry} disabled={retrying}>
          <RotateCwIcon className={cn(retrying && "animate-spin")} aria-hidden />
          {retrying ? t("actions.retrying") : t("actions.retry")}
        </Button>
      ) : null}
      {requestId ? <RequestId id={requestId} /> : null}
    </div>
  );
}
