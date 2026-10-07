import { Link } from "@tanstack/react-router";
import {
  ChartLineIcon,
  LocateFixedIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  SearchXIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useId, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RaceDetail, RaceResults } from "@/lib/api/schema";
import { formatCount } from "@/lib/format";

import { useMyResultIds } from "../api";
import { Segmented, SelectField, SwitchField } from "../components/controls";
import { PHONE_QUERY, useMediaQuery, useRaceSearch, useUrlText } from "../hooks";
import { distinctValues, hasFilters, RESULT_STATUSES, type RunnerRow } from "../lib/rows";
import { DISPLAY_MODES, MAX_SELECTED, toggleId, type DisplayMode } from "../search";
import { ResultsTable, type ResultsTableHandle } from "./results-table";
import { RunnerCards } from "./runner-cards";
import { useResultsModel } from "./use-results-model";

const NO_ROWS: RunnerRow[] = [];

export function ResultsTab({ race, results }: { race: RaceDetail; results: RaceResults }) {
  const { t } = useTranslation("races");
  const { raceId, search, setSearch } = useRaceSearch();
  const model = useResultsModel(race, results, search);
  const ownIds = useMyResultIds(raceId);
  const phone = useMediaQuery(PHONE_QUERY);
  const tableRef = useRef<ResultsTableHandle>(null);

  const ownRows = useMemo(
    () => (ownIds.size > 0 ? model.rows.filter((row) => ownIds.has(row.id)) : NO_ROWS),
    [model.rows, ownIds],
  );
  const pinned = search.pin === true && ownRows.length > 0 ? ownRows : NO_ROWS;
  const selected = search.sel ?? NO_IDS;

  const toggleSelected = useCallback(
    (id: number) => {
      void setSearch((previous) => ({ sel: toggleId(previous.sel, id) }));
    },
    [setSearch],
  );

  if (model.rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-card">
        <EmptyState
          icon={SearchXIcon}
          tone="muted"
          headingLevel={2}
          title={t("table.noResultsTitle")}
          description={t("table.noResultsBody")}
        />
      </div>
    );
  }

  const ownVisible = ownRows.some((row) => model.filtered.includes(row));
  const Body = phone ? RunnerCards : ResultsTable;

  return (
    <div className="space-y-4">
      <Toolbar model={model} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.8125rem]">
        <p className="num text-muted-foreground">
          {t("filters.showing", {
            shown: formatCount(model.filtered.length),
            total: formatCount(model.rows.length),
          })}
        </p>
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <span className="num text-muted-foreground underline decoration-dotted underline-offset-[3px]">
            12:34:56
          </span>
          <span>{t("table.legendEstimated")}</span>
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {selected.length > 0 ? (
            <span className="flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-3">
              <span className="num">
                {t("table.selectedCount", { count: selected.length, max: MAX_SELECTED })}
              </span>
              <Button asChild variant="ghost" size="sm" className="h-7 px-2">
                <Link
                  to="/races/$raceId"
                  params={{ raceId: String(raceId) }}
                  search={(previous) => ({ ...previous, tab: "charts" })}
                >
                  <ChartLineIcon aria-hidden />
                  {t("table.viewOnChart")}
                </Link>
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                aria-label={t("table.clearSelection")}
                onClick={() => void setSearch({ sel: undefined })}
              >
                <XIcon aria-hidden />
              </Button>
            </span>
          ) : null}
          {ownRows.length > 0 ? (
            <>
              <Button
                variant="outline"
                size="sm"
                aria-pressed={search.pin === true}
                onClick={() => void setSearch({ pin: search.pin ? undefined : true })}
              >
                {search.pin ? <PinOffIcon aria-hidden /> : <PinIcon aria-hidden />}
                {search.pin ? t("table.unpinMine") : t("table.pinMine")}
              </Button>
              {ownVisible && !search.pin ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const own = ownRows[0];
                    if (own) tableRef.current?.scrollToRunner(own.id);
                  }}
                >
                  <LocateFixedIcon aria-hidden />
                  {t("table.jumpToMine")}
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {model.filtered.length === 0 && pinned.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card">
          <EmptyState
            icon={SearchXIcon}
            tone="muted"
            headingLevel={2}
            title={t("filters.noMatchTitle")}
            description={t("filters.noMatchBody")}
            action={
              <Button
                variant="outline"
                onClick={() =>
                  void setSearch({
                    q: undefined,
                    sex: undefined,
                    cat: undefined,
                    status: undefined,
                  })
                }
              >
                {t("filters.clear")}
              </Button>
            }
          />
        </div>
      ) : (
        <Body
          model={model}
          raceName={race.name}
          ownIds={ownIds}
          pinned={pinned}
          selected={selected}
          onToggleSelected={toggleSelected}
          handle={tableRef}
        />
      )}
    </div>
  );
}

