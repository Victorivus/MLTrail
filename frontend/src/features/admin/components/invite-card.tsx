import { CheckIcon, CopyIcon, MailPlusIcon, ShieldAlertIcon } from "lucide-react";
import { useId, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState } from "@/components/states/error-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isApiError } from "@/lib/api/errors";
import type { InviteOut } from "@/lib/api/schema";
import { formatDateTime } from "@/lib/format";

import { useCreateInvite } from "../api";

/** Loose on purpose: the server validates; this only catches obvious slips before a round trip. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function CreatedInvite({
  invite,
  email,
  onDone,
}: {
  invite: InviteOut;
  email: string;
  onDone: () => void;
}) {
  const { t } = useTranslation("admin");
  const linkId = useId();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const url = `${window.location.origin}${invite.path}`;
  const inputRef = useRef<HTMLInputElement>(null);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("failed");
      inputRef.current?.select();
    }
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h3 className="text-sm font-semibold">{t("invite.createdTitle", { email })}</h3>
        <p className="num mt-1 text-[0.8125rem] text-muted-foreground">
          {t("invite.expires", { date: formatDateTime(invite.expires_at) })}
        </p>
      </div>
      <Alert variant="warning">
        <ShieldAlertIcon aria-hidden />
        <AlertDescription>{t("invite.onceWarning")}</AlertDescription>
      </Alert>
      <div className="space-y-2">
        <Label htmlFor={linkId}>{t("invite.linkLabel")}</Label>
        <div className="flex gap-2">
          <Input
            id={linkId}
            ref={inputRef}
            readOnly
            value={url}
            onFocus={(event) => event.currentTarget.select()}
            className="font-mono text-xs sm:text-xs"
          />
          <Button type="button" onClick={() => void copyLink()} className="shrink-0">
            {copy === "copied" ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            {copy === "copied" ? t("invite.copied") : t("invite.copy")}
          </Button>
        </div>
        <p className="text-xs text-destructive" aria-live="polite">
          {copy === "failed" ? t("invite.copyFailed") : ""}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t("invite.done")}
        </Button>
      </div>
    </div>
  );
}

export function InviteCard() {
  const { t } = useTranslation("admin");
  const create = useCreateInvite();
  const emailId = useId();
  const hintId = useId();
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [invalid, setInvalid] = useState(false);
  const serverFieldError = isApiError(create.error) ? create.error.fieldErrors.email : undefined;
  const fieldError = invalid ? t("invite.emailInvalid") : serverFieldError;

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = email.trim();
    if (!EMAIL_PATTERN.test(value)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    create.mutate({ email: value });
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-terracotta-soft text-terracotta-soft-foreground">
          <MailPlusIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("invite.title")}</CardTitle>
          <CardDescription>{t("invite.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        {create.data ? (
          <CreatedInvite
            invite={create.data}
            email={create.variables.email}
            onDone={() => {
              // Forget the token: it is never shown again.
              create.reset();
              setEmail("");
            }}
          />
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={emailId}>{t("invite.email")}</Label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <Input
                  id={emailId}
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-invalid={fieldError ? true : undefined}
                  aria-describedby={fieldError ? `${errorId} ${hintId}` : hintId}
                  placeholder="name@example.com"
                  className="sm:max-w-md"
                />
                <Button type="submit" disabled={create.isPending} className="shrink-0">
                  <MailPlusIcon aria-hidden />
                  {create.isPending ? t("invite.submitting") : t("invite.submit")}
                </Button>
              </div>
              {fieldError ? (
                <p id={errorId} className="text-[0.8125rem] font-medium text-destructive">
                  {fieldError}
                </p>
              ) : null}
              <p id={hintId} className="text-xs text-muted-foreground">
                {t("invite.emailHint")}
              </p>
            </div>
            {create.error && !serverFieldError ? (
              <ErrorState error={create.error} compact className="py-2" />
            ) : null}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
