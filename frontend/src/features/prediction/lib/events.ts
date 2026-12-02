import type { PickerEvent, PickerRace } from "@/lib/api/schema";

/** Lower case without diacritics: "Réunion" → "reunion". */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export interface SearchableEvent {
  event: PickerEvent;
  haystack: string;
}

/** Folds every name once, not on each keystroke. */
export function searchable(events: readonly PickerEvent[]): SearchableEvent[] {
  return events.map((event) => ({ event, haystack: fold(`${event.name} ${event.code}`) }));
}

/** Events whose name or code contains every word of the query, accents and case aside. */
export function filterEvents(events: readonly SearchableEvent[], query: string): PickerEvent[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return events
    .filter(({ haystack }) => words.every((word) => haystack.includes(word)))
    .map(({ event }) => event);
}

/** The prediction splits the course at its checkpoints: it needs a start and a finish. */
export function isPredictable(race: PickerRace): boolean {
  return race.control_points >= 2;
}
