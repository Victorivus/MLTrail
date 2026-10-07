import {
  FlagIcon,
  PlusIcon,
  Redo2Icon,
  RulerIcon,
  Undo2Icon,
  XIcon,
  EraserIcon,
} from "lucide-react";
import { useId, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDistance } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useEditor } from "../editor/context";
import { evenCuts, normalizeCuts } from "../lib/profile";
import { checkNewSplit } from "../lib/splits";

/** Parses "12.5" or "12,5" (km). */
function parseKm(value: string): number {
  return Number(value.trim().replace(",", "."));
}

export interface SplitToolbarProps {
  announce: (message: string) => void;
}

/** Keyboard-friendly split tools: waypoints, even split, add at km, undo/redo, clear. */
export function SplitToolbar({ announce }: SplitToolbarProps) {
  const { t } = useTranslation("courses");
  const { splits, dispatch, totalKm, course } = useEditor();
  const [every, setEvery] = useState("5");
  const [addAt, setAddAt] = useState("");
  const [error, setError] = useState<{ field: "even" | "add"; message: string } | null>(null);
  const id = useId();
  const waypointCuts = normalizeCuts(
    course.waypoints.map((waypoint) => waypoint.km),
    totalKm,
  );
  const totalLabel = formatDistance(totalKm, { fractionDigits: 2 });

  function replace(next: number[]) {
    dispatch({ type: "replace", splits: next });
    announce(t("tools.replaced", { count: next.length }));
  }

  function onEven(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const step = parseKm(every);
    if (!Number.isFinite(step) || step < 0.5 || step >= totalKm) {
      setError({ field: "even", message: t("tools.errors.even", { total: totalLabel }) });
      return;
    }
    setError(null);
    replace(evenCuts(totalKm, step));
  }

  function onAdd(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const km = parseKm(addAt);
    const check = checkNewSplit(splits.present, km, totalKm);
    if (check !== "ok") {
      setError({
        field: "add",
        message:
          check === "outside"
            ? t("tools.errors.outside", { total: totalLabel })
            : check === "tooClose"
              ? t("tools.errors.tooClose")
              : t("tools.errors.tooMany"),
      });
      return;
    }
    setError(null);
    dispatch({ type: "add", km });
    setAddAt("");
    announce(t("tools.added", { km: formatDistance(km, { fractionDigits: 2 }) }));
  }

  const evenError = error?.field === "even" ? error.message : undefined;
  const addError = error?.field === "add" ? error.message : undefined;

  return (
    <div role="group" aria-label={t("tools.label")} className="space-y-2">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Button
          variant="outline"
          size="sm"
          disabled={waypointCuts.length === 0}
          title={waypointCuts.length === 0 ? t("tools.noWaypoints") : undefined}
          onClick={() => replace(waypointCuts)}
        >
          <FlagIcon aria-hidden />
          {waypointCuts.length > 0
            ? t("tools.waypointsCount", { count: waypointCuts.length })
            : t("tools.waypoints")}
        </Button>

        <form onSubmit={onEven} className="flex items-center gap-1.5" noValidate>
          <label
            htmlFor={`${id}-even`}
            className="text-[0.8125rem] whitespace-nowrap text-muted-foreground"
          >
            {t("tools.even")}
          </label>
          <Input
            id={`${id}-even`}
            inputMode="decimal"
            value={every}
            onChange={(event) => setEvery(event.target.value)}
            aria-label={t("tools.evenLabel")}
            aria-invalid={evenError ? true : undefined}
            aria-describedby={evenError ? `${id}-error` : undefined}
            className="num h-8 w-16 text-right"
          />
          <span className="text-[0.8125rem] text-muted-foreground">{t("tools.evenUnit")}</span>
          <Button type="submit" variant="outline" size="sm">
            <RulerIcon aria-hidden />
            {t("tools.evenApply")}
          </Button>
        </form>

        <form onSubmit={onAdd} className="flex items-center gap-1.5" noValidate>
          <label
            htmlFor={`${id}-add`}
            className="text-[0.8125rem] whitespace-nowrap text-muted-foreground"
          >
            {t("tools.addAt")}
          </label>
          <Input
            id={`${id}-add`}
            inputMode="decimal"
            value={addAt}
            placeholder="0.0"
            onChange={(event) => setAddAt(event.target.value)}
            aria-label={t("tools.addAtLabel")}
            aria-invalid={addError ? true : undefined}
            aria-describedby={addError ? `${id}-error` : undefined}
            className="num h-8 w-20 text-right"
          />
          <span className="text-[0.8125rem] text-muted-foreground">{t("tools.evenUnit")}</span>
          <Button type="submit" variant="outline" size="sm">
            <PlusIcon aria-hidden />
            {t("tools.add")}
          </Button>
        </form>

        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={splits.past.length === 0}
            onClick={() => {
              dispatch({ type: "undo" });
              announce(t("tools.undone"));
            }}
            aria-label={t("tools.undo")}
            title={`${t("tools.undo")} (Ctrl+Z)`}
            aria-keyshortcuts="Control+Z Meta+Z"
          >
            <Undo2Icon aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={splits.future.length === 0}
            onClick={() => {
              dispatch({ type: "redo" });
              announce(t("tools.redone"));
            }}
            aria-label={t("tools.redo")}
            title={`${t("tools.redo")} (Ctrl+Shift+Z)`}
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
          >
            <Redo2Icon aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={splits.present.length === 0}
            onClick={() => {
              dispatch({ type: "clear" });
              announce(t("tools.cleared"));
            }}
          >
            <EraserIcon aria-hidden />
            {t("tools.clear")}
          </Button>
        </div>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[0.8125rem] text-destructive">
          {error.message}
        </p>
      ) : null}
    </div>
  );
}

/** The splits as removable chips: a touch- and screen-reader-friendly view of the handles. */
export function SplitChips({ announce }: SplitToolbarProps) {
  const { t } = useTranslation("courses");
  const { splits, dispatch } = useEditor();
  if (splits.present.length === 0) {
    return <p className="text-[0.8125rem] text-muted-foreground">{t("tools.noSplits")}</p>;
  }
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t("tools.splits")}>
      {splits.present.map((km, index) => {
        const label = formatDistance(km, { fractionDigits: 2 });
        return (
          <li key={`${km}-${index}`}>
            <span
              className={cn(
                "num inline-flex h-7 items-center gap-1 rounded-full border bg-card pr-1 pl-2.5 text-xs font-medium",
              )}
            >
              <span className="text-muted-foreground">{index + 1}</span>
              <span>{label}</span>
              <button
                type="button"
                className="ml-0.5 inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                aria-label={t("tools.removeSplit", { km: label })}
                onClick={() => {
                  dispatch({ type: "remove", index });
                  announce(t("tools.removed", { km: label }));
                }}
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
