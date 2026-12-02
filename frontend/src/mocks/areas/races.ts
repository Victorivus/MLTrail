/**
 * Events, races, results, stats, objective, predictions and legacy-link lookup.
 *
 * Everything is generated deterministically (seeded PRNG) from the event list
 * below, so tests and screenshots are stable. Showcase race: UTMB 2025
 * (`SHOWCASE_RACE_ID`, 42): ~2,000 runners × 25 control points, three wave
 * starts, DNFs, a DNS, two DSQs and interpolated passages.
 *
 * Magic inputs:
 *   POST /api/predictions {race_id: NO_MODEL_RACE_ID}     → 409 no-active-model
 *   POST /api/predictions {race_id: STALE_MODEL_RACE_ID}  → 409 stale-model
 *   GET  /api/races/lookup?event=utmbmontblanc&year=2025&race=utmb → race 42
 *   Grand Raid Réunion 2026 hasn't run yet: no results.
 *   La Mascareignes (Grand Raid Réunion 2026) has no checkpoints: the picker disables it.
 */
import type {
  ControlPointOut,
  EventDetail,
  EventSummary,
  MyResult,
  ObjectiveOut,
  PickerEvent,
  Prediction,
  RaceDetail,
  RaceResults,
  RaceStats,
  RaceSummary,
  ResultStatus,
} from "@/lib/api/schema";

import type { MockTools } from "../handlers";
import type { MockState } from "../state";

export const SHOWCASE_RACE_ID = 42;
export const NO_MODEL_RACE_ID = 61;
export const STALE_MODEL_RACE_ID = 62;
/** The logged-in mock user's own result in the showcase race (see `mockClaimedResults`). */
export const OWN_RESULT_BIB = "2718";

// ---------------------------------------------------------------- definitions

/** [name, km, cumulative D+] */
type PointDef = [string, number, number];

interface RaceDef {
  id: number;
  code: string;
  name: string;
  distanceKm: number;
  gainM: number;
  startAt: string | null;
  timeZone: string | null;
  runners: number;
  /** Median pace in seconds per effort-km (km + D+/100). */
  medianPace: number;
  /** Chance of dropping out on each leg. */
  dnfRate: number;
  waves?: number[];
  points?: PointDef[];
  pointNames?: string[];
  isCoherent?: boolean | null;
}

interface EventDef {
  id: number;
  code: string;
  year: number;
  name: string;
  country: string | null;
  races: RaceDef[];
}

const UTMB_POINTS: PointDef[] = [
  ["Chamonix", 0, 0],
  ["Les Houches", 7.9, 90],
  ["La Charme", 13.6, 880],
  ["Saint-Gervais", 21.1, 1010],
  ["Les Contamines", 31.2, 1480],
  ["Notre-Dame de la Gorge", 35.1, 1620],
  ["La Balme", 39.3, 2130],
  ["Croix du Bonhomme", 44.6, 2950],
  ["Les Chapieux", 49.6, 2980],
  ["Col de la Seigne", 60.1, 3980],
  ["Lac Combal", 65.4, 4080],
  ["Arête du Mont-Favre", 69.8, 4530],
  ["Col Chécrouit", 73.9, 4620],
  ["Courmayeur", 79.3, 4650],
  ["Refuge Bertone", 84.0, 5450],
  ["Refuge Bonatti", 91.4, 5900],
  ["Arnouvaz", 96.5, 6070],
  ["Grand Col Ferret", 101.0, 6830],
  ["La Fouly", 110.5, 6970],
  ["Champex-Lac", 124.4, 7470],
  ["Plan de l'Au", 131.9, 7980],
  ["Trient", 140.3, 8650],
  ["Vallorcine", 150.6, 9220],
  ["La Flégère", 162.4, 10080],
  ["Chamonix", 171.5, 10100],
];

const ALPINE = [
  "Col",
  "Refuge",
  "Lac",
  "Pas",
  "Pont",
  "Plan",
  "Croix",
  "Bergerie",
  "Chalet",
  "Tête",
];
const PYRENEAN = ["Coll", "Refugi", "Estany", "Pla", "Font", "Bony", "Pic", "Cabana", "Port"];
const PLACES = [
  "Rouge",
  "Blanc",
  "Neuf",
  "des Fées",
  "de l'Aigle",
  "del Bou",
  "de la Vache",
  "Vell",
  "Gran",
  "de Sant Joan",
  "Alt",
  "Sec",
];

let nextRaceId = 40;
const RESERVED_IDS = new Set([SHOWCASE_RACE_ID, NO_MODEL_RACE_ID, STALE_MODEL_RACE_ID]);
function race(def: Omit<RaceDef, "id"> & { id?: number }): RaceDef {
  if (def.id !== undefined) return { ...def, id: def.id };
  while (RESERVED_IDS.has(nextRaceId)) nextRaceId += 1;
  return { ...def, id: nextRaceId++ };
}

