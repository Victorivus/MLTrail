import { CircleAlertIcon, ClockIcon, LoaderCircleIcon } from "lucide-react";
import { useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form/form-field";
import { PasswordInput } from "@/components/form/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isApiError } from "@/lib/api/errors";
import { formText } from "@/lib/form-data";
import { useCountdown, type CountdownStart } from "@/lib/use-countdown";

import { useLogin } from "../api";

interface FieldErrors {
  username?: string;
  password?: string;
}

export function LoginForm({ onSuccess }: { onSuccess: () => void | Promise<void> }) {
  const { t } = useTranslation(["auth", "common"]);
  const login = useLogin();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [rateLimit, setRateLimit] = useState<CountdownStart | null>(null);
  const waitSeconds = useCountdown(rateLimit);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  function waitLabel(seconds: number): string {
    return seconds >= 60
      ? t("auth:wait.minutes", { count: Math.ceil(seconds / 60) })
      : t("auth:wait.seconds", { count: seconds });
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const username = formText(data, "username").trim();
    const password = formText(data, "password");

    const errors: FieldErrors = {};
    if (!username) errors.username = t("auth:login.required.username");
    if (!password) errors.password = t("auth:login.required.password");
    setFieldErrors(errors);
    if (errors.username) return usernameRef.current?.focus();
    if (errors.password) return passwordRef.current?.focus();

    // mutateAsync, not mutate's per-call callbacks: those are dropped if this form remounts
    // while the request is in flight (starting the session resets the query cache), which
    // left a signed-in user stuck on the login page.
    login.mutateAsync({ username, password, remember_me: data.get("remember_me") === "on" }).then(
      () => onSuccess(),
      (error: unknown) => {
        if (isApiError(error) && error.status === 429) {
          setRateLimit({ seconds: error.retryAfterSeconds ?? 0 });
        }
      },
    );
  }

  const error = login.error;
  let message: string | null = null;
  if (error) {
    if (!isApiError(error) || error.isNetworkError) message = t("common:states.error.network");
    else if (error.status === 401) message = t("auth:login.invalid");
    else if (error.status === 429)
      message =
        waitSeconds > 0
          ? t("auth:login.rateLimited", { wait: waitLabel(waitSeconds) })
          : t("auth:login.rateLimitedNoWait");
    else if (error.status >= 500) message = t("common:states.error.server");
    else message = error.detail ?? t("common:states.error.generic");
  }
  const rateLimited = isApiError(error) && error.status === 429;
  const locked = rateLimited && waitSeconds > 0;
  const requestId = isApiError(error) && error.status >= 500 ? error.requestId : undefined;
  // Screen readers hear the wait once; only the visible text ticks down.
  const announced =
    rateLimit && rateLimit.seconds > 0
      ? t("auth:login.rateLimited", { wait: waitLabel(rateLimit.seconds) })
      : t("auth:login.rateLimitedNoWait");

  return (
    <form noValidate onSubmit={handleSubmit} className="grid gap-5">
      {message ? (
        <Alert variant={rateLimited ? "warning" : "destructive"} role="alert">
          {rateLimited ? <ClockIcon aria-hidden /> : <CircleAlertIcon aria-hidden />}
          <AlertDescription>
            <p aria-hidden={rateLimited || undefined}>{message}</p>
            {rateLimited ? <p className="sr-only">{announced}</p> : null}
            {requestId ? (
              <p className="mt-1 text-xs opacity-80">
                {t("common:states.error.requestId")}{" "}
                <code className="font-mono select-all">{requestId}</code>
              </p>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <FormField label={t("auth:login.username")} error={fieldErrors.username}>
        {(control) => (
          <Input
            {...control}
            ref={usernameRef}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={64}
            // The first field of a dedicated sign-in page: focusing it saves a tap.
            autoFocus
          />
        )}
      </FormField>

      <FormField label={t("auth:login.password")} error={fieldErrors.password}>
        {(control) => (
          <PasswordInput
            {...control}
            ref={passwordRef}
            name="password"
            autoComplete="current-password"
            maxLength={128}
          />
        )}
      </FormField>

      <div className="flex items-start gap-3">
        <Checkbox
          id="remember_me"
          name="remember_me"
          className="mt-0.5"
          aria-describedby="remember_me-hint"
        />
        <div className="grid gap-1">
          <Label htmlFor="remember_me">{t("auth:login.rememberMe")}</Label>
          <p id="remember_me-hint" className="text-[0.8125rem] leading-snug text-muted-foreground">
            {t("auth:login.rememberMeHint")}
          </p>
        </div>
      </div>

      <Button type="submit" size="lg" className="mt-1 w-full" disabled={login.isPending || locked}>
        {login.isPending ? (
          <>
            <LoaderCircleIcon className="animate-spin" aria-hidden />
            {t("auth:login.submitting")}
          </>
        ) : (
          t("auth:login.submit")
        )}
      </Button>
    </form>
  );
}
