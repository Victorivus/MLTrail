/**
 * My results and models, plus the name search they start from.
 *
 * Behaviour worth knowing when clicking around (VITE_MOCK_API=1):
 * - search is accent-insensitive and forgives one typo per word ("garsia" finds GARCIA);
 * - you start with 4 claimed results (3 used for training), an active model, an
 *   older kept one, a failed one and a stale one;
 * - a training advances one step per poll of GET /api/me/models/{id} (about
 *   10 s in the browser) and then becomes the active model;
 * - starting a second training while one runs answers 409 training-in-flight.
 */
import type { EventOut, ManualResultIn, ModelOut, MyResult, SearchHit } from "@/lib/api/schema";

import type { MockTools } from "../handlers";
import type { MockState } from "../state";

const MIN_TRAINING_RESULTS = 3;
const PROBLEM_BASE = "https://mltrail.app/problems/";

interface MockRace {
  id: number;
  name: string;
  event: EventOut;
  distance_km: number;
  elevation_gain_m: number;
  /** Null for a race whose start time LiveTrail didn't publish (sorted last). */
  start_at: string | null;
  /** Winner's time, to spread plausible finish times. */
  winner_seconds: number;
}

const EVENTS = {
  utmb: { id: 11, code: "utmb", name: "UTMB Mont-Blanc", year: 2024, country: "FR" },
  reunion: { id: 12, code: "grandraid", name: "Grand Raid Réunion", year: 2023, country: "FR" },
  maxi: { id: 13, code: "maxirace", name: "MaXi-Race Annecy", year: 2024, country: "FR" },
  templiers: {
    id: 14,
    code: "templiers",
    name: "Festival des Templiers",
    year: 2023,
    country: "FR",
  },
  sainte: { id: 15, code: "saintelyon", name: "SaintéLyon", year: 2022, country: "FR" },
  tgc: { id: 16, code: "transgrancanaria", name: "Transgrancanaria", year: 2024, country: "ES" },
  aran: { id: 17, code: "valdaran", name: "Val d'Aran by UTMB", year: 2025, country: "ES" },
} satisfies Record<string, EventOut>;

const RACES: MockRace[] = [
  {
    id: 1101,
    start_at: "2024-08-30T09:00:00Z",
    name: "CCC",
    event: EVENTS.utmb,
    distance_km: 101,
    elevation_gain_m: 6100,
    winner_seconds: 37_800,
  },
  {
    id: 1102,
    start_at: "2024-08-29T05:45:00Z",
    name: "OCC",
    event: EVENTS.utmb,
    distance_km: 57,
    elevation_gain_m: 3500,
    winner_seconds: 18_900,
  },
  {
    id: 1201,
    start_at: "2023-10-19T20:00:00Z",
    name: "Trail de Bourbon",
    event: EVENTS.reunion,
    distance_km: 111,
    elevation_gain_m: 6400,
    winner_seconds: 46_800,
  },
  {
    id: 1301,
    start_at: "2024-05-25T03:30:00Z",
    name: "MaXi-Race",
    event: EVENTS.maxi,
    distance_km: 90,
    elevation_gain_m: 5600,
    winner_seconds: 33_600,
  },
  {
    id: 1401,
    start_at: "2023-10-22T04:15:00Z",
    name: "Grand Trail des Templiers",
    event: EVENTS.templiers,
    distance_km: 80,
    elevation_gain_m: 3500,
    winner_seconds: 25_800,
  },
  {
    id: 1501,
    start_at: "2022-11-26T22:00:00Z",
    name: "SaintéLyon",
    event: EVENTS.sainte,
    distance_km: 78,
    elevation_gain_m: 2100,
    winner_seconds: 21_600,
  },
  {
    id: 1601,
    start_at: "2024-02-23T22:00:00Z",
    name: "Classic",
    event: EVENTS.tgc,
    distance_km: 126,
    elevation_gain_m: 6700,
    winner_seconds: 46_200,
  },
  {
    id: 1701,
    start_at: null,
    name: "CDH",
    event: EVENTS.aran,
    distance_km: 110,
    elevation_gain_m: 6400,
    winner_seconds: 43_200,
  },
];