function buildEvents(): EventDef[] {
  nextRaceId = 40;
  const events: EventDef[] = [];
  let eventId = 1;
  const add = (event: Omit<EventDef, "id">) => events.push({ ...event, id: eventId++ });

  add({
    code: "utmbmontblanc",
    year: 2025,
    name: "UTMB Mont-Blanc",
    country: "FR",
    races: [
      race({
        code: "ccc",
        name: "CCC",
        distanceKm: 100.2,
        gainM: 6050,
        startAt: "2025-08-29T07:00:00Z",
        timeZone: "Europe/Paris",
        runners: 1450,
        medianPace: 380,
        dnfRate: 0.012,
        pointNames: [
          "Courmayeur",
          "Tête de la Tronche",
          "Refuge Bertone",
          "Arnouvaz",
          "Grand Col Ferret",
          "La Fouly",
          "Champex-Lac",
          "Trient",
          "Vallorcine",
          "La Flégère",
          "Chamonix",
        ],
      }),
      race({
        code: "occ",
        name: "OCC",
        distanceKm: 56.3,
        gainM: 3500,
        startAt: "2025-08-28T06:15:00Z",
        timeZone: "Europe/Paris",
        runners: 1200,
        medianPace: 330,
        dnfRate: 0.008,
      }),
      race({
        id: SHOWCASE_RACE_ID,
        code: "utmb",
        name: "UTMB",
        distanceKm: 171.5,
        gainM: 10100,
        startAt: "2025-08-29T16:00:00Z",
        timeZone: "Europe/Paris",
        runners: 2034,
        medianPace: 455,
        dnfRate: 0.007,
        waves: [0, 900, 1800],
        points: UTMB_POINTS,
        isCoherent: true,
      }),
    ],
  });
  add({
    code: "utmbmontblanc",
    year: 2024,
    name: "UTMB Mont-Blanc",
    country: "FR",
    races: [
      race({
        code: "utmb",
        name: "UTMB",
        distanceKm: 174.3,
        gainM: 10050,
        startAt: "2024-08-30T16:00:00Z",
        timeZone: "Europe/Paris",
        runners: 1890,
        medianPace: 460,
        dnfRate: 0.012,
        pointNames: UTMB_POINTS.map(([name]) => name),
      }),
      race({
        code: "ccc",
        name: "CCC",
        distanceKm: 101.0,
        gainM: 6100,
        startAt: "2024-08-30T07:00:00Z",
        timeZone: "Europe/Paris",
        runners: 1500,
        medianPace: 385,
        dnfRate: 0.012,
      }),
    ],
  });
  add({
    code: "pirineu",
    year: 2025,
    name: "Ultra Pirineu",
    country: "ES",
    races: [
      race({
        id: NO_MODEL_RACE_ID,
        code: "ultra",
        name: "Ultra Pirineu",
        distanceKm: 100.4,
        gainM: 6800,
        startAt: "2025-10-04T05:00:00Z",
        timeZone: null,
        runners: 640,
        medianPace: 400,
        dnfRate: 0.015,
      }),
      race({
        id: STALE_MODEL_RACE_ID,
        code: "marato",
        name: "Marató Pirineu",
        distanceKm: 42.6,
        gainM: 2800,
        startAt: "2025-10-04T07:30:00Z",
        timeZone: null,
        runners: 820,
        medianPace: 330,
        dnfRate: 0.006,
      }),
    ],
  });

  const simple: [
    string,
    string,
    string | null,
    number[],
    [string, string, number, number, number][],
    string | null,
    string[],
  ][] = [
    [
      "transgrancanaria",
      "Transgrancanaria",
      "ES",
      [2026, 2025],
      [
        ["classic", "Classic", 126, 6500, 880],
        ["advanced", "Advanced", 84, 4200, 760],
      ],
      "Atlantic/Canary",
      PYRENEAN,
    ],
    [
      "lavaredo",
      "Lavaredo Ultra Trail",
      "IT",
      [2025, 2024],
      [["lut", "LUT 120", 120, 5800, 1500]],
      "Europe/Rome",
      ALPINE,
    ],
    [
      "valdaran",
      "Val d'Aran by UTMB",
      "ES",
      [2025],
      [
        ["vda", "VDA", 163, 10500, 900],
        ["cdh", "CDH", 110, 6900, 800],
      ],
      "Europe/Madrid",
      PYRENEAN,
    ],
    [
      "grandraid",
      "Grand Raid Réunion",
      "FR",
      [2025, 2024],
      [["gr", "Diagonale des Fous", 165, 9900, 2400]],
      "Indian/Reunion",
      ALPINE,
    ],
    [
      "maxirace",
      "MaXi-Race Annecy",
      "FR",
      [2025],
      [["maxi", "MaXi-Race", 87, 5400, 900]],
      "Europe/Paris",
      ALPINE,
    ],
    [
      "eiger",
      "Eiger Ultra Trail",
      "CH",
      [2025, 2024],
      [
        ["e101", "E101", 101, 6700, 700],
        ["e51", "E51", 51, 3100, 900],
      ],
      "Europe/Zurich",
      ALPINE,
    ],
    [
      "zegama",
      "Zegama-Aizkorri",
      "ES",
      [2025, 2024],
      [["maratoia", "Maratoia", 42.2, 2736, 500]],
      "Europe/Madrid",
      PYRENEAN,
    ],
    [
      "andorra",
      "Andorra by UTMB",
      "AD",
      [2025],
      [["mitic", "Mític", 112, 9700, 450]],
      "Europe/Andorra",
      PYRENEAN,
    ],
    [
      "echappeebelle",
      "Échappée Belle",
      "FR",
      [2025],
      [["integrale", "Intégrale", 149, 11400, 420]],
      null,
      ALPINE,
    ],
    [
      "penyagolosa",
      "Penyagolosa Trails",
      "ES",
      [2025],
      [["csp", "CSP 104", 104, 5200, 900]],
      "Europe/Madrid",
      PYRENEAN,
    ],
    [
      "glocknerultra",
      "Großglockner Ultra-Trail",
      "AT",
      [2025],
      [["ggut", "GGUT 110", 110, 6500, 600]],
      "Europe/Vienna",
      ALPINE,
    ],
    [
      "cavalls",
      "Cavalls del Vent",
      "ES",
      [2025, 2024],
      [["cavalls", "Cavalls del Vent", 84, 6400, 700]],
      "Europe/Madrid",
      PYRENEAN,
    ],
    [
      "courmayeur",
      "Gran Trail Courmayeur",
      "IT",
      [2025],
      [["gtc100", "GTC 100", 105, 7500, 500]],
      "Europe/Rome",
      ALPINE,
    ],
    [
      "chianti",
      "Chianti Ultra Trail",
      "IT",
      [2025],
      [["cut", "CUT 120", 120, 4300, 450]],
      "Europe/Rome",
      ALPINE,
    ],
    [
      "tor",
      "Tor des Géants",
      "IT",
      [2025],
      [["tdg", "Tor des Géants", 330, 24000, 900]],
      "Europe/Rome",
      ALPINE,
    ],
  ];
  for (const [code, name, country, years, races, timeZone, words] of simple) {
    for (const year of years) {
      add({
        code,
        year,
        name,
        country,
        races: races.map(([raceCode, raceName, km, gain, runners], index) =>
          race({
            code: raceCode,
            name: raceName,
            distanceKm: km,
            gainM: gain,
            startAt: `${year}-0${5 + ((index + code.length) % 4)}-1${index}T0${4 + index}:00:00Z`,
            timeZone,
            runners,
            medianPace: 330 + km * 0.7,
            dnfRate: 0.006 + km / 20000,
            pointNames: placeNames(code.length * 31 + year + index, Math.round(km / 8), words),
          }),
        ),
      });
    }
  }
  // Not run yet: the race page shows an empty results state.
  add({
    code: "grandraid",
    year: 2026,
    name: "Grand Raid Réunion",
    country: "FR",
    races: [
      race({
        code: "gr",
        name: "Diagonale des Fous",
        distanceKm: 165,
        gainM: 9900,
        startAt: "2026-10-15T18:00:00Z",
        timeZone: "Indian/Reunion",
        runners: 0,
        medianPace: 520,
        dnfRate: 0,
      }),
      // Published without checkpoints: listed, but there is no course to predict on.
      race({
        code: "mascareignes",
        name: "La Mascareignes",
        distanceKm: 70,
        gainM: 3500,
        startAt: "2026-10-16T22:00:00Z",
        timeZone: "Indian/Reunion",
        runners: 0,
        medianPace: 450,
        dnfRate: 0,
        points: [],
      }),
    ],
  });
  return events.sort((a, b) => b.year - a.year || a.name.localeCompare(b.name) || a.id - b.id);
}

