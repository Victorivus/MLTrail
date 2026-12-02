import { CircleAlertIcon, LockIcon, Trash2Icon } from "lucide-react";
import { useId, useRef, useState, type ComponentProps, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isApiError } from "@/lib/api/errors";
import type { ManualResultIn, MyResult } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

import { useAddManualResult, useEditManualResult } from "../api";
import {
  API_FIELDS,
  EARLIEST_DATE,
  EMPTY_MANUAL,
  localToday,
  MAX_COUNTRY_LENGTH,
  MAX_NAME_LENGTH,
  RANKS,
  validateManual,
  valuesFrom,
  type ManualErrors,
  type ManualField,
  type ManualStatus,
  type ManualValues,
} from "../manual";

/** 16 px text everywhere, so phones don't zoom into the field. */
function TextInput({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <Input autoComplete="off" className={cn("h-11 text-base sm:text-base", className)} {...props} />
  );
}

export interface ManualResultFormProps {
  /** A result added by hand earlier, to edit; a new one otherwise. */
  result?: MyResult;
  onSaved: (result: MyResult) => void;
  onCancel: () => void;
  /** Editing only: offers to delete the result (the caller confirms). */
  onDelete?: () => void;
}

/** One calm column: the race, then the outcome. Checked on submit, then field by field. */
export function ManualResultForm({ result, onSaved, onCancel, onDelete }: ManualResultFormProps) {
  const { t } = useTranslation("me");
  const add = useAddManualResult();
  const edit = useEditManualResult();
  const save = result ? edit : add;
  const formRef = useRef<HTMLFormElement>(null);
  const statusId = useId();
  const ranksId = useId();
  const [values, setValues] = useState<ManualValues>(() =>
    result ? valuesFrom(result) : EMPTY_MANUAL,
  );
  const [errors, setErrors] = useState<ManualErrors>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<ManualField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const finished = values.status === "finished";
  const today = localToday();

  function set<K extends ManualField>(field: K, value: ManualValues[K]) {
    setValues((old) => ({ ...old, [field]: value }));
    // Once flagged, a field is re-checked as it changes, so its message goes as soon as it's fixed.
    if (errors[field] || serverErrors[field]) {
      const next = validateManual({ ...values, [field]: value }, today);
      setErrors((old) => ({ ...old, [field]: "errors" in next ? next.errors[field] : undefined }));
      setServerErrors((old) => ({ ...old, [field]: undefined }));
    }
  }

  function errorOf(field: ManualField): string | undefined {
    const code = errors[field];
    if (code) {
      return t(`results.manual.errors.${code}`, {
        max: field === "country" ? MAX_COUNTRY_LENGTH : MAX_NAME_LENGTH,
      });
    }
    return serverErrors[field];
  }

  function focusFirstInvalid() {
    requestAnimationFrame(() => {
      formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setServerErrors({});
    const checked = validateManual(values, today);
    if ("errors" in checked) {
      setErrors(checked.errors);
      focusFirstInvalid();
      return;
    }
    setErrors({});
    const onError = (error: Error) => {
      const fields: Partial<Record<ManualField, string>> = {};
      let other: string | null = null;
      if (isApiError(error)) {
        for (const [key, message] of Object.entries(error.fieldErrors)) {
          const field = API_FIELDS[key as keyof ManualResultIn] as ManualField | undefined;
          if (field) fields[field] = message;
          else other ??= message;
        }
        if (Object.keys(fields).length === 0) other ??= error.detail ?? null;
      }
      setServerErrors(fields);
      setFormError(
        other ?? (Object.keys(fields).length > 0 ? null : t("results.manual.saveFailed")),
      );
      if (Object.keys(fields).length > 0) focusFirstInvalid();
    };
    if (result) {
      edit.mutate(
        { resultId: result.result_id, body: checked.body },
        { onSuccess: onSaved, onError },
      );
    } else {
      add.mutate(checked.body, { onSuccess: onSaved, onError });
    }
  }

  const statusOptions: { value: ManualStatus; label: string }[] = [
    { value: "finished", label: t("results.manual.finished") },
    { value: "dnf", label: t("results.manual.dnf") },
  ];

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="mx-auto max-w-md space-y-5 py-1">
      <p className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
        <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>{t("results.manual.privacy")}</span>
      </p>

      {formError ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <FormField label={t("results.manual.eventName")} error={errorOf("eventName")}>
        {(control) => (
          <TextInput
            {...control}
            value={values.eventName}
            maxLength={MAX_NAME_LENGTH + 20}
            placeholder={t("results.manual.eventNamePlaceholder")}
            onChange={(event) => set("eventName", event.target.value)}
          />
        )}
      </FormField>

      <FormField
        label={t("results.manual.raceName")}
        hint={t("results.manual.raceNameHint")}
        error={errorOf("raceName")}
      >
        {(control) => (
          <TextInput
            {...control}
            value={values.raceName}
            maxLength={MAX_NAME_LENGTH + 20}
            placeholder={t("results.manual.raceNamePlaceholder")}
            onChange={(event) => set("raceName", event.target.value)}
          />
        )}
      </FormField>

      <FormField label={t("results.manual.date")} error={errorOf("date")}>
        {(control) => (
          <TextInput
            {...control}
            type="date"
            min={EARLIEST_DATE}
            max={today}
            value={values.date}
            onChange={(event) => set("date", event.target.value)}
          />
        )}
      </FormField>

      <FormField
        label={t("results.manual.country")}
        hint={t("results.manual.optional")}
        error={errorOf("country")}
      >
        {(control) => (
          <TextInput
            {...control}
            value={values.country}
            maxLength={MAX_COUNTRY_LENGTH + 20}
            autoComplete="country-name"
            onChange={(event) => set("country", event.target.value)}
          />
        )}
      </FormField>

      <FormField label={t("results.manual.distance")} error={errorOf("distanceKm")}>
        {(control) => (
          <TextInput
            {...control}
            inputMode="decimal"
            className="num"
            placeholder="42.2"
            value={values.distanceKm}
            onChange={(event) => set("distanceKm", event.target.value)}
          />
        )}
      </FormField>

      <FormField label={t("results.manual.gain")} error={errorOf("gainM")}>
        {(control) => (
          <TextInput
            {...control}
            inputMode="numeric"
            className="num"
            placeholder="2500"
            value={values.gainM}
            onChange={(event) => set("gainM", event.target.value)}
          />
        )}
      </FormField>

      <fieldset className="grid gap-2" aria-describedby={statusId}>
        <legend className="mb-2 text-sm leading-none font-medium">
          {t("results.manual.outcome")}
        </legend>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {statusOptions.map((option) => (
            <label
              key={option.value}
              className={cn(
                "flex h-10 cursor-pointer items-center justify-center rounded-md text-base transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                values.status === option.value
                  ? "bg-card font-medium shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name="status"
                value={option.value}
                checked={values.status === option.value}
                onChange={() => set("status", option.value)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
        <p id={statusId} className="text-[0.8125rem] text-muted-foreground">
          {finished ? t("results.manual.finishedHint") : t("results.manual.dnfHint")}
        </p>
      </fieldset>

      {finished ? (
        <>
          <FormField
            label={t("results.manual.finishTime")}
            hint={t("results.manual.finishTimeHint")}
            error={errorOf("finishTime")}
          >
            {(control) => (
              <TextInput
                {...control}
                inputMode="numeric"
                className="num"
                placeholder="12:34:56"
                value={values.finishTime}
                onChange={(event) => set("finishTime", event.target.value)}
              />
            )}
          </FormField>

          <fieldset className="grid gap-3" aria-describedby={ranksId}>
            <legend className="mb-1 text-sm leading-none font-medium">
              {t("results.manual.ranksLegend")}
            </legend>
            <p id={ranksId} className="-mt-1 text-[0.8125rem] text-muted-foreground">
              {t("results.manual.ranksHint")}
            </p>
            {/* Place and field size side by side: three short rows, not six long ones. */}
            {RANKS.map((rank) => (
              <div key={rank.scope} className="grid grid-cols-2 items-start gap-3">
                {([rank.position, rank.finishers] as const).map((field) => (
                  <FormField
                    key={field}
                    label={t(`results.manual.${field}`)}
                    error={errorOf(field)}
                  >
                    {(control) => (
                      <TextInput
                        {...control}
                        inputMode="numeric"
                        className="num"
                        value={values[field]}
                        onChange={(event) => set(field, event.target.value)}
                      />
                    )}
                  </FormField>
                ))}
              </div>
            ))}
          </fieldset>
        </>
      ) : null}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        {onDelete ? (
          <Button
            type="button"
            variant="ghost"
            onClick={onDelete}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive sm:mr-auto"
          >
            <Trash2Icon aria-hidden />
            {t("results.manual.deleteConfirm")}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("results.manual.cancel")}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {result
            ? save.isPending
              ? t("results.manual.saving")
              : t("results.manual.save")
            : save.isPending
              ? t("results.manual.adding")
              : t("results.manual.add")}
        </Button>
      </div>
    </form>
  );
}