/** [race, surname, name, bib, position or status, finish factor vs. the winner]. */
type Row = [number, string, string, string, number | "dnf" | "dns", number?];

const ROWS: Row[] = [
  // "victor", the mock user, ran these:
  [1101, "GARCIA", "Victor", "4127", 412, 1.71],
  [1201, "GARCIA", "Victor", "2210", 388, 1.62],
  [1301, "GARCIA", "Victor", "873", 221, 1.58],
  [1501, "GARCIA", "Victor", "10552", 1034, 1.66],
  [1401, "GARCIA", "Victor", "3301", 302, 1.52],
  [1601, "GARCIA", "Victor", "1288", "dnf"],
  // Namesakes and near-misses, so the search has to be read carefully:
  [1102, "GARCÍA", "Víctor", "6034", 87, 1.31],
  [1701, "GARCÍA LÓPEZ", "Víctor Manuel", "512", 154, 1.49],
  [1101, "GARCIA", "Laura", "4398", 268, 1.55],
  [1301, "GARCES", "Victor", "1022", 640, 1.92],
  [1401, "GARCIN", "Victoire", "3876", 1187, 1.97],
  [1601, "GARCIA", "Pablo", "1730", 95, 1.33],
  [1201, "MARTIN", "Victor", "3014", 512, 1.71],
  [1501, "GARCIA", "Hugo", "11873", "dns"],
  [1701, "GARCIA", "Victor", "933", 702, 1.98],
  [1102, "DUBOIS", "Camille", "5221", 41, 1.18],
  [1301, "MÜLLER", "Jonas", "411", 37, 1.12],
  [1101, "NAKAMURA", "Aiko", "4002", 19, 1.09],
];

/** Newest race first, races without a start time last (the API's order). */
function byRaceStartDesc(a: SearchHit, b: SearchHit): number {
  if (a.race_start_at === b.race_start_at) return a.race_name.localeCompare(b.race_name);
  if (a.race_start_at === null) return 1;
  if (b.race_start_at === null) return -1;
  return b.race_start_at.localeCompare(a.race_start_at);
}

function buildResults(): SearchHit[] {
  return ROWS.map(([raceId, surname, name, bib, outcome, factor], index) => {
    const race = RACES.find((item) => item.id === raceId)!;
    const finished = typeof outcome === "number";
    return {
      result_id: 50_000 + index,
      surname,
      name,
      bib,
      status: finished ? "finished" : outcome,
      finish_seconds:
        finished && factor ? Math.round(race.winner_seconds * factor) + index * 37 : null,
      position: finished ? outcome : null,
      event: race.event,
      race_id: race.id,
      race_name: race.name,
      race_start_at: race.start_at,
      distance_km: race.distance_km,
      elevation_gain_m: race.elevation_gain_m,
    };
  });
}