function placeNames(seed: number, legs: number, words: string[]): string[] {
  const rng = mulberry32(seed);
  const count = Math.max(5, Math.min(22, legs));
  const names = ["Start"];
  for (let k = 1; k < count; k += 1) {
    names.push(`${pick(rng, words)} ${pick(rng, PLACES)}`);
  }
  names.push("Finish");
  return names;
}

// ------------------------------------------------------------------- random

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

const FIRST_M = [
  "José",
  "Jean",
  "Luca",
  "Pau",
  "Marc",
  "Thomas",
  "Kilian",
  "Jordi",
  "François",
  "Mathieu",
  "Ángel",
  "Iñaki",
  "Lars",
  "Jan",
  "Tomás",
  "Hugo",
  "Andreas",
  "Sébastien",
  "Óscar",
  "Nils",
  "Aitor",
  "Pietro",
  "Rémi",
  "David",
  "Joan",
  "Björn",
  "Ludovic",
  "Xavier",
  "Martí",
  "Ryan",
];
const FIRST_F = [
  "Zoë",
  "Núria",
  "Marie",
  "Laia",
  "Sara",
  "Anna",
  "Courtney",
  "Maite",
  "Élise",
  "Giulia",
  "Inés",
  "Camille",
  "Ida",
  "Léa",
  "Mireia",
  "Katie",
  "Judith",
  "Ruth",
  "Chloé",
  "Martina",
  "Sílvia",
  "Emma",
  "Hélène",
  "Aroa",
];
const SURNAMES = [
  "GARCÍA",
  "MÜLLER",
  "DUPONT",
  "MARTÍNEZ",
  "ROSSI",
  "BERNARD",
  "FERNÁNDEZ",
  "LEFÈVRE",
  "SCHMIDT",
  "PUIG",
  "ROUX",
  "BIANCHI",
  "JORNET",
  "VIDAL",
  "FAURE",
  "COSTA",
  "LÓPEZ",
  "ANDERSSON",
  "MOREAU",
  "SERRA",
  "FONTAINE",
  "GIRAUD",
  "RIBAS",
  "HÄMÄLÄINEN",
  "O'BRIEN",
  "NOVÁK",
  "SÁNCHEZ",
  "DUBOIS",
  "ESPÓSITO",
  "WEBER",
  "PÉREZ",
  "BRUNET",
  "CASALS",
  "LINDQVIST",
  "GÓMEZ",
  "MERCIER",
  "FERRER",
  "HOFFMANN",
  "MOLINA",
  "CHEVALIER",
];

