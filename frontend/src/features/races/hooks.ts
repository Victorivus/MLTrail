import { getRouteApi } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { RaceSearch } from "./search";

/** `value`, updated only after it has stopped changing for `delayMs`. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [value, delayMs]);
  return debounced;
}

/**
 * A text input mirrored into the URL: typing commits (debounced) through
 * `commit`; a change of `urlValue` from elsewhere (clear filters, back button)
 * replaces the text.
 */
export function useUrlText(
  urlValue: string | undefined,
  commit: (value: string | undefined) => void,
  delayMs: number,
): [string, (text: string) => void] {
  const [text, setText] = useState(urlValue ?? "");
  const [seen, setSeen] = useState(urlValue);
  const debounced = useDebouncedValue(text, delayMs);
  const debouncedValue = debounced.trim() || undefined;
  const committed = useRef(urlValue);

  // Adjust state while rendering (React's pattern for reacting to a changed prop):
  // a URL value that isn't what we typed came from elsewhere, so show it.
  if (urlValue !== seen) {
    setSeen(urlValue);
    if (urlValue !== debouncedValue) setText(urlValue ?? "");
  }

  useEffect(() => {
    if (debouncedValue !== committed.current) {
      committed.current = debouncedValue;
      commit(debouncedValue);
    }
  }, [debouncedValue, commit]);

  return [text, setText];
}

/** Whether a media query matches, kept in sync with the viewport. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof globalThis.matchMedia !== "function") return () => undefined;
      const media = globalThis.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => {
        media.removeEventListener("change", onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof globalThis.matchMedia === "function" && globalThis.matchMedia(query).matches,
    () => false,
  );
}

/** Phones get the per-runner card view instead of the wide table. */
export const PHONE_QUERY = "(max-width: 639px)";

const raceRoute = getRouteApi("/_app/races/$raceId");

/** The race page's id and URL state, plus a setter that merges into the search params. */
export function useRaceSearch() {
  const { raceId } = raceRoute.useParams();
  const search = raceRoute.useSearch();
  const navigate = raceRoute.useNavigate();
  const setSearch = useCallback(
    (
      patch: Partial<RaceSearch> | ((previous: RaceSearch) => Partial<RaceSearch>),
      { replace = true }: { replace?: boolean } = {},
    ) =>
      navigate({
        search: (previous) => ({
          ...previous,
          ...(typeof patch === "function" ? patch(previous) : patch),
        }),
        replace,
        resetScroll: false,
      }),
    [navigate],
  );
  return { raceId: Number(raceId), search, setSearch };
}
