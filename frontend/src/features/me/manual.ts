/**
 * The "Add manually" form's values and checks: what the user typed, turned into the
 * request body, or which message to show next to which field. Mirrors the API's limits
 * (it checks again), so most slips are caught before a round trip. Pure, so it is unit-tested.
 */
import { MAX_FINISH_SECONDS, parseFinishTime } from "@/features/races/lib/time";
import type { ManualResultIn, MyResult } from "@/lib/api/schema";

export const MAX_NAME_LENGTH = 120;
export const MAX_COUNTRY_LENGTH = 60;
export const MAX_DISTANCE_KM = 1000;
export const MAX_GAIN_M = 50_000;
export const MAX_PLACE = 100_000;
export const EARLIEST_DATE = "1970-01-01";

export type ManualStatus = ManualResultIn["status"];

/** Every field as typed: text, so half-typed numbers survive re-renders. */
export interface ManualValues {
  eventName: string;
  raceName: string;
  /** "YYYY-MM-DD", from the date input. */
  date: string;
  country: string;
  distanceKm: string;
  gainM: string;
  status: ManualStatus;
  /** "H:MM:SS" or "H:MM". */
  finishTime: string;
  position: string;
  finishers: string;
  sexPosition: string;
  sexFinishers: string;
  categoryPosition: string;
  categoryFinishers: string;
}

export type ManualField = keyof ManualValues;

export type ManualError =
  | "required"
  | "tooLong"
  | "dateRange"
  | "number"
  | "distanceRange"
  | "gainRange"
  | "timeFormat"
  | "timeRange"
  | "placeRange"
  | "positionPastField"
  | "positionPastOverall"
  | "fieldPastRace";

export type ManualErrors = Partial<Record<ManualField, ManualError>>;

export const EMPTY_MANUAL: ManualValues = {
  eventName: "",
  raceName: "",
  date: "",
  country: "",
  distanceKm: "",
  gainM: "",
  status: "finished",
  finishTime: "",
  position: "",
  finishers: "",
  sexPosition: "",
  sexFinishers: "",
  categoryPosition: "",
  categoryFinishers: "",
};

/** The three places a runner can give, each with its field size: overall, sex, category. */
export const RANKS = [
  { scope: "overall", position: "position", finishers: "finishers" },
  { scope: "sex", position: "sexPosition", finishers: "sexFinishers" },
  { scope: "category", position: "categoryPosition", finishers: "categoryFinishers" },
] as const satisfies readonly { scope: string; position: ManualField; finishers: ManualField }[];

type RankField = (typeof RANKS)[number]["position" | "finishers"];

/** The API's field names, for mapping its field errors back onto the form. */
export const API_FIELDS: Record<keyof ManualResultIn, ManualField> = {
  event_name: "eventName",
  race_name: "raceName",
  race_date: "date",
  country: "country",
  distance_km: "distanceKm",
  elevation_gain_m: "gainM",
  status: "status",
  finish_seconds: "finishTime",
  position: "position",
  finishers: "finishers",
  sex_position: "sexPosition",
  sex_finishers: "sexFinishers",
  category_position: "categoryPosition",
  category_finishers: "categoryFinishers",
};

/** "15:02:00": hours unbounded, so it parses back with parseFinishTime. */
function clockText(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
}

function optional(value: number | null): string {
  return value === null ? "" : String(value);
}

/** The form, filled in from a result the user added earlier. */
export function valuesFrom(result: MyResult): ManualValues {
  return {
    eventName: result.event.name,
    raceName: result.race_name,
    // Stored as midnight UTC of the race day.
    date: result.race_start_at ? result.race_start_at.slice(0, 10) : "",
    country: result.event.country ?? "",
    distanceKm: result.distance_km === null ? "" : String(result.distance_km),
    gainM: result.elevation_gain_m === null ? "" : String(result.elevation_gain_m),
    status: result.status === "dnf" ? "dnf" : "finished",
    finishTime: result.finish_seconds === null ? "" : clockText(result.finish_seconds),
    position: result.position === null ? "" : String(result.position),
    finishers: result.finishers > 0 ? String(result.finishers) : "",
    sexPosition: optional(result.sex_position),
    sexFinishers: optional(result.sex_finishers),
    categoryPosition: optional(result.category_position),
    categoryFinishers: optional(result.category_finishers),
  };
}