// --------------------------------------------------------------- generation

interface Generated {
  detail: RaceDetail;
  results: RaceResults;
  /** Recorded passages only (no interpolation), `[cp][runner]`. */
  recorded: (number | null)[][];
}

/** An edition as the prediction picker lists it (races longest first). */
function pickerEvent(event: EventDef, years: number[]): PickerEvent {
  return {
    code: event.code,
    name: event.name,
    year: event.year,
    races: [...event.races]
      .sort((a, b) => b.distanceKm - a.distanceKm || a.name.localeCompare(b.name))
      .map((def) => ({
        id: def.id,
        name: def.name,
        distance_km: def.distanceKm,
        elevation_gain_m: def.gainM,
        // Cheap: the course is generated without the runners.
        control_points: controlPoints(def).length,
      })),
    years,
  };
}

function controlPoints(def: RaceDef): ControlPointOut[] {
  const rng = mulberry32(def.id * 7919);
  let points: PointDef[];
  if (def.points) {
    points = def.points;
  } else {
    const names = def.pointNames ?? placeNames(def.id, Math.round(def.distanceKm / 8), ALPINE);
    const n = names.length;
    const weights = names.slice(1).map(() => 0.4 + rng());
    const climbWeights = names.slice(1).map(() => 0.1 + rng() * 1.6);
    const total = weights.reduce((a, b) => a + b, 0);
    const climbTotal = climbWeights.reduce((a, b) => a + b, 0);
    let km = 0;
    let gain = 0;
    points = [[names[0]!, 0, 0]];
    for (let k = 1; k < n; k += 1) {
      km += (def.distanceKm * weights[k - 1]!) / total;
      gain += (def.gainM * climbWeights[k - 1]!) / climbTotal;
      points.push([
        names[k]!,
        k === n - 1 ? def.distanceKm : Math.round(km * 10) / 10,
        Math.round(gain),
      ]);
    }
  }
  let loss = 0;
  return points.map(([name, km, gain], k) => {
    const last = k === points.length - 1;
    // Loops: the descent catches up with the climb by the finish.
    const target = last
      ? gain
      : Math.max(
          loss,
          Math.round(gain - 300 - 900 * Math.sin((Math.PI * k) / points.length) * rng()),
        );
    loss = Math.max(loss, target);
    return {
      id: def.id * 100 + k,
      seq: k + 1,
      code: name
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, 24),
      name,
      distance_km: km,
      elevation_gain_m: gain,
      elevation_loss_m: loss,
    };
  });
}

function category(age: number, sex: string): string {
  const prefix = age < 40 ? "SE" : age < 50 ? "V1" : age < 60 ? "V2" : age < 70 ? "V3" : "V4";
  return `${prefix}${sex === "F" ? "F" : "M"}`;
}

interface SimRunner {
  bib: string;
  surname: string;
  name: string;
  sex: string;
  category: string;
  status: ResultStatus;
  offset: number;
  row: (number | null)[];
  finish: number | null;
}