/** Lower-case, accents stripped, words split. */
function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** At most one insertion, deletion or substitution apart (a typo). */
function nearlyEqual(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Every query word matches a name word: as a prefix, or (from 4 letters) with one typo. */
function matches(query: string[], name: string[]): boolean {
  return query.every((q) =>
    name.some(
      (word) =>
        word.startsWith(q) ||
        (q.length >= 4 && (nearlyEqual(q, word) || nearlyEqual(q, word.slice(0, q.length)))),
    ),
  );
}

const daysAgo = (days: number, minutes = 0) =>
  new Date(Date.now() - days * 86_400_000 - minutes * 60_000).toISOString();

function seedModels(): ModelOut[] {
  const base = {
    cancel_requested: false,
    algorithm: "sklearn.GradientBoostingRegressor",
    hyperparams: { learning_rate: 0.05, max_depth: 3, n_estimators: 400 },
    progress: 1,
    progress_message: "Done",
    error: null,
  };
  return [
    {
      ...base,
      id: "6f1c2a52-8d0b-4c1e-9a43-2f7d1e0b9c41",
      status: "succeeded",
      is_active: true,
      is_usable: true,
      metrics: {
        holdout_mae_seconds: 1094.6,
        holdout_r2: 0.87,
        n_train: 61,
        n_test: 16,
        cv_explained_variance: 0.84,
        duration_seconds: 214.3,
      },
      training_result_count: 4,
      created_at: daysAgo(12, 9),
      started_at: daysAgo(12, 8),
      finished_at: daysAgo(12, 4),
    },
    {
      ...base,
      id: "0b9e7d14-3c55-4f0a-8e21-91a6c4d2e7f3",
      status: "failed",
      is_active: false,
      is_usable: false,
      progress: 0.42,
      progress_message: "Searching hyperparameters",
      error: "Training stopped after 15 minutes. Try again; it usually finishes in under 5.",
      metrics: null,
      training_result_count: 4,
      created_at: daysAgo(19, 30),
      started_at: daysAgo(19, 29),
      finished_at: daysAgo(19, 14),
    },
    {
      ...base,
      id: "c3a8f5e9-1d2b-4a7c-b6e0-5f4d3c2b1a09",
      status: "succeeded",
      is_active: false,
      is_usable: true,
      metrics: {
        holdout_mae_seconds: 1488.2,
        holdout_r2: 0.79,
        n_train: 44,
        n_test: 11,
        cv_explained_variance: 0.75,
        duration_seconds: 167.9,
      },
      training_result_count: 3,
      created_at: daysAgo(46, 120),
      started_at: daysAgo(46, 119),
      finished_at: daysAgo(46, 116),
    },
    {
      ...base,
      id: "9d7b6a5c-4e3f-4a2b-9c1d-0e8f7a6b5c4d",
      status: "stale",
      is_active: false,
      is_usable: false,
      metrics: {
        holdout_mae_seconds: 1716.0,
        holdout_r2: 0.74,
        n_train: 40,
        n_test: 10,
        cv_explained_variance: 0.7,
        duration_seconds: 151.2,
      },
      training_result_count: 3,
      created_at: daysAgo(131, 45),
      started_at: daysAgo(131, 44),
      finished_at: daysAgo(131, 41),
    },
  ];
}

/** What each poll of an in-flight model reports, in order; the last one is final. */
const TRAINING_STEPS: { status: "queued" | "running"; progress: number; message: string }[] = [
  { status: "queued", progress: 0, message: "Waiting for the trainer" },
  { status: "running", progress: 0.08, message: "Building features from your races" },
  { status: "running", progress: 0.36, message: "Searching hyperparameters (fold 2 of 5)" },
  { status: "running", progress: 0.71, message: "Searching hyperparameters (fold 4 of 5)" },
  { status: "running", progress: 0.92, message: "Fitting the best model" },
];

export function createMeHandlers(state: MockState, tools: MockTools) {
  const { http, track, csrfOk, problem, problemReply, notAuthenticated, badCsrf } = tools;
  const results = buildResults();
  const byId = new Map(results.map((result) => [result.result_id, result]));

  // Claims: result id → { include_in_training, added_at }.
  const dismissed = new Set<number>();
  const claims = new Map<number, { include: boolean; addedAt: string }>([
    [50_000, { include: true, addedAt: daysAgo(30) }],
    [50_001, { include: true, addedAt: daysAgo(30) }],
    [50_002, { include: true, addedAt: daysAgo(14) }],
    [50_003, { include: false, addedAt: daysAgo(14) }],
  ]);
  /** Results added by hand, by id: private, never searched or suggested, never trained on. */
  const manual = new Map<number, MyResult>();
  let nextManualId = 90_000;
  let models = seedModels();
  /** Poll count per in-flight model id. */
  const polls = new Map<string, number>();
  /** Running models whose cancellation has been reported once (still running). */
  const seenCancel = new Set<string>();

  const notFound = (detail: string) => problemReply(404, problem(404, "Not Found", { detail }));

  function myResults(): MyResult[] {
    return [...claims.entries()]
      .map(([id, claim]): MyResult => ({
        ...byId.get(id)!,
        // A plausible field size per race, for "412 / 1,600" and the top-% chip.
        finishers: 1_000 + (byId.get(id)!.race_id % 7) * 150,
        sex_position: null,
        category_position: null,
        sex_finishers: null,
        category_finishers: null,
        include_in_training: claim.include,
        added_at: claim.addedAt,
        source: "livetrail" as const,
      }))
      .concat([...manual.values()])
      .sort(byRaceStartDesc);
  }

  /** Like the API: a manual result is checked whole (a DNF has no time; position ≤ field). */
  function manualProblem(body: ManualResultIn): string | null {
    if (!body.event_name.trim() || !body.race_name.trim()) return "Give the event and race names.";
    if (body.status === "finished" && body.finish_seconds == null) return "Give your finish time.";
    if (body.status === "dnf" && (body.finish_seconds != null || body.position != null)) {
      return "A DNF has no finish time or position.";
    }
    const pairs = [
      [body.position, body.finishers],
      [body.sex_position, body.sex_finishers],
      [body.category_position, body.category_finishers],
    ];
    if (pairs.some(([place, size]) => place != null && size != null && place > size)) {
      return "Your position can't be past the number of finishers.";
    }
    return null;
  }

  function manualResult(id: number, body: ManualResultIn, addedAt: string): MyResult {
    return {
      result_id: id,
      include_in_training: false,
      added_at: addedAt,
      surname: null,
      name: null,
      bib: "manual",
      status: body.status,
      finish_seconds: body.finish_seconds ?? null,
      position: body.position ?? null,
      event: {
        id,
        code: `manual-${id}`,
        year: Number(body.race_date.slice(0, 4)),
        name: body.event_name.trim(),
        country: body.country?.trim() ? body.country.trim() : null,
      },
      race_id: id,
      race_name: body.race_name.trim(),
      race_start_at: `${body.race_date}T00:00:00Z`,
      distance_km: body.distance_km,
      elevation_gain_m: body.elevation_gain_m,
      finishers: body.finishers ?? 0,
      sex_position: body.sex_position ?? null,
      category_position: body.category_position ?? null,
      sex_finishers: body.sex_finishers ?? null,
      category_finishers: body.category_finishers ?? null,
      source: "manual",
    };
  }

  /** The fields of a stored manual result, as the form sent them. */
  function manualBody(item: MyResult): ManualResultIn {
    return {
      event_name: item.event.name,
      race_name: item.race_name,
      race_date: (item.race_start_at ?? "").slice(0, 10),
      distance_km: item.distance_km ?? 0,
      elevation_gain_m: item.elevation_gain_m ?? 0,
      status: item.status === "dnf" ? "dnf" : "finished",
      finish_seconds: item.finish_seconds,
      position: item.position,
      finishers: item.finishers > 0 ? item.finishers : null,
      sex_position: item.sex_position,
      sex_finishers: item.sex_finishers,
      category_position: item.category_position,
      category_finishers: item.category_finishers,
      country: item.event.country,
    };
  }

  /** Advances an in-flight model by one step; on the last, it succeeds and becomes active. */
  function advance(model: ModelOut): ModelOut {
    if (model.status !== "queued" && model.status !== "running") return model;
    if (model.cancel_requested && !seenCancel.has(model.id)) {
      // One poll still reports it running (flagged), as the worker finishes its fold.
      seenCancel.add(model.id);
      return model;
    }
    const step = (polls.get(model.id) ?? 0) + 1;
    polls.set(model.id, step);
    const next = TRAINING_STEPS[step];
    let updated: ModelOut;
    if (model.cancel_requested) {
      // The worker noticed the cancellation at its next checkpoint.
      updated = {
        ...model,
        status: "cancelled",
        progress_message: "Cancelled",
        finished_at: new Date().toISOString(),
      };
    } else if (next) {
      updated = {
        ...model,
        status: next.status,
        progress: next.progress,
        progress_message: next.message,
        started_at:
          model.started_at ?? (next.status === "running" ? new Date().toISOString() : null),
      };
    } else {
      const n = model.training_result_count;
      updated = {
        ...model,
        status: "succeeded",
        is_active: true,
        is_usable: true,
        progress: 1,
        progress_message: "Done",
        finished_at: new Date().toISOString(),
        metrics: {
          holdout_mae_seconds: Math.max(780, 1300 - n * 60),
          holdout_r2: Math.min(0.93, 0.78 + n * 0.025),
          n_train: n * 15,
          n_test: n * 4,
          cv_explained_variance: Math.min(0.9, 0.74 + n * 0.025),
          duration_seconds: 188.4,
        },
      };
      models = models.map((item) => (item.id === model.id ? item : { ...item, is_active: false }));
    }
    models = models.map((item) => (item.id === model.id ? updated : item));
    return updated;
  }

  return [
    http.get("/api/results/search", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      const params = new URL(request.url).searchParams;
      const q = params.get("q") ?? "";
      const limit = Math.min(200, Number(params.get("limit") ?? 50));
      if (q.trim().length < 2) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [{ loc: ["query", "q"], msg: "Use at least 2 characters." }],
            }),
          ),
        );
      }
      const query = words(q);
      const items = results
        .filter((result) => matches(query, words(`${result.surname ?? ""} ${result.name ?? ""}`)))
        .slice(0, limit);
      return response(200).json({ items });
    }),

    http.get("/api/me/results/suggestions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      const fullName = (r: SearchHit) => words(`${r.surname ?? ""} ${r.name ?? ""}`).join(" ");
      const mine = new Set(
        [...claims.keys()]
          .map((id) => byId.get(id)!)
          .filter((r) => r.surname && r.name)
          .map(fullName),
      );
      const items = results.filter(
        (r) => !claims.has(r.result_id) && !dismissed.has(r.result_id) && mine.has(fullName(r)),
      );
      return response(200).json({ items });
    }),

    http.post(
      "/api/me/results/suggestions/{result_id}/dismiss",
      async ({ request, params, response }) => {
        await track(request);
        if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
        if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
        const id = Number(params.result_id);
        if (!byId.has(id)) return response.untyped(notFound("No such result."));
        dismissed.add(id);
        return response(204).empty();
      },
    ),

    http.get("/api/me/results", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      return response(200).json({
        items: myResults(),
        min_training_results: MIN_TRAINING_RESULTS,
      });
    }),

    http.post("/api/me/results", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const body = await request.json();
      const unknown = body.result_ids.filter((id) => !byId.has(id));
      if (unknown.length > 0) {
        return response.untyped(
          problemReply(422, problem(422, `Unknown results: [${unknown.join(", ")}]`)),
        );
      }
      for (const id of body.result_ids) {
        if (!claims.has(id)) claims.set(id, { include: true, addedAt: new Date().toISOString() });
      }
      return response(204).empty();
    }),

    http.patch("/api/me/results/{result_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const id = Number(params.result_id);
      const body = await request.json();
      const added = manual.get(id);
      if (added) {
        if (body.include_in_training) {
          return response.untyped(
            problemReply(
              422,
              problem(
                422,
                "A result added by hand has no split times, so it can't be used for training.",
              ),
            ),
          );
        }
        return response(200).json(added);
      }
      const claim = claims.get(id);
      if (!claim) return response.untyped(notFound("That result isn't one of yours."));
      claim.include = body.include_in_training;
      return response(200).json(myResults().find((item) => item.result_id === id)!);
    }),

    // Unclaims; a result added by hand is deleted for good.
    http.delete("/api/me/results/{result_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const id = Number(params.result_id);
      if (!manual.delete(id) && !claims.delete(id)) {
        return response.untyped(notFound("That result isn't one of yours."));
      }
      return response(204).empty();
    }),

    http.post("/api/me/results/manual", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const body = await request.json();
      const invalid = manualProblem(body);
      if (invalid) return response.untyped(problemReply(422, problem(422, invalid)));
      const item = manualResult(nextManualId++, body, new Date().toISOString());
      manual.set(item.result_id, item);
      return response(201).json(item);
    }),

    http.patch("/api/me/results/manual/{result_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const id = Number(params.result_id);
      const current = manual.get(id);
      if (!current) return response.untyped(notFound("That result isn't one of yours."));
      // Only the fields sent change; manualProblem then catches a required one set to null.
      const merged = { ...manualBody(current), ...(await request.json()) } as ManualResultIn;
      const invalid = manualProblem(merged);
      if (invalid) return response.untyped(problemReply(422, problem(422, invalid)));
      const item = manualResult(id, merged, current.added_at);
      manual.set(id, item);
      return response(200).json(item);
    }),

    http.get("/api/me/models", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      return response(200).json({ items: models });
    }),

    http.post("/api/me/models", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const inFlight = models.find((m) => m.status === "queued" || m.status === "running");
      if (inFlight) {
        return response.untyped(
          problemReply(
            409,
            problem(409, "A training is already queued or running.", {
              type: `${PROBLEM_BASE}training-in-flight`,
              model_id: inFlight.id,
            }),
          ),
        );
      }
      const selected = [...claims.values()].filter((claim) => claim.include).length;
      if (selected < MIN_TRAINING_RESULTS) {
        return response.untyped(
          problemReply(
            422,
            problem(
              422,
              `Select at least ${MIN_TRAINING_RESULTS} of your results for training (you have ${selected}).`,
            ),
          ),
        );
      }
      const model: ModelOut = {
        id: crypto.randomUUID(),
        status: "queued",
        is_active: false,
        is_usable: false,
        progress: 0,
        progress_message: TRAINING_STEPS[0]!.message,
        cancel_requested: false,
        error: null,
        algorithm: "sklearn.GradientBoostingRegressor",
        hyperparams: null,
        metrics: null,
        training_result_count: selected,
        created_at: new Date().toISOString(),
        started_at: null,
        finished_at: null,
      };
      models = [model, ...models];
      return response(202).json({ model_id: model.id });
    }),

    http.get("/api/me/models/{model_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      const model = models.find((item) => item.id === params.model_id);
      if (!model) return response.untyped(notFound("No such model."));
      return response(200).json(advance(model));
    }),

    http.post("/api/me/models/{model_id}/activate", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const model = models.find((item) => item.id === params.model_id);
      if (!model) return response.untyped(notFound("No such model."));
      if (model.status === "stale") {
        return response.untyped(
          problemReply(
            409,
            problem(
              409,
              "Your model was trained with an older version of the app. Please train it again.",
              { type: `${PROBLEM_BASE}stale-model` },
            ),
          ),
        );
      }
      if (model.status !== "succeeded") {
        return response.untyped(
          problemReply(409, problem(409, "Only a successfully trained model can be used.")),
        );
      }
      models = models.map((item) => ({ ...item, is_active: item.id === model.id }));
      return response(200).json(models.find((item) => item.id === model.id)!);
    }),

    http.delete("/api/me/models/{model_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const model = models.find((item) => item.id === params.model_id);
      if (!model) return response.untyped(notFound("No such model."));
      if (model.is_active) {
        return response.untyped(
          problemReply(409, problem(409, "This is your active model. Activate another one first.")),
        );
      }
      if (model.status === "queued") {
        models = models.map((item) =>
          item.id === model.id
            ? {
                ...item,
                status: "cancelled",
                progress_message: "Cancelled",
                finished_at: new Date().toISOString(),
              }
            : item,
        );
      } else if (model.status === "running") {
        // Like the API: a running training is flagged and stops at the next poll.
        models = models.map((item) =>
          item.id === model.id ? { ...item, cancel_requested: true } : item,
        );
      } else {
        models = models.filter((item) => item.id !== model.id);
      }
      return response(204).empty();
    }),
  ];
}