const NO_IDS: number[] = [];

function Toolbar({ model }: { model: ReturnType<typeof useResultsModel> }) {
  const { t } = useTranslation("races");
  const { search, setSearch } = useRaceSearch();
  const commitQuery = useCallback((q: string | undefined) => void setSearch({ q }), [setSearch]);
  const [text, setText] = useUrlText(search.q, commitQuery, 200);
  const searchId = useId();

  const sexes = useMemo(() => distinctValues(model.rows, (row) => row.sex), [model.rows]);
  const categories = useMemo(
    () =>
      distinctValues(
        search.sex ? model.rows.filter((row) => row.sex === search.sex) : model.rows,
        (row) => row.category,
      ),
    [model.rows, search.sex],
  );
  const statuses = useMemo(
    () => RESULT_STATUSES.filter((status) => model.rows.some((row) => row.status === status)),
    [model.rows],
  );
  const filtered = hasFilters({
    sex: search.sex,
    category: search.cat,
    status: search.status,
    query: search.q,
  });

  const modes = DISPLAY_MODES.map((mode) => ({
    value: mode,
    label: t(`display.${mode}`),
    hint:
      mode === "clock" && model.startMs === null ? t("display.noStart") : t(`display.${mode}Hint`),
    disabled: mode === "clock" && model.startMs === null,
  }));

  return (
    <div className="space-y-3 rounded-xl border bg-card p-3 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] sm:p-4">
      <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
        <div className="col-span-2 grid gap-1 sm:w-64">
          <label htmlFor={searchId} className="text-xs font-medium text-muted-foreground">
            {t("filters.search")}
          </label>
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id={searchId}
              type="search"
              value={text}
              autoComplete="off"
              placeholder={t("filters.searchPlaceholder")}
              onChange={(event) => {
                setText(event.target.value);
              }}
              className="h-9 pl-8"
            />
          </div>
        </div>
        <SelectField
          label={t("filters.sex")}
          value={search.sex ?? ""}
          onChange={(value) => void setSearch({ sex: value || undefined, cat: undefined })}
          className="sm:w-28"
        >
          <option value="">{t("filters.any")}</option>
          {sexes.map((sex) => (
            <option key={sex} value={sex}>
              {sex === "M" || sex === "F" ? t(`filters.sexValue.${sex}`) : sex}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("filters.category")}
          value={search.cat ?? ""}
          onChange={(value) => void setSearch({ cat: value || undefined })}
          className="sm:w-32"
        >
          <option value="">{t("filters.any")}</option>
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("filters.status")}
          value={search.status ?? ""}
          onChange={(value) =>
            void setSearch({ status: RESULT_STATUSES.find((status) => status === value) })
          }
          className="col-span-2 sm:w-36"
        >
          <option value="">{t("filters.any")}</option>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {t(`status.long.${status}`)}
            </option>
          ))}
        </SelectField>
        {filtered ? (
          <Button
            variant="ghost"
            size="sm"
            className="col-span-2 h-9 justify-self-start"
            onClick={() => {
              setText("");
              void setSearch({ q: undefined, sex: undefined, cat: undefined, status: undefined });
            }}
          >
            <XIcon aria-hidden />
            {t("filters.clear")}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 border-t pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <Segmented<DisplayMode>
            label={t("display.label")}
            hideLabel
            value={model.mode}
            options={modes}
            onChange={(view) => void setSearch({ view: view === "elapsed" ? undefined : view })}
            className="w-full sm:w-auto"
          />
          <p className="text-xs text-muted-foreground">{t(`display.${model.mode}Hint`)}</p>
        </div>
        {model.waves ? (
          <SwitchField
            label={t("display.realTime")}
            description={t("display.realTimeHint")}
            checked={model.realTime}
            onChange={(real) => void setSearch({ real: real ? true : undefined })}
          />
        ) : null}
      </div>
    </div>
  );
}