function generate(def: RaceDef, event: EventDef): Generated {
  const points = controlPoints(def);
  const rng = mulberry32(def.id * 104_729 + 17);
  const n = points.length;
  const totalKm = def.distanceKm;
  const startsAtZero = (points[0]?.distance_km ?? 0) === 0;
  const effortTotal = def.distanceKm + def.gainM / 100;
  const cutoff = def.medianPace * effortTotal * 1.32;
  const waves = def.waves ?? [0];

  const sims: SimRunner[] = [];
  for (let i = 0; i < def.runners; i += 1) {
    const sex = rng() < 0.18 ? "F" : "M";
    const age = Math.round(24 + 38 * Math.pow(rng(), 1.3));
    const z = normal(rng);
    const pace = Math.max(
      def.medianPace * 0.55,
      def.medianPace * Math.exp(0.24 * z) * (sex === "F" ? 1.04 : 1),
    );
    const fatigue = 0.15 + 0.4 * rng();
    // Faster runners start in the first wave.
    const wave =
      waves[Math.min(waves.length - 1, Math.floor(((z + 2.2) / 4.4) * waves.length))] ?? 0;
    const offset = Math.max(0, wave);
    const row: (number | null)[] = Array.from({ length: n }, () => null);
    let status: ResultStatus = "finished";
    if (rng() < 0.012) {
      status = "dns";
    } else {
      let t = offset;
      row[0] = startsAtZero ? offset : null;
      for (let k = startsAtZero ? 1 : 0; k < n; k += 1) {
        const prev = points[k - 1];
        const here = points[k]!;
        const km = (here.distance_km ?? 0) - (prev?.distance_km ?? 0);
        const gain = (here.elevation_gain_m ?? 0) - (prev?.elevation_gain_m ?? 0);
        const progress = (here.distance_km ?? 0) / totalKm;
        const multiplier = Math.max(
          0.75,
          1 + fatigue * Math.pow(progress, 1.4) + 0.06 * normal(rng),
        );
        t += (km + gain / 100) * pace * multiplier;
        const overCutoff = t - offset > cutoff * (0.2 + 0.8 * progress);
        if (overCutoff || rng() < def.dnfRate) {
          status = "dnf";
          break;
        }
        row[k] = Math.round(t);
      }
    }
    const first = pick(rng, sex === "F" ? FIRST_F : FIRST_M);
    sims.push({
      bib: String(def.waves ? 1 + i : 100 + i),
      surname: pick(rng, SURNAMES),
      name: first,
      sex,
      category: category(age, sex),
      status,
      offset,
      row,
      finish: status === "finished" ? row[n - 1]! - offset : null,
    });
  }
  // Two disqualifications among the finishers.
  for (const k of [Math.floor(def.runners * 0.31), Math.floor(def.runners * 0.67)]) {
    const sim = sims[k];
    if (sim?.status === "finished") {
      sim.status = "dsq";
      sim.finish = null;
    }
  }

  if (def.id === SHOWCASE_RACE_ID) {
    const own = sims.find(
      (sim) => sim.status === "finished" && sim.finish! > 34 * 3600 && sim.finish! < 35 * 3600,
    );
    if (own) {
      Object.assign(own, {
        bib: OWN_RESULT_BIB,
        surname: "ROCA",
        name: "Víctor",
        sex: "M",
        category: "V1M",
      });
    }
  }

  const lastPoint = (sim: SimRunner) => sim.row.findLastIndex((value) => value !== null);
  const rank = (sim: SimRunner) => (sim.status === "finished" ? 0 : sim.status === "dns" ? 2 : 1);
  sims.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.finish ?? 0) - (b.finish ?? 0) ||
      lastPoint(b) - lastPoint(a) ||
      (a.row[lastPoint(a)] ?? 0) - (b.row[lastPoint(b)] ?? 0),
  );

  // Missed timing mats: interior passages the backend fills by interpolation.
  const recordedRows = sims.map((sim) =>
    sim.row.map((value, k) => {
      if (value === null || k === 0 || k >= lastPoint(sim)) return value;
      return rng() < 0.035 ? null : value;
    }),
  );

  const splits: (number | null)[][] = points.map(() => []);
  const interpolated: boolean[][] = points.map(() => []);
  const recorded: (number | null)[][] = points.map(() => []);
  for (const row of recordedRows) {
    const known = row.flatMap((value, k) => (value === null ? [] : [k]));
    const filled = [...row];
    const flags = row.map(() => false);
    for (let j = 1; j < known.length; j += 1) {
      const left = known[j - 1]!;
      const right = known[j]!;
      for (let k = left + 1; k < right; k += 1) {
        filled[k] = Math.floor(
          row[left]! + ((row[right]! - row[left]!) * (k - left)) / (right - left),
        );
        flags[k] = true;
      }
    }
    row.forEach((value, k) => {
      splits[k]!.push(filled[k]!);
      interpolated[k]!.push(flags[k]!);
      recorded[k]!.push(value);
    });
  }

  const sexCount = new Map<string, number>();
  const catCount = new Map<string, number>();
  let position = 0;
  const places = sims.map((sim) => {
    if (sim.status !== "finished") return { position: null, sex: null, cat: null };
    position += 1;
    const sexPlace = (sexCount.get(sim.sex) ?? 0) + 1;
    const catPlace = (catCount.get(sim.category) ?? 0) + 1;
    sexCount.set(sim.sex, sexPlace);
    catCount.set(sim.category, catPlace);
    return { position, sex: sexPlace, cat: catPlace };
  });

  const detail: RaceDetail = {
    id: def.id,
    code: def.code,
    name: def.name,
    event: {
      id: event.id,
      code: event.code,
      year: event.year,
      name: event.name,
      country: event.country,
    },
    distance_km: def.distanceKm,
    elevation_gain_m: def.gainM,
    elevation_loss_m: points.at(-1)?.elevation_loss_m ?? null,
    start_at: def.startAt,
    time_zone: def.timeZone,
    // Null without splits; every fifth race has garbled passages.
    is_coherent: def.runners === 0 ? null : (def.isCoherent ?? def.id % 5 !== 0),
    control_points: points,
  };
  const results: RaceResults = {
    race_id: def.id,
    control_point_ids: points.map((point) => point.id),
    runners: {
      id: sims.map((_, index) => def.id * 10_000 + index + 1),
      bib: sims.map((sim) => sim.bib),
      surname: sims.map((sim) => sim.surname),
      name: sims.map((sim) => sim.name),
      sex: sims.map((sim) => sim.sex),
      category: sims.map((sim) => sim.category),
      position: places.map((place) => place.position),
      sex_position: places.map((place) => place.sex),
      category_position: places.map((place) => place.cat),
      status: sims.map((sim) => sim.status),
      finish_seconds: sims.map((sim) => sim.finish),
      wave_offset_seconds: sims.map((sim) =>
        startsAtZero && sim.offset !== 0 && sim.status !== "dns" ? sim.offset : null,
      ),
    },
    splits,
    interpolated,
  };
  return { detail, results, recorded };
}

