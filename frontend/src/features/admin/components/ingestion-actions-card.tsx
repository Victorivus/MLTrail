import { CheckCircle2Icon, DownloadCloudIcon, RefreshCwIcon, TagsIcon } from "lucide-react";
import { useId, useState, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form/form-field";
import { ErrorState } from "@/components/states/error-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { isApiError } from "@/lib/api/errors";

import { useQueueIngestionRun, type IngestionJobRequest } from "../api";

// The API's patterns (mltrail.ingestion.livetrail); checked here only to catch slips early.
const EVENT_CODE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const RACE_CODE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38}[A-Za-z0-9])?$/;
const MIN_YEAR = 1990;
const MAX_YEAR = 2100;

type Job = IngestionJobRequest["kind"];

/** A server-side field error, wherever pydantic put it (with or without the union tag). */
function serverError(error: unknown, kind: Job, field: string): string | undefined {
  if (!isApiError(error)) return undefined;
  return error.fieldErrors[`${kind}.params.${field}`] ?? error.fieldErrors[`params.${field}`];
}

function Section({
  icon: Icon,
  title,
  body,
  children,
}: {
  icon: typeof RefreshCwIcon;
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-8">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
          {title}
        </h3>
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">{body}</p>
      </div>
      {children}
    </section>
  );
}

