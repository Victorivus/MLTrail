import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import type { SearchHit } from "@/lib/api/schema";
import { formatDate, formatDuration } from "@/lib/format";
import { toast } from "@/lib/toast";

import { useClaimResult, useDismissSuggestion, useResultSuggestions } from "../api";
import { useEventLabel } from "../labels";

/** "We found N more results that look like yours", one click to add each or all. */
export function Suggestions() {
  const { t } = useTranslation("me");
  const eventLabel = useEventLabel();
  const suggestions = useResultSuggestions();
  const claim = useClaimResult();
  const dismiss = useDismissSuggestion();
  const items = suggestions.data ?? [];
  if (items.length === 0) return null;

  const onError = () =>
    toast({
      variant: "destructive",
      title: t("toast.actionFailed"),
      description: t("results.search.claimFailed"),
    });
  const add = (hit: SearchHit) => claim.mutate(hit, { onError });
  const notMe = (hit: SearchHit) => dismiss.mutate(hit.result_id, { onError });

  return (
    <section className="space-y-3 rounded-2xl bg-primary-soft/70 p-4 ring-1 ring-primary/15 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">
            {t("results.suggestions.title", { count: items.length })}
          </h2>
          <p className="text-[0.8125rem] text-muted-foreground">{t("results.suggestions.body")}</p>
        </div>
        {items.length > 1 ? (
          <Button type="button" size="sm" onClick={() => items.forEach(add)}>
            {t("results.suggestions.addAll")}
          </Button>
        ) : null}
      </div>
      <ul aria-label={t("results.suggestions.listLabel")} className="space-y-2">
        {items.map((hit) => {
          const event = eventLabel(hit.event);
          return (
            <li
              key={hit.result_id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-card px-4 py-2.5 ring-1 ring-border/70"
            >
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className="truncate text-sm font-semibold">{hit.race_name}</p>
                <p className="truncate text-[0.8125rem] text-muted-foreground">
                  {event}
                  {hit.race_start_at ? ` · ${formatDate(hit.race_start_at)}` : ""}
                </p>
              </div>
              <span className="num text-sm">
                {hit.status === "finished"
                  ? formatDuration(hit.finish_seconds)
                  : t(`status.${hit.status}`)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => notMe(hit)}
                aria-label={t("results.suggestions.notMeLabel", { race: hit.race_name, event })}
                className="text-muted-foreground"
              >
                {t("results.suggestions.notMe")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => add(hit)}
                aria-label={t("results.suggestions.addLabel", { race: hit.race_name, event })}
              >
                {t("results.suggestions.add")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