// ----------------------------------------------------------------- analysis

const QUANTILES = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

function quantiles(values: number[]) {
  if (values.length === 0) return null;
  const data = [...values].sort((a, b) => a - b);
  const [p10, p25, p50, p75, p90] = QUANTILES.map((q) => {
    const position = q * (data.length - 1);
    const low = Math.floor(position);
    const high = Math.min(low + 1, data.length - 1);
    return data[low]! + (data[high]! - data[low]!) * (position - low);
  }) as [number, number, number, number, number];
  return { p10, p25, p50, p75, p90 };
}

function stats(race: Generated): RaceStats {
  const { results, recorded, detail } = race;
  const finishers = results.runners.status.flatMap((status, k) =>
    status === "finished" ? [k] : [],
  );
  const points = detail.control_points;
  return {
    race_id: detail.id,
    finishers: finishers.length,
    control_points: points.map((point, cp) => {
      const column = recorded[cp]!;
      const elapsed = finishers.flatMap((k) => (column[k] === null ? [] : [column[k]!]));
      const paces: number[] = [];
      const before = points[cp - 1];
      if (
        before &&
        point.distance_km !== null &&
        before.distance_km !== null &&
        point.distance_km > before.distance_km
      ) {
        for (const k of finishers) {
          const now = column[k];
          const prev = recorded[cp - 1]![k];
          if (now != null && prev != null && now >= prev)
            paces.push((now - prev) / (point.distance_km - before.distance_km));
        }
      }
      return {
        control_point_id: point.id,
        runners: elapsed.length,
        elapsed_seconds: quantiles(elapsed),
        pace_seconds_per_km: quantiles(paces),
      };
    }),
  };
}

function legPaces(
  points: ControlPointOut[],
  row: number[],
  normalised: boolean,
): (number | null)[] {
  return row.map((t, k) => {
    if (k === 0) {
      const km = points[0]!.distance_km ?? 0;
      return km > 0 ? t / (km + (normalised ? (points[0]!.elevation_gain_m ?? 0) / 100 : 0)) : null;
    }
    const km = (points[k]!.distance_km ?? 0) - (points[k - 1]!.distance_km ?? 0);
    const gain = Math.max(
      0,
      (points[k]!.elevation_gain_m ?? 0) - (points[k - 1]!.elevation_gain_m ?? 0),
    );
    const effort = km + (normalised ? gain / 100 : 0);
    return effort > 0 ? (t - row[k - 1]!) / effort : null;
  });
}

function objective(race: Generated, finishSeconds: number): ObjectiveOut | null {
  const { results, detail } = race;
  const points = detail.control_points;
  const last = points.length - 1;
  const finishers = results.runners.status.flatMap((status, k) =>
    status === "finished" && results.splits[last]![k] !== null ? [k] : [],
  );
  if (finishers.length === 0 || points.length < 2) return null;
  finishers.sort((a, b) => results.splits[last]![a]! - results.splits[last]![b]!);
  let best = 0;
  finishers.forEach((k, index) => {
    const gap = Math.abs((results.runners.finish_seconds[k] ?? 0) - finishSeconds);
    if (gap < Math.abs((results.runners.finish_seconds[finishers[best]!] ?? 0) - finishSeconds))
      best = index;
  });
  const n = 5;
  const from = Math.max(0, Math.min(finishers.length - n, best - Math.floor(n / 2)));
  const window = finishers.slice(from, from + n);
  const rowOf = (k: number) => points.map((_, cp) => results.splits[cp]![k] ?? 0);
  const reference = finishers[best]!;
  const refRow = rowOf(reference);
  const rows = window.map(rowOf);
  const mean = points.map((_, cp) => rows.reduce((sum, row) => sum + row[cp]!, 0) / rows.length);
  const paces = legPaces(points, refRow, false);
  const norm = legPaces(points, refRow, true);
  const meanPaces = legPaces(points, mean, false);
  const meanNorm = legPaces(points, mean, true);
  const r = results.runners;
  // As the API does: the reference runner's splits scaled to end exactly at the target.
  const refFinish = refRow[points.length - 1] ?? 0;
  const scale = refFinish > 0 ? finishSeconds / refFinish : 1;
  return {
    race_id: detail.id,
    finish_seconds: finishSeconds,
    neighbours: n - 1,
    reference: {
      result_id: r.id[reference]!,
      bib: r.bib[reference]!,
      surname: r.surname[reference] ?? null,
      name: r.name[reference] ?? null,
      position: r.position[reference] ?? null,
      finish_seconds: r.finish_seconds[reference] ?? null,
    },
    control_points: points.map((point, cp) => ({
      control_point_id: point.id,
      elapsed_seconds: refRow[cp]!,
      target_elapsed_seconds: Math.round(refRow[cp]! * scale),
      pace_seconds_per_km: paces[cp] ?? null,
      normalised_pace: norm[cp] ?? null,
      mean_elapsed_seconds: Math.round(mean[cp]!),
      mean_pace_seconds_per_km: meanPaces[cp] ?? null,
      mean_normalised_pace: meanNorm[cp] ?? null,
    })),
  };
}