/** Buttons and forms that queue a sync, an import or a backfill for the worker. */
export function IngestionActionsCard() {
  const { t } = useTranslation("admin");
  const queue = useQueueIngestionRun();
  const [notice, setNotice] = useState<string | null>(null);

  const probeId = useId();
  const [probe, setProbe] = useState(true);
  const [eventCode, setEventCode] = useState("");
  const [year, setYear] = useState("");
  const [raceCode, setRaceCode] = useState("");
  const [raceId, setRaceId] = useState("");
  const [invalid, setInvalid] = useState<Set<string>>(new Set());

  const pendingKind = queue.isPending ? queue.variables.kind : undefined;
  const failedKind = queue.isError ? queue.variables.kind : undefined;

  function send(body: IngestionJobRequest, onQueued?: () => void) {
    setNotice(null);
    queue.mutate(body, {
      onSuccess: (run) => {
        setNotice(t("ingestion.actions.queued", { id: run.id }));
        onQueued?.();
      },
    });
  }

  function submitImport(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = eventCode.trim();
    const race = raceCode.trim();
    const yearValue = Number(year);
    const bad = new Set<string>();
    if (!EVENT_CODE.test(code)) bad.add("event");
    if (!Number.isInteger(yearValue) || yearValue < MIN_YEAR || yearValue > MAX_YEAR) {
      bad.add("year");
    }
    if (!RACE_CODE.test(race)) bad.add("race");
    setInvalid(bad);
    if (bad.size > 0) return;
    send(
      { kind: "import_race", params: { event_code: code, year: yearValue, race_code: race } },
      () => setRaceCode(""),
    );
  }

  function submitBackfill(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = Number(raceId);
    const bad = new Set<string>();
    if (!Number.isInteger(id) || id <= 0) bad.add("raceId");
    setInvalid(bad);
    if (bad.size > 0) return;
    send({ kind: "backfill_categories", params: { race_id: id } }, () => setRaceId(""));
  }

  const fieldError = (key: string, message: string, server?: string) =>
    invalid.has(key) ? message : server;
  const importError = (field: string) =>
    failedKind === "import_race" ? serverError(queue.error, "import_race", field) : undefined;
  const otherError =
    queue.error &&
    !importError("event_code") &&
    !importError("year") &&
    !importError("race_code") &&
    !(failedKind === "backfill_categories" && serverError(queue.error, failedKind, "race_id"));

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-terracotta-soft text-terracotta-soft-foreground">
          <DownloadCloudIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("ingestion.actions.title")}</CardTitle>
          <CardDescription>{t("ingestion.actions.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div aria-live="polite">
          {notice ? (
            <Alert variant="success">
              <CheckCircle2Icon aria-hidden />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        {otherError ? <ErrorState error={queue.error} compact className="py-2" /> : null}

        <Section
          icon={RefreshCwIcon}
          title={t("ingestion.actions.sync.title")}
          body={t("ingestion.actions.sync.body")}
        >
          <div className="space-y-4">
            <div className="flex items-start gap-2.5">
              <Checkbox
                id={probeId}
                checked={probe}
                onCheckedChange={(checked) => setProbe(checked === true)}
                className="mt-0.5"
              />
              <Label htmlFor={probeId} className="leading-snug font-normal">
                {t("ingestion.actions.sync.probe")}
              </Label>
            </div>
            <Button
              type="button"
              disabled={pendingKind === "sync_catalog"}
              onClick={() => send({ kind: "sync_catalog", params: { probe_current_year: probe } })}
            >
              <RefreshCwIcon aria-hidden />
              {pendingKind === "sync_catalog"
                ? t("ingestion.actions.sync.submitting")
                : t("ingestion.actions.sync.submit")}
            </Button>
          </div>
        </Section>

        <Separator />

        <Section
          icon={DownloadCloudIcon}
          title={t("ingestion.actions.import.title")}
          body={t("ingestion.actions.import.body")}
        >
          <form onSubmit={submitImport} noValidate className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]">
              <FormField
                label={t("ingestion.actions.import.event")}
                error={fieldError(
                  "event",
                  t("ingestion.actions.import.eventInvalid"),
                  importError("event_code"),
                )}
              >
                {(control) => (
                  <Input
                    {...control}
                    value={eventCode}
                    onChange={(event) => setEventCode(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="utmb"
                  />
                )}
              </FormField>
              <FormField
                label={t("ingestion.actions.import.year")}
                error={fieldError(
                  "year",
                  t("ingestion.actions.import.yearInvalid"),
                  importError("year"),
                )}
              >
                {(control) => (
                  <Input
                    {...control}
                    value={year}
                    onChange={(event) => setYear(event.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="2024"
                    className="num"
                  />
                )}
              </FormField>
              <FormField
                label={t("ingestion.actions.import.race")}
                error={fieldError(
                  "race",
                  t("ingestion.actions.import.raceInvalid"),
                  importError("race_code"),
                )}
              >
                {(control) => (
                  <Input
                    {...control}
                    value={raceCode}
                    onChange={(event) => setRaceCode(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="ccc"
                  />
                )}
              </FormField>
            </div>
            <Button type="submit" disabled={pendingKind === "import_race"}>
              <DownloadCloudIcon aria-hidden />
              {pendingKind === "import_race"
                ? t("ingestion.actions.import.submitting")
                : t("ingestion.actions.import.submit")}
            </Button>
          </form>
        </Section>

        <Separator />

        <Section
          icon={TagsIcon}
          title={t("ingestion.actions.backfill.title")}
          body={t("ingestion.actions.backfill.body")}
        >
          <form onSubmit={submitBackfill} noValidate className="space-y-4">
            <FormField
              label={t("ingestion.actions.backfill.race")}
              hint={t("ingestion.actions.backfill.raceHint")}
              error={fieldError(
                "raceId",
                t("ingestion.actions.backfill.raceInvalid"),
                failedKind === "backfill_categories"
                  ? serverError(queue.error, "backfill_categories", "race_id")
                  : undefined,
              )}
              className="max-w-56"
            >
              {(control) => (
                <Input
                  {...control}
                  value={raceId}
                  onChange={(event) => setRaceId(event.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  className="num"
                />
              )}
            </FormField>
            <Button
              type="submit"
              variant="outline"
              disabled={pendingKind === "backfill_categories"}
            >
              <TagsIcon aria-hidden />
              {pendingKind === "backfill_categories"
                ? t("ingestion.actions.backfill.submitting")
                : t("ingestion.actions.backfill.submit")}
            </Button>
          </form>
        </Section>
      </CardContent>
    </Card>
  );
}
