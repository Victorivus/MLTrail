import {
  CheckIcon,
  LoaderCircleIcon,
  SearchIcon,
  SearchXIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SearchHit } from "@/lib/api/schema";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

import { MIN_SEARCH_LENGTH, useClaimResult, useResultSearch, useUnclaimResult } from "../api";
import { raceFacts, runnerName, useEventLabel } from "../labels";
import { ResultOutcome } from "./result-outcome";

export interface ResultSearchProps {
  /** What's in the box (updates on every keystroke). */
  value: string;
  onChange: (value: string) => void;
  /** The debounced term actually searched. */
  term: string;
  /** Result ids the user has claimed. */
  claimedIds: ReadonlySet<number>;
  /** In its own card (default) or bare, inside a dialog that already titles it. */
  framed?: boolean;
}

function HitRow({ hit, claimed }: { hit: SearchHit; claimed: boolean }) {
  const { t } = useTranslation("me");
  const eventLabel = useEventLabel();
  const claim = useClaimResult();
  const unclaim = useUnclaimResult();
  const runner = runnerName(hit);
  const event = eventLabel(hit.event);
  const facts = raceFacts(hit, { withDate: true });

  const onError = () =>
    toast({
      variant: "destructive",
      title: t("toast.actionFailed"),
      description: t("results.search.claimFailed"),
    });

  function toggle() {
    if (claimed) unclaim.mutate(hit.result_id, { onError });
    else claim.mutate(hit, { onError });
  }

  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className={cn(
            "hidden size-9 shrink-0 items-center justify-center rounded-full transition-colors sm:flex",
            claimed
              ? "bg-primary-soft text-primary-soft-foreground"
              : "bg-muted text-muted-foreground",
          )}
          aria-hidden
        >
          {claimed ? <CheckIcon className="size-4" /> : <UserRoundIcon className="size-4" />}
        </span>
        <div className="min-w-0">
          <p className="flex min-w-0 items-baseline gap-2 text-sm font-medium">
            <span className="truncate">{runner}</span>
            <span className="num shrink-0 text-xs font-normal text-muted-foreground">
              {t("bib", { bib: hit.bib })}
            </span>
          </p>
          <p className="mt-0.5 truncate text-[0.8125rem] text-muted-foreground">
            <span className="text-foreground/80">{event}</span>
            <span aria-hidden> · </span>
            {hit.race_name}
          </p>
          {facts.length > 0 ? (
            <p className="num mt-0.5 truncate text-xs text-muted-foreground">{facts.join(" · ")}</p>
          ) : null}
        </div>
      </div>
      <ResultOutcome
        status={hit.status}
        finishSeconds={hit.finish_seconds}
        position={hit.position}
      />
      <Button
        type="button"
        size="sm"
        variant={claimed ? "secondary" : "outline"}
        aria-pressed={claimed}
        aria-label={t("results.search.thisIsMeLabel", { runner, race: hit.race_name, event })}
        onClick={toggle}
        className={cn(
          "col-span-2 sm:col-span-1",
          claimed &&
            "bg-primary-soft text-primary-soft-foreground ring-1 ring-primary/20 hover:bg-primary-soft/80",
        )}
      >
        {claimed ? <CheckIcon aria-hidden /> : <UserRoundIcon aria-hidden />}
        {t("results.search.thisIsMe")}
      </Button>
    </li>
  );
}

export function ResultSearch({
  value,
  onChange,
  term,
  claimedIds,
  framed = true,
}: ResultSearchProps) {
  const { t } = useTranslation("me");
  const inputId = useId();
  const hintId = useId();
  const active = term.trim().length >= MIN_SEARCH_LENGTH;
  const search = useResultSearch(active ? term : "");
  const typing = value.trim() !== term.trim();
  const busy = active && (search.isFetching || typing);

  let body;
  if (!active) {
    body = (
      <EmptyState
        icon={SearchIcon}
        tone="muted"
        title={t("results.search.idleTitle")}
        description={t("results.search.idleBody")}
        className="py-12"
      />
    );
  } else if (search.isPending) {
    body = (
      <>
        <LoadingAnnouncement />
        <ListSkeleton rows={4} />
      </>
    );
  } else if (search.isError) {
    body = (
      <ErrorState
        error={search.error}
        compact
        onRetry={() => void search.refetch()}
        retrying={search.isFetching}
      />
    );
  } else if (search.data.length === 0) {
    body = (
      <EmptyState
        icon={SearchXIcon}
        tone="muted"
        title={t("results.search.emptyTitle", { q: term.trim() })}
        description={t("results.search.emptyBody")}
        className="py-12"
      />
    );
  } else {
    body = (
      <ul
        aria-label={t("results.search.listLabel")}
        className={cn("divide-y transition-opacity", search.isPlaceholderData && "opacity-60")}
      >
        {search.data.map((hit) => (
          <HitRow key={hit.result_id} hit={hit} claimed={claimedIds.has(hit.result_id)} />
        ))}
      </ul>
    );
  }

  const field = (
    <div className="space-y-2">
      <Label htmlFor={inputId}>{t("results.search.label")}</Label>
      <div className="relative">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id={inputId}
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t("results.search.placeholder")}
          aria-describedby={hintId}
          autoComplete="off"
          spellCheck={false}
          className="h-11 pr-10 pl-9 [&::-webkit-search-cancel-button]:hidden"
        />
        <span className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center">
          {busy ? (
            <LoaderCircleIcon
              className="m-2 size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
          ) : value ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onChange("")}
              aria-label={t("results.search.clear")}
            >
              <XIcon aria-hidden />
            </Button>
          ) : null}
        </span>
      </div>
      <p id={hintId} className="num text-xs text-muted-foreground" aria-live="polite">
        {active && search.data && !typing
          ? t("results.search.count", { count: search.data.length, q: term.trim() })
          : busy
            ? t("results.search.searching")
            : t("results.search.hint")}
      </p>
    </div>
  );

  if (!framed) {
    return (
      <div className="space-y-4">
        {field}
        {body}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("results.search.title")}</CardTitle>
        <CardDescription>{t("results.search.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {field}
        {body}
      </CardContent>
    </Card>
  );
}