function prediction(race: Generated): Prediction {
  const points = race.detail.control_points;
  const segments = points.slice(1).map((point, k) => {
    const before = points[k]!;
    const dist = (point.distance_km ?? 0) - (before.distance_km ?? 0);
    const gain = (point.elevation_gain_m ?? 0) - (before.elevation_gain_m ?? 0);
    const loss = (point.elevation_loss_m ?? 0) - (before.elevation_loss_m ?? 0);
    const fatigue =
      1 + 0.35 * Math.pow((point.distance_km ?? 0) / (race.detail.distance_km ?? 1), 1.3);
    return {
      from_km: before.distance_km ?? 0,
      to_km: point.distance_km ?? 0,
      dist_km: Math.round(dist * 100) / 100,
      gain_m: gain,
      loss_m: loss,
      seconds: Math.round((dist * 470 + gain * 1.5 + loss * 0.4) * fatigue),
    };
  });
  const km = race.detail.distance_km ?? 0;
  return {
    model_id: "6a0f5d1e-8c2b-4f7e-9d3a-2b1c0e9f8a7d",
    segments,
    total_seconds: segments.reduce((sum, segment) => sum + segment.seconds, 0),
    warnings:
      km > 120
        ? [
            `This race (${Math.round(km)} km) is longer than any race your model was trained on (longest: 104 km). Expect a wider error on the second half.`,
          ]
        : [],
  };
}

// ----------------------------------------------------------------- handlers

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Claimed results the "me" area can serve from GET /api/me/results, so the
 * race table highlights the user's own row. Ids match the generated data.
 */
export function mockClaimedResults(): MyResult[] {
  const events = buildEvents();
  const event = events.find((e) => e.races.some((r) => r.id === SHOWCASE_RACE_ID))!;
  const def = event.races.find((r) => r.id === SHOWCASE_RACE_ID)!;
  const { results } = generate(def, event);
  const index = results.runners.bib.indexOf(OWN_RESULT_BIB);
  const r = results.runners;
  return [
    {
      result_id: r.id[index]!,
      race_id: SHOWCASE_RACE_ID,
      race_name: def.name,
      race_start_at: def.startAt,
      event: {
        id: event.id,
        code: event.code,
        year: event.year,
        name: event.name,
        country: event.country,
      },
      bib: OWN_RESULT_BIB,
      surname: r.surname[index] ?? null,
      name: r.name[index] ?? null,
      status: r.status[index]!,
      finish_seconds: r.finish_seconds[index] ?? null,
      position: r.position[index] ?? null,
      sex_position: r.sex_position[index] ?? null,
      category_position: r.category_position[index] ?? null,
      sex_finishers: null,
      category_finishers: null,
      distance_km: def.distanceKm,
      elevation_gain_m: def.gainM,
      finishers: r.status.filter((status) => status === "finished").length,
      include_in_training: true,
      added_at: "2026-09-12T08:30:00Z",
      source: "livetrail",
    },
  ];
}

