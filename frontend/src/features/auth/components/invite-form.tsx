import { Link } from "@tanstack/react-router";
import { CircleAlertIcon, LinkIcon, LoaderCircleIcon } from "lucide-react";
import { useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form/form-field";
import { PasswordInput } from "@/components/form/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isApiError } from "@/lib/api/errors";
import { formText } from "@/lib/form-data";

import { useAcceptInvite } from "../api";
import { checkPassword, PASSWORD_MAX_LENGTH } from "../password-policy";

interface FieldErrors {
  username?: string | undefined;
  password?: string | undefined;
  confirm?: string | undefined;
}

export function InviteForm({
  token,
  onSuccess,
}: {
  token: string;
  onSuccess: () => void | Promise<void>;
}) {
  const { t } = useTranslation(["auth", "common"]);
  const accept = useAcceptInvite(token);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<{ message: string; invalidToken: boolean } | null>(
    null,
  );
  const refs = {
    username: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  function passwordError(password: string): string | undefined {
    const problem = checkPassword(password);
    if (!problem) return undefined;
    return problem.rule === "tooShort"
      ? t("auth:passwordRules.tooShort", { count: problem.count })
      : t("auth:passwordRules.tooLong");
  }

  function show(errors: FieldErrors) {
    setFieldErrors(errors);
    const first = (["username", "password", "confirm"] as const).find((key) => errors[key]);
    if (first) refs[first].current?.focus();
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const data = new FormData(event.currentTarget);
    const username = formText(data, "username").trim();
    const password = formText(data, "password");
    const confirm = formText(data, "confirm");

    const errors: FieldErrors = {
      username: username ? undefined : t("auth:invite.errors.usernameRequired"),
      password: passwordError(password),
      confirm: !confirm
        ? t("auth:passwordRules.confirmRequired")
        : confirm !== password
          ? t("auth:passwordRules.mismatch")
          : undefined,
    };
    show(errors);
    if (errors.username || errors.password || errors.confirm) return;

    // mutateAsync: per-call callbacks are dropped if the form remounts mid-request, and
    // starting the session resets the query cache (see login-form.tsx).
    accept.mutateAsync({ username, password }).then(
      () => onSuccess(),
      (error: unknown) => {
        if (!isApiError(error) || error.isNetworkError) {
          setFormError({ message: t("common:states.error.network"), invalidToken: false });
        } else if (error.status === 404) {
          setFormError({ message: t("auth:invite.errors.invalidToken"), invalidToken: true });
        } else if (error.status === 409) {
          show({ username: t("auth:invite.errors.usernameTaken") });
        } else if (error.status === 422 && Object.keys(error.fieldErrors).length > 0) {
          show({
            username: error.fieldErrors.username,
            password: error.fieldErrors.password,
          });
        } else {
          setFormError({
            message:
              error.status >= 500
                ? t("common:states.error.server")
                : (error.detail ?? t("common:states.error.generic")),
            invalidToken: false,
          });
        }
      },
    );
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="grid gap-5">
      {formError ? (
        <Alert variant="destructive" role="alert">
          {formError.invalidToken ? <LinkIcon aria-hidden /> : <CircleAlertIcon aria-hidden />}
          <AlertDescription>{formError.message}</AlertDescription>
        </Alert>
      ) : null}

      <FormField label={t("auth:invite.username")} error={fieldErrors.username}>
        {(control) => (
          <Input
            {...control}
            ref={refs.username}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={64}
          />
        )}
      </FormField>

      <FormField
        label={t("auth:invite.password")}
        hint={t("auth:invite.passwordHint")}
        error={fieldErrors.password}
      >
        {(control) => (
          <PasswordInput
            {...control}
            ref={refs.password}
            name="password"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX_LENGTH}
          />
        )}
      </FormField>

      <FormField label={t("auth:invite.confirm")} error={fieldErrors.confirm}>
        {(control) => (
          <PasswordInput
            {...control}
            ref={refs.confirm}
            name="confirm"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX_LENGTH}
          />
        )}
      </FormField>

      <Button type="submit" size="lg" className="mt-1 w-full" disabled={accept.isPending}>
        {accept.isPending ? (
          <>
            <LoaderCircleIcon className="animate-spin" aria-hidden />
            {t("auth:invite.submitting")}
          </>
        ) : (
          t("auth:invite.submit")
        )}
      </Button>

      <p className="text-center text-sm text-muted-foreground">
        {t("auth:invite.haveAccount")}{" "}
        <Link to="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          {t("auth:invite.signIn")}
        </Link>
      </p>
    </form>
  );
}