/** Today in the user's calendar, as the date input writes it. */
export function localToday(now: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** "100.5" or "100,5" km. */
function decimal(text: string): number | null {
  const value = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}

/** "2400", "2,400", "2.400" or "2 400". */
function whole(text: string): number | null {
  const value = text.trim().replace(/[\s,.'\u00a0\u202f]/g, "");
  return /^\d+$/.test(value) ? Number(value) : null;
}

/** The request body, or the first problem with each field. */
export function validateManual(
  values: ManualValues,
  today: string = localToday(),
): { body: ManualResultIn } | { errors: ManualErrors } {
  const errors: ManualErrors = {};

  const name = (field: "eventName" | "raceName" | "country", max: number, required: boolean) => {
    const value = values[field].trim();
    if (!value) {
      if (required) errors[field] = "required";
      return null;
    }
    if (value.length > max) errors[field] = "tooLong";
    return value;
  };
  const eventName = name("eventName", MAX_NAME_LENGTH, true);
  const raceName = name("raceName", MAX_NAME_LENGTH, true);
  const country = name("country", MAX_COUNTRY_LENGTH, false);

  if (!values.date) errors.date = "required";
  // ISO dates compare as strings.
  else if (values.date < EARLIEST_DATE || values.date > today) errors.date = "dateRange";

  const number = (
    field: "distanceKm" | "gainM" | RankField,
    parse: (text: string) => number | null,
    ok: (value: number) => boolean,
    range: ManualError,
    required: boolean,
  ) => {
    if (!values[field].trim()) {
      if (required) errors[field] = "required";
      return null;
    }
    const value = parse(values[field]);
    if (value === null) errors[field] = "number";
    else if (!ok(value)) errors[field] = range;
    return value;
  };
  const distanceKm = number(
    "distanceKm",
    decimal,
    (km) => km >= 0.1 && km <= MAX_DISTANCE_KM,
    "distanceRange",
    true,
  );
  const gainM = number("gainM", whole, (m) => m <= MAX_GAIN_M, "gainRange", true);

  const finished = values.status === "finished";
  let finishSeconds: number | null = null;
  const ranks: Partial<Record<RankField, number | null>> = {};
  if (finished) {
    if (!values.finishTime.trim()) errors.finishTime = "required";
    else {
      finishSeconds = parseFinishTime(values.finishTime);
      if (finishSeconds === null) errors.finishTime = "timeFormat";
      else if (finishSeconds <= 0 || finishSeconds > MAX_FINISH_SECONDS) {
        errors.finishTime = "timeRange";
      }
    }
    const place = (n: number) => n >= 1 && n <= MAX_PLACE;
    for (const rank of RANKS) {
      ranks[rank.position] = number(rank.position, whole, place, "placeRange", false);
      ranks[rank.finishers] = number(rank.finishers, whole, place, "placeRange", false);
    }
    // Only numbers that passed their own checks are compared.
    const valid = (field: RankField) => (errors[field] ? null : (ranks[field] ?? null));
    const overall = valid("position");
    const field = valid("finishers");
    for (const rank of RANKS) {
      const at = valid(rank.position);
      const of = valid(rank.finishers);
      if (at !== null && of !== null && at > of) errors[rank.position] = "positionPastField";
      else if (rank.scope !== "overall") {
        // Your sex and category are part of the whole field.
        if (at !== null && overall !== null && at > overall) {
          errors[rank.position] = "positionPastOverall";
        }
        if (of !== null && field !== null && of > field) errors[rank.finishers] = "fieldPastRace";
      }
    }
  }
  const rank = (key: RankField) => (finished ? (ranks[key] ?? null) : null);

  if (Object.keys(errors).length > 0) return { errors };
  return {
    body: {
      event_name: eventName ?? "",
      race_name: raceName ?? "",
      race_date: values.date,
      country,
      distance_km: distanceKm ?? 0,
      elevation_gain_m: gainM ?? 0,
      status: values.status,
      // A DNF has no time or place.
      finish_seconds: finished ? finishSeconds : null,
      position: rank("position"),
      finishers: rank("finishers"),
      sex_position: rank("sexPosition"),
      sex_finishers: rank("sexFinishers"),
      category_position: rank("categoryPosition"),
      category_finishers: rank("categoryFinishers"),
    },
  };
}