/** Races, race results, stats, objective and predictions. Keep this area's fake data inside this function, so each test starts fresh. */
export function createRacesHandlers(state: MockState, tools: MockTools) {
  const { http, track, csrfOk, problem, problemReply, notAuthenticated, badCsrf } = tools;
  const events = buildEvents();
  const cache = new Map<number, Generated>();

  function findRace(raceId: number): Generated | undefined {
    const cached = cache.get(raceId);
    if (cached) return cached;
    for (const event of events) {
      const def = event.races.find((r) => r.id === raceId);
      if (def) {
        const generated = generate(def, event);
        cache.set(raceId, generated);
        return generated;
      }
    }
    return undefined;
  }

  const notFound = () => problemReply(404, problem(404, "Not Found"));
  const unauthorized = () => problemReply(401, notAuthenticated);

  return [
    http.get("/api/events", async ({ request, query, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const q = query.get("q");
      const year = query.get("year");
      const limit = Math.min(200, Number(query.get("limit") ?? 50) || 50);
      const offset = Number(query.get("cursor") ?? 0) || 0;
      if (q !== null && q.trim().length < 2) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [{ loc: ["query", "q"], msg: "At least 2 characters." }],
            }),
          ),
        );
      }
      const words = q ? fold(q).split(/\s+/).filter(Boolean) : [];
      const matching = events.filter(
        (event) =>
          (!year || event.year === Number(year)) &&
          words.every((word) =>
            fold(`${event.name} ${event.code} ${event.country ?? ""}`).includes(word),
          ),
      );
      const items: EventSummary[] = matching.slice(offset, offset + limit).map((event) => ({
        id: event.id,
        code: event.code,
        year: event.year,
        name: event.name,
        country: event.country,
        race_count: event.races.length,
      }));
      const next = offset + limit < matching.length ? String(offset + limit) : null;
      return response(200).json({ items, next_cursor: next });
    }),

    http.get("/api/events/years", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const counts = new Map<number, number>();
      for (const event of events) counts.set(event.year, (counts.get(event.year) ?? 0) + 1);
      const items = [...counts]
        .sort(([a], [b]) => b - a)
        .map(([year, count]) => ({ year, events: count }));
      return response(200).json({ items });
    }),

    // Before /api/events/{event_id}, which would match "latest" as an id.
    http.get("/api/events/latest", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const latest = new Map<string, EventDef>();
      const years = (code: string) =>
        events
          .filter((e) => e.code === code && e.races.length > 0)
          .map((e) => e.year)
          .sort((a, b) => b - a);
      for (const event of events) {
        const seen = latest.get(event.code);
        if (event.races.length > 0 && (!seen || event.year > seen.year)) {
          latest.set(event.code, event);
        }
      }
      const items: PickerEvent[] = [...latest.values()]
        .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
        .map((event) => pickerEvent(event, years(event.code)));
      return response(200).json({ items });
    }),

    http.get("/api/events/edition", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const url = new URL(request.url);
      const code = url.searchParams.get("code");
      const year = Number(url.searchParams.get("year"));
      const same = events.filter((e) => e.code === code && e.races.length > 0);
      const event = same.find((e) => e.year === year);
      if (!event) return response.untyped(notFound());
      return response(200).json(
        pickerEvent(
          event,
          same.map((e) => e.year).sort((a, b) => b - a),
        ),
      );
    }),

    http.get("/api/events/{event_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const event = events.find((e) => e.id === Number(params.event_id));
      if (!event) return response.untyped(notFound());
      const races: RaceSummary[] = event.races.map((def) => {
        const { results, detail } = findRace(def.id)!;
        return {
          id: def.id,
          code: def.code,
          name: def.name,
          distance_km: def.distanceKm,
          elevation_gain_m: def.gainM,
          elevation_loss_m: def.gainM,
          start_at: def.startAt,
          time_zone: def.timeZone,
          is_coherent: detail.is_coherent,
          runners: results.runners.id.length,
          finishers: results.runners.status.filter((status) => status === "finished").length,
        };
      });
      const body: EventDetail = {
        id: event.id,
        code: event.code,
        year: event.year,
        name: event.name,
        country: event.country,
        races: races.sort((a, b) => (b.distance_km ?? 0) - (a.distance_km ?? 0)),
      };
      return response(200).json(body);
    }),

    http.get("/api/races/lookup", async ({ request, query, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const code = fold(query.get("event"));
      const year = Number(query.get("year"));
      const raceCode = fold(query.get("race"));
      const event = events.find((e) => e.code === code && e.year === year);
      const def = event?.races.find((r) => r.code === raceCode);
      if (!event || !def) return response.untyped(notFound());
      return response(200).json({ race_id: def.id, event_id: event.id });
    }),

    http.get("/api/races/{race_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const found = findRace(Number(params.race_id));
      if (!found) return response.untyped(notFound());
      return response(200).json(found.detail);
    }),

    http.get("/api/races/{race_id}/results", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const found = findRace(Number(params.race_id));
      if (!found) return response.untyped(notFound());
      return response(200).json(found.results);
    }),

    http.get("/api/races/{race_id}/stats", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      const found = findRace(Number(params.race_id));
      if (!found) return response.untyped(notFound());
      return response(200).json(stats(found));
    }),

    http.post("/api/races/{race_id}/objective", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const found = findRace(Number(params.race_id));
      if (!found) return response.untyped(notFound());
      const body = await request.json();
      if (!(body.finish_seconds > 0) || body.finish_seconds > 14 * 24 * 3600) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [
                { loc: ["body", "finish_seconds"], msg: "Must be between 1 second and 14 days." },
              ],
            }),
          ),
        );
      }
      const plan = objective(found, body.finish_seconds);
      if (!plan) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              detail: "This race has no finishers with split times to compare with.",
            }),
          ),
        );
      }
      return response(200).json(plan);
    }),

    http.post("/api/predictions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(unauthorized());
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      // Read a clone: course requests are passed on to the courses handler, which reads the body.
      const body = await request.clone().json();
      if (body.race_id === null || body.race_id === undefined) {
        // Course predictions belong to the courses area.
        return undefined;
      }
      if (body.race_id === NO_MODEL_RACE_ID) {
        return response.untyped(
          problemReply(
            409,
            problem(409, "No active model", {
              type: "https://mltrail.app/problems/no-active-model",
              detail: "You have no trained model yet. Train one from your results first.",
            }),
          ),
        );
      }
      if (body.race_id === STALE_MODEL_RACE_ID) {
        return response.untyped(
          problemReply(
            409,
            problem(409, "Model needs retraining", {
              type: "https://mltrail.app/problems/stale-model",
              detail:
                "Your model was trained with an older version of the app. Please train it again.",
            }),
          ),
        );
      }
      const found = findRace(body.race_id);
      if (!found) return response.untyped(notFound());
      return response(200).json(prediction(found));
    }),
  ];
}
