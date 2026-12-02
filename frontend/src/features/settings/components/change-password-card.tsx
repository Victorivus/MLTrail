import { CheckCircle2Icon, CircleAlertIcon, LoaderCircleIcon } from "lucide-react";
import { useRef, useState, type SubmitEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form/form-field";
import { PasswordInput } from "@/components/form/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useChangePassword } from "@/features/auth/api";
import { checkPassword, PASSWORD_MAX_LENGTH } from "@/features/auth/password-policy";
import { isApiError } from "@/lib/api/errors";
import { formText } from "@/lib/form-data";

type Field = "current" | "next" | "confirm";
type FieldErrors = Partial<Record<Field, string | undefined>>;

export function ChangePasswordCard({ username }: { username: string | undefined }) {
  const { t } = useTranslation(["settings", "auth", "common"]);
  const change = useChangePassword();
  const formRef = useRef<HTMLFormElement>(null);
  const refs: Record<Field, RefObject<HTMLInputElement | null>> = {
    current: useRef<HTMLInputElement>(null),
    next: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function show(next: FieldErrors) {
    setErrors(next);
    const first = (["current", "next", "confirm"] as const).find((key) => next[key]);
    if (first) refs[first].current?.focus();
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setFormError(null);
    const data = new FormData(event.currentTarget);
    const current = formText(data, "current_password");
    const next = formText(data, "new_password");
    const confirm = formText(data, "confirm_password");

    const problem = checkPassword(next);
    const fieldErrors: FieldErrors = {
      current: current ? undefined : t("settings:password.errors.currentRequired"),
      next: !problem
        ? undefined
        : problem.rule === "tooShort"
          ? t("auth:passwordRules.tooShort", { count: problem.count })
          : t("auth:passwordRules.tooLong"),
      confirm: !confirm
        ? t("auth:passwordRules.confirmRequired")
        : confirm !== next
          ? t("auth:passwordRules.mismatch")
          : undefined,
    };
    show(fieldErrors);
    if (fieldErrors.current || fieldErrors.next || fieldErrors.confirm) return;

    change.mutate(
      { current_password: current, new_password: next },
      {
        onSuccess: () => {
          formRef.current?.reset();
          setSaved(true);
        },
        onError: (error) => {
          if (isApiError(error) && error.status === 400) {
            show({ current: t("settings:password.errors.currentWrong") });
          } else if (isApiError(error) && error.status === 422) {
            const fe = error.fieldErrors;
            show({ current: fe.current_password, next: fe.new_password });
            if (!fe.current_password && !fe.new_password) {
              setFormError(error.detail ?? t("common:states.error.generic"));
            }
          } else if (isApiError(error) && !error.isNetworkError && error.status < 500) {
            setFormError(error.detail ?? t("common:states.error.generic"));
          } else {
            setFormError(
              isApiError(error) && error.status >= 500
                ? t("common:states.error.server")
                : t("common:states.error.network"),
            );
          }
        },
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:password.title")}</CardTitle>
        <CardDescription>{t("settings:password.description")}</CardDescription>
      </CardHeader>
      <form ref={formRef} noValidate onSubmit={handleSubmit}>
        <CardContent className="grid max-w-md gap-5">
          {saved ? (
            <Alert variant="success" role="status">
              <CheckCircle2Icon aria-hidden />
              <AlertDescription>{t("settings:password.success")}</AlertDescription>
            </Alert>
          ) : null}
          {formError ? (
            <Alert variant="destructive" role="alert">
              <CircleAlertIcon aria-hidden />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          {/* Lets password managers attach the new password to the right account. */}
          {username ? (
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={username}
              readOnly
              hidden
            />
          ) : null}
          <FormField label={t("settings:password.current")} error={errors.current}>
            {(control) => (
              <PasswordInput
                {...control}
                ref={refs.current}
                name="current_password"
                autoComplete="current-password"
                maxLength={PASSWORD_MAX_LENGTH}
              />
            )}
          </FormField>
          <FormField
            label={t("settings:password.new")}
            hint={t("settings:password.newHint")}
            error={errors.next}
          >
            {(control) => (
              <PasswordInput
                {...control}
                ref={refs.next}
                name="new_password"
                autoComplete="new-password"
                maxLength={PASSWORD_MAX_LENGTH}
              />
            )}
          </FormField>
          <FormField label={t("settings:password.confirm")} error={errors.confirm}>
            {(control) => (
              <PasswordInput
                {...control}
                ref={refs.confirm}
                name="confirm_password"
                autoComplete="new-password"
                maxLength={PASSWORD_MAX_LENGTH}
              />
            )}
          </FormField>
        </CardContent>
        <CardFooter className="rounded-b-xl bg-subtle">
          <Button type="submit" disabled={change.isPending}>
            {change.isPending ? (
              <>
                <LoaderCircleIcon className="animate-spin" aria-hidden />
                {t("settings:password.submitting")}
              </>
            ) : (
              t("settings:password.submit")
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
