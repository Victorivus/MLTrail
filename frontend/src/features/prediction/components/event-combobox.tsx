import { CheckIcon, ChevronsUpDownIcon, SearchIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import type { PickerEvent } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

import { filterEvents, searchable } from "../lib/events";

/** Options rendered at once: enough to scroll, few enough to stay instant on a phone. */
const MAX_OPTIONS = 50;

/**
 * A searchable event list (WAI-ARIA combobox with a listbox popup). Focus stays in
 * the input; the arrow keys move the active option, Enter picks it, Escape closes.
 */
export function EventCombobox({
  events,
  selected,
  onSelect,
  labelledBy,
}: {
  events: readonly PickerEvent[];
  selected: PickerEvent | undefined;
  onSelect: (event: PickerEvent) => void;
  labelledBy: string;
}) {
  const { t } = useTranslation("prediction");
  const id = useId();
  const listId = `${id}-list`;
  const hintId = `${id}-hint`;
  const listRef = useRef<HTMLUListElement>(null);
  // null: not editing, the input shows the selected event's name.
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const index = useMemo(() => searchable(events), [events]);
  const matches = useMemo(() => filterEvents(index, text ?? ""), [index, text]);
  const shown = matches.slice(0, MAX_OPTIONS);
  const activeIndex = Math.min(active, shown.length - 1);
  const optionId = (k: number) => `${id}-option-${k}`;

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    listRef.current
      ?.querySelector(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  function choose(event: PickerEvent) {
    onSelect(event);
    setText(null);
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) {
          setOpen(true);
          setActive(0);
        } else {
          setActive(Math.min(activeIndex + 1, shown.length - 1));
        }
        break;
      case "ArrowUp":
        e.preventDefault();
        setOpen(true);
        setActive(Math.max(activeIndex - 1, 0));
        break;
      case "Enter": {
        const event = open ? shown[activeIndex] : undefined;
        if (event) {
          e.preventDefault();
          choose(event);
        }
        break;
      }
      case "Escape":
        if (open) {
          e.preventDefault();
          setOpen(false);
        } else if (text !== null) {
          e.preventDefault();
          setText(null);
        }
        break;
    }
  }

  const expanded = open && (shown.length > 0 || text !== null);

  return (
    <div className="relative max-w-xl">
      <div className="relative">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          type="text"
          role="combobox"
          aria-labelledby={labelledBy}
          aria-describedby={hintId}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={expanded && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("event.placeholder")}
          value={text ?? selected?.name ?? ""}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            // Typed text that wasn't picked goes back to the current choice.
            setOpen(false);
            setText(null);
          }}
          className="h-12 w-full rounded-xl border border-input bg-card pr-10 pl-10 text-[0.9375rem] shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
        <ChevronsUpDownIcon
          className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
      </div>
      <p id={hintId} className="mt-2 text-[0.8125rem] text-muted-foreground">
        {t("event.hint")}
      </p>
      <div
        className={cn(
          "absolute inset-x-0 top-13 z-30 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg",
          !expanded && "hidden",
        )}
      >
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-labelledby={labelledBy}
          className="max-h-80 overflow-y-auto p-1"
          // Keep focus in the input when an option is clicked.
          onMouseDown={(e) => e.preventDefault()}
        >
          {shown.map((event, k) => {
            const isSelected = event.code === selected?.code;
            return (
              <li
                key={event.code}
                id={optionId(k)}
                data-index={k}
                role="option"
                aria-selected={isSelected}
                onClick={() => choose(event)}
                onMouseMove={() => k !== activeIndex && setActive(k)}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5",
                  k === activeIndex && "bg-accent text-accent-foreground",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{event.name}</span>
                  <span className="num block text-[0.8125rem] text-muted-foreground">
                    {t("event.meta", { count: event.races.length, year: event.year })}
                  </span>
                </span>
                {isSelected ? <CheckIcon className="size-4 text-primary" aria-hidden /> : null}
              </li>
            );
          })}
        </ul>
        {shown.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            {t("event.noMatch", { query: text ?? "" })}
          </p>
        ) : matches.length > shown.length ? (
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            {t("event.more", { shown: shown.length, total: matches.length })}
          </p>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {expanded ? t("event.results", { count: matches.length }) : ""}
      </p>
    </div>
  );
}
