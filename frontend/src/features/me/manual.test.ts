import { describe, expect, it } from "vitest";

import type { MyResult } from "@/lib/api/schema";

import { EMPTY_MANUAL, validateManual, valuesFrom, type ManualValues } from "./manual";

const TODAY = "2026-12-02";

const FILLED: ManualValues = {
  eventName: " Ultra des Fagnes ",
  raceName: "100K",
  date: "2024-06-15",
  country: "",
  distanceKm: "100,5",
  gainM: "2.400",
  status: "finished",
  finishTime: "15:02",
  position: "42",
  finishers: "380",
  sexPosition: "9",
  sexFinishers: "61",
  categoryPosition: "",
  categoryFinishers: "",
};

describe("manual result form", () => {
  it("turns what was typed into the request", () => {
    expect(validateManual(FILLED, TODAY)).toEqual({
      body: {
        event_name: "Ultra des Fagnes",
        race_name: "100K",
        race_date: "2024-06-15",
        country: null,
        distance_km: 100.5,
        elevation_gain_m: 2400,
        status: "finished",
        finish_seconds: 15 * 3600 + 2 * 60,
        position: 42,
        finishers: 380,
        sex_position: 9,
        sex_finishers: 61,
        category_position: null,
        category_finishers: null,
      },
    });
  });

  it("asks for every required field", () => {
    expect(validateManual(EMPTY_MANUAL, TODAY)).toEqual({
      errors: {
        eventName: "required",
        raceName: "required",
        date: "required",
        distanceKm: "required",
        gainM: "required",
        finishTime: "required",
      },
    });
  });

  it.each<[Partial<ManualValues>, Partial<Record<keyof ManualValues, string>>]>([
    [{ eventName: "x".repeat(121) }, { eventName: "tooLong" }],
    [{ date: "1969-12-31" }, { date: "dateRange" }],
    [{ date: "2026-12-03" }, { date: "dateRange" }],
    [{ distanceKm: "ten" }, { distanceKm: "number" }],
    [{ distanceKm: "0" }, { distanceKm: "distanceRange" }],
    [{ distanceKm: "1000.5" }, { distanceKm: "distanceRange" }],
    [{ gainM: "-10" }, { gainM: "number" }],
    [{ gainM: "60000" }, { gainM: "gainRange" }],
    [{ finishTime: "15h02" }, { finishTime: "timeFormat" }],
    [{ finishTime: "0:00:00" }, { finishTime: "timeRange" }],
    [{ finishTime: "337:00:00" }, { finishTime: "timeRange" }],
    [{ position: "0" }, { position: "placeRange" }],
    [{ position: "381" }, { position: "positionPastField" }],
    [{ sexPosition: "62" }, { sexPosition: "positionPastField" }],
    [{ categoryPosition: "5", categoryFinishers: "4" }, { categoryPosition: "positionPastField" }],
    [{ sexPosition: "43", sexFinishers: "" }, { sexPosition: "positionPastOverall" }],
    [{ categoryPosition: "43" }, { categoryPosition: "positionPastOverall" }],
    [{ sexFinishers: "381" }, { sexFinishers: "fieldPastRace" }],
    [{ categoryFinishers: "x" }, { categoryFinishers: "number" }],
  ])("flags %o", (changes, errors) => {
    expect(validateManual({ ...FILLED, ...changes }, TODAY)).toEqual({ errors });
  });

  it("sends a DNF without time or place, whatever was typed before", () => {
    const result = validateManual({ ...FILLED, status: "dnf", finishTime: "oops" }, TODAY);
    expect(result).toMatchObject({
      body: {
        status: "dnf",
        finish_seconds: null,
        position: null,
        finishers: null,
        sex_position: null,
        sex_finishers: null,
      },
    });
  });

  it("fills the form back in from a saved result", () => {
    const saved = {
      event: { id: 1, code: "manual-x", year: 2024, name: "Ultra des Fagnes", country: "Belgium" },
      race_name: "100K",
      race_start_at: "2024-06-15T00:00:00Z",
      distance_km: 100.5,
      elevation_gain_m: 2400,
      status: "finished",
      finish_seconds: 100 * 3600 + 5,
      position: null,
      finishers: 0,
      sex_position: 7,
      sex_finishers: 40,
      category_position: null,
      category_finishers: null,
    } as MyResult;
    expect(valuesFrom(saved)).toEqual({
      eventName: "Ultra des Fagnes",
      raceName: "100K",
      date: "2024-06-15",
      country: "Belgium",
      distanceKm: "100.5",
      gainM: "2400",
      status: "finished",
      finishTime: "100:00:05",
      position: "",
      finishers: "",
      sexPosition: "7",
      sexFinishers: "40",
      categoryPosition: "",
      categoryFinishers: "",
    });
  });
});
