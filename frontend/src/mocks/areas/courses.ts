/**
 * GPX courses and course predictions, with deterministic fake mountain
 * courses (Chamonix, Andorra, Gran Paradiso). Data lives inside
 * createCoursesHandlers, so each test starts fresh.
 *
 * Behaviour and magic inputs:
 *   "Gran Paradiso" (and every upload) has dem_status "pending" and turns
 *     "ready" after 3 polls (GETs of the list or the course).
 *   upload: any .gpx is parsed (trkpt/rtept, wpt); the same content again → 200,
 *     same course. A name containing "too-large" (or > 10 MB) → 413; not .gpx → 415;
 *     unparsable or no points → 422; a name containing "nodem" → DEM "unavailable".
 *   predictions: a course name containing "nomodel" → 409 no-active-model,
 *     "stale" → 409 stale-model; otherwise a simple pace formula.
 */
import { HttpResponse } from "msw";

import {
  buildProfile,
  profileTotals,
  segmentStats,
  type ElevationSource,
} from "@/features/courses/lib/profile";
import type { CourseDetail, CourseSummary, Problem } from "@/lib/api/schema";

import type { MockTools } from "../handlers";
import type { MockState } from "../state";

const PROBLEM_BASE = "https://mltrail.app/problems/";
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_POINTS = 2000;
const POLLS_UNTIL_DEM = 3;

interface StoredCourse {
  id: string;
  name: string;
  hash: string;
  createdAt: string;
  updatedAt: string;
  demStatus: "pending" | "ready" | "unavailable";
  demCoverage: number | null;
  /** DEM elevations to reveal when a pending course turns ready. */
  demLater: (number | null)[] | null;
  pollsLeft: number;
  source: ElevationSource;
  smoothing: number;
  boundaries: number[];
  waypoints: { km: number; name: string }[];
  dist: number[];
  lat: number[];
  lon: number[];
  eleGpx: (number | null)[];
  eleDem: (number | null)[];
}

// --- Deterministic tracks -------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}

function cumulativeKm(lat: readonly number[], lon: readonly number[]): number[] {
  const dist = [0];
  for (let i = 1; i < lat.length; i++) {
    dist.push(
      (dist[i - 1] ?? 0) + haversineKm(lat[i - 1] ?? 0, lon[i - 1] ?? 0, lat[i] ?? 0, lon[i] ?? 0),
    );
  }
  return dist.map((d) => Math.round(d * 10_000) / 10_000);
}

interface Peak {
  /** Position along the course (0–1), height above base (m) and width (fraction). */
  at: number;
  height: number;
  width: number;
}

interface TrackSpec {
  seed: number;
  center: [number, number];
  lengthKm: number;
  base: number;
  peaks: Peak[];
  waypoints: [number, string][];
}

function generateTrack(spec: TrackSpec) {
  const random = mulberry32(spec.seed);
  const phase = random() * Math.PI * 2;
  const n = Math.min(MAX_POINTS, Math.round(spec.lengthKm / 0.045));
  const shape = (radiusKm: number) => {
    const lat: number[] = [];
    const lon: number[] = [];
    for (let i = 0; i < n; i++) {
      const theta = (i / (n - 1)) * Math.PI * 2;
      const r =
        radiusKm *
        (1 + 0.28 * Math.sin(3 * theta + phase) + 0.12 * Math.sin(7 * theta + phase / 2)) *
        (1 + 0.02 * Math.sin(41 * theta));
      const la = spec.center[0] + (r * Math.sin(theta)) / 111.32;
      lat.push(la);
      lon.push(spec.center[1] + (r * Math.cos(theta)) / (111.32 * Math.cos((la * Math.PI) / 180)));
    }
    return { lat, lon };
  };
  const unit = shape(1);
  const unitLength = cumulativeKm(unit.lat, unit.lon).at(-1) ?? 1;
  const { lat, lon } = shape(spec.lengthKm / unitLength);
  const dist = cumulativeKm(lat, lon);
  const total = dist.at(-1) ?? 0;

  const eleDem = dist.map((d) => {
    const f = d / total;
    let ele = spec.base;
    for (const peak of spec.peaks)
      ele += peak.height * Math.exp(-(((f - peak.at) / peak.width) ** 2));
    ele += 35 * Math.sin(f * 61 + phase) + 18 * Math.sin(f * 173);
    return Math.round(ele * 10) / 10;
  });
  // GPS/barometer noise plus a constant offset, so GPX D+ comes out inflated as in real files.
  const eleGpx = eleDem.map((ele) => Math.round((ele + 6 + (random() - 0.5) * 9) * 10) / 10);
  const waypoints = spec.waypoints.map(([at, name]) => ({
    km: Math.round(at * total * 1000) / 1000,
    name,
  }));
  return { lat: lat.map(round6), lon: lon.map(round6), dist, eleGpx, eleDem, waypoints };
}

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

function seedCourses(): StoredCourse[] {
  const chamonix = generateTrack({
    seed: 7,
    center: [45.965, 6.885],
    lengthKm: 68,
    base: 1080,
    peaks: [
      { at: 0.1, height: 1380, width: 0.045 },
      { at: 0.27, height: 1150, width: 0.05 },
      { at: 0.45, height: 620, width: 0.07 },
      { at: 0.62, height: 1450, width: 0.05 },
      { at: 0.82, height: 1200, width: 0.045 },
    ],
    waypoints: [
      [0.1, "Col des Montets"],
      [0.19, "Argentière"],
      [0.27, "Lac Blanc"],
      [0.37, "Vallorcine"],
      [0.62, "Col de Balme"],
      [0.72, "Le Tour"],
      [0.82, "Refuge de Bel Lachat"],
    ],
  });
  const andorra = generateTrack({
    seed: 21,
    center: [42.545, 1.575],
    lengthKm: 54,
    base: 1350,
    peaks: [
      { at: 0.18, height: 1150, width: 0.06 },
      { at: 0.5, height: 980, width: 0.08 },
      { at: 0.78, height: 1250, width: 0.06 },
    ],
    waypoints: [
      [0.18, "Coll de la Botella"],
      [0.34, "Arinsal"],
      [0.5, "Pic de Comapedrosa"],
      [0.65, "Coma de Ransol"],
      [0.78, "Collada dels Meners"],
    ],
  });
  const paradiso = generateTrack({
    seed: 42,
    center: [45.555, 7.3],
    lengthKm: 86,
    base: 1450,
    peaks: [
      { at: 0.08, height: 1050, width: 0.04 },
      { at: 0.24, height: 1400, width: 0.05 },
      { at: 0.43, height: 900, width: 0.07 },
      { at: 0.6, height: 1500, width: 0.04 },
      { at: 0.76, height: 1100, width: 0.05 },
      { at: 0.92, height: 700, width: 0.04 },
    ],
    waypoints: [
      [0.24, "Colle del Nivolet"],
      [0.43, "Pont"],
      [0.6, "Colle del Lauson"],
      [0.76, "Rifugio Vittorio Sella"],
    ],
  });

  return [
    {
      id: "6f1c1e0a-3b7d-4c58-9e1a-2f6b8d4a7c01",
      name: "Tour des Aiguilles Rouges",
      hash: "seed-chamonix",
      createdAt: daysAgo(12),
      updatedAt: daysAgo(2),
      demStatus: "ready",
      demCoverage: 0.998,
      demLater: null,
      pollsLeft: 0,
      source: "dem",
      smoothing: 3,
      boundaries: chamonix.waypoints.map((waypoint) => waypoint.km),
      waypoints: chamonix.waypoints,
      dist: chamonix.dist,
      lat: chamonix.lat,
      lon: chamonix.lon,
      eleGpx: chamonix.eleGpx,
      eleDem: chamonix.eleDem,
    },
    {
      id: "b2a7d9e4-51c3-4f0e-8d2b-9a6c3e1f5d02",
      name: "Travessa d'Andorra",
      hash: "seed-andorra",
      createdAt: daysAgo(30),
      updatedAt: daysAgo(9),
      demStatus: "ready",
      demCoverage: 0.981,
      demLater: null,
      pollsLeft: 0,
      source: "dem",
      smoothing: 5,
      boundaries: [],
      waypoints: andorra.waypoints,
      dist: andorra.dist,
      lat: andorra.lat,
      lon: andorra.lon,
      eleGpx: andorra.eleGpx,
      eleDem: andorra.eleDem,
    },
    {
      id: "d4e8f1a2-7c9b-4e3d-a5f6-1b2c3d4e5f03",
      name: "Gran Paradiso Ultra",
      hash: "seed-paradiso",
      createdAt: daysAgo(0.01),
      updatedAt: daysAgo(0.01),
      demStatus: "pending",
      demCoverage: null,
      demLater: paradiso.eleDem,
      pollsLeft: POLLS_UNTIL_DEM,
      source: "dem",
      smoothing: 3,
      boundaries: [],
      waypoints: paradiso.waypoints,
      dist: paradiso.dist,
      lat: paradiso.lat,
      lon: paradiso.lon,
      eleGpx: paradiso.eleGpx,
      eleDem: paradiso.eleDem.map(() => null),
    },
  ];
}

// --- API shapes -----------------------------------------------------------------------------

function effectiveSource(course: StoredCourse): ElevationSource {
  return course.source === "dem" && course.demStatus !== "ready" ? "gpx" : course.source;
}

function elevations(course: StoredCourse, source: ElevationSource) {
  return source === "dem" ? course.eleDem : course.eleGpx;
}

function toSummary(course: StoredCourse): CourseSummary {
  const totals = profileTotals(
    course.dist,
    elevations(course, effectiveSource(course)),
    course.smoothing,
  );
  return {
    id: course.id,
    name: course.name,
    distance_km: Math.round((course.dist.at(-1) ?? 0) * 1000) / 1000,
    gain_m: totals?.gain_m ?? null,
    loss_m: totals?.loss_m ?? null,
    dem_status: course.demStatus,
    created_at: course.createdAt,
    updated_at: course.updatedAt,
  };
}

function toDetail(course: StoredCourse): CourseDetail {
  return {
    ...toSummary(course),
    waypoints: course.waypoints,
    boundaries_km: course.boundaries,
    elevation_source: effectiveSource(course),
    saved_elevation_source: course.source,
    smoothing_m: course.smoothing,
    dem_coverage: course.demCoverage,
    profile: {
      dist_km: course.dist,
      lat: course.lat,
      lon: course.lon,
      ele_gpx: course.eleGpx,
      ele_dem: course.eleDem,
      totals: {
        dem: profileTotals(course.dist, course.eleDem, course.smoothing),
        gpx: profileTotals(course.dist, course.eleGpx, course.smoothing),
      },
    },
  };
}

/** Pending courses get their terrain elevation after a few polls, like the real worker. */
function advanceDem(course: StoredCourse): void {
  if (course.demStatus !== "pending") return;
  course.pollsLeft -= 1;
  if (course.pollsLeft > 0) return;
  if (course.demLater) {
    course.eleDem = course.demLater;
    course.demStatus = "ready";
    course.demCoverage = 0.994;
  } else {
    course.demStatus = "unavailable";
    course.demCoverage = 0.12;
    course.source = "gpx";
  }
}

// --- Minimal GPX parsing for uploads --------------------------------------------------------

function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function uuid(random: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

class GpxProblem extends Error {}

/**
 * The uploaded `file` part. Falls back to reading the multipart body by hand:
 * jsdom's XMLHttpRequest (in tests) writes LF line breaks, which undici's
 * FormData parser rejects.
 */
async function readUpload(
  request: Request,
): Promise<{ name: string; size: number; text: string } | null> {
  try {
    const file = (await request.clone().formData()).get("file");
    if (!(file instanceof File)) return null;
    return { name: file.name, size: file.size, text: await file.text() };
  } catch {
    const raw = await request.text();
    const match =
      /name="file"; filename="([^"]*)"\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)\r?\n--/.exec(raw);
    if (!match) return null;
    const text = match[2] ?? "";
    return { name: match[1] ?? "", size: new Blob([text]).size, text };
  }
}

function readPoints(doc: Document, tag: string) {
  return Array.from(doc.getElementsByTagNameNS("*", tag)).flatMap((el) => {
    const lat = Number(el.getAttribute("lat"));
    const lon = Number(el.getAttribute("lon"));
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    ) {
      return [];
    }
    const eleText = el.getElementsByTagNameNS("*", "ele")[0]?.textContent;
    const ele = eleText ? Number(eleText) : Number.NaN;
    const name = el.getElementsByTagNameNS("*", "name")[0]?.textContent.trim() ?? "";
    return [{ lat, lon, ele: Number.isFinite(ele) ? ele : null, name }];
  });
}

function parseGpx(text: string) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new GpxProblem("Could not parse GPX file: the XML is malformed.");
  }
  let points = readPoints(doc, "trkpt");
  if (points.length === 0) points = readPoints(doc, "rtept");
  if (points.length < 2) {
    throw new GpxProblem(
      "No track points (<trkpt>) or route points (<rtept>) found in the GPX file.",
    );
  }
  const allLat = points.map((point) => point.lat);
  const allLon = points.map((point) => point.lon);
  const allDist = cumulativeKm(allLat, allLon);
  if ((allDist.at(-1) ?? 0) <= 0) throw new GpxProblem("The GPX file has no track to follow.");
  const step = Math.max(1, Math.ceil(points.length / MAX_POINTS));
  const keep = points.map((_, i) => i).filter((i) => i % step === 0 || i === points.length - 1);
  const waypoints = readPoints(doc, "wpt")
    .map((wpt) => {
      let best = 0;
      let bestGap = Number.POSITIVE_INFINITY;
      allLat.forEach((lat, i) => {
        const gap = haversineKm(wpt.lat, wpt.lon, lat, allLon[i] ?? 0);
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      });
      return { km: Math.round((allDist[best] ?? 0) * 1000) / 1000, name: wpt.name };
    })
    .sort((a, b) => a.km - b.km);
  return {
    dist: keep.map((i) => allDist[i] ?? 0),
    lat: keep.map((i) => allLat[i] ?? 0),
    lon: keep.map((i) => allLon[i] ?? 0),
    ele: keep.map((i) => points[i]?.ele ?? null),
    waypoints,
  };
}

/** Terrain elevation stand-in for uploads: the GPX elevation, smoothed over ±5 points. */
function smoothed(eles: readonly (number | null)[]): (number | null)[] {
  return eles.map((_, i) => {
    const window = eles.slice(Math.max(0, i - 5), i + 6).filter((e): e is number => e !== null);
    if (window.length === 0) return null;
    return Math.round((window.reduce((sum, e) => sum + e, 0) / window.length) * 10) / 10;
  });
}

// --- Predictions ----------------------------------------------------------------------------

/** About 6:20 /km on the flat, 100 m of climbing ≈ 1 km, descents a little, plus fatigue. */
function predictSeconds(segment: {
  dist_km: number;
  gain_m: number;
  loss_m: number;
  to_km: number;
}) {
  const effortKm = segment.dist_km + segment.gain_m / 100 + segment.loss_m / 400;
  const fatigue = 1 + segment.to_km / 180;
  return Math.round(effortKm * 380 * fatigue);
}

// --- Handlers -------------------------------------------------------------------------------

export function createCoursesHandlers(state: MockState, tools: MockTools) {
  const { http, track, csrfOk, problem, problemReply, notAuthenticated, badCsrf } = tools;
  const courses = seedCourses();
  const random = mulberry32(99);

  const find = (id: string) => courses.find((course) => course.id === id);
  const notFound = () =>
    problemReply(404, problem(404, "Not Found", { detail: "No such course." }));
  const invalid = (detail: string, field?: string): Response =>
    problemReply(
      422,
      problem(422, "The request is invalid.", {
        detail,
        ...(field ? { errors: [{ loc: ["body", field], msg: detail }] } : {}),
      }),
    );
  const typed = (type: string, status: number, title: string, detail: string): Problem =>
    problem(status, title, { type: `${PROBLEM_BASE}${type}`, detail });

  return [
    http.get("/api/courses", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      courses.forEach(advanceDem);
      const items = [...courses]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(toSummary);
      return response(200).json({ items });
    }),

    http.post("/api/courses", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const file = await readUpload(request);
      if (!file) return response.untyped(invalid("Attach a .gpx file as `file`.", "file"));
      if (!file.name.toLowerCase().endsWith(".gpx")) {
        return response.untyped(
          problemReply(
            415,
            problem(415, "Unsupported Media Type", { detail: "Upload a .gpx file." }),
          ),
        );
      }
      if (file.size > MAX_BYTES || file.name.toLowerCase().includes("too-large")) {
        return response.untyped(
          problemReply(
            413,
            problem(413, "Request Entity Too Large", { detail: "GPX files are limited to 10 MB." }),
          ),
        );
      }
      const text = file.text;
      const hash = hashText(text);
      const existing = courses.find((course) => course.hash === hash);
      if (existing) return response.untyped(HttpResponse.json(toDetail(existing), { status: 200 }));

      let parsed;
      try {
        parsed = parseGpx(text);
      } catch (error) {
        if (error instanceof GpxProblem) return response.untyped(invalid(error.message));
        throw error;
      }
      const noDem = file.name.toLowerCase().includes("nodem");
      if (noDem && parsed.ele.every((ele) => ele === null)) {
        return response.untyped(
          invalid("This GPX has no elevation and the terrain model doesn't cover it."),
        );
      }
      const now = new Date().toISOString();
      const stem = file.name
        .replace(/\.gpx$/i, "")
        .trim()
        .slice(0, 100);
      const course: StoredCourse = {
        id: uuid(random),
        name: stem || "Untitled course",
        hash,
        createdAt: now,
        updatedAt: now,
        demStatus: "pending",
        demCoverage: null,
        demLater: noDem ? null : smoothed(parsed.ele),
        pollsLeft: POLLS_UNTIL_DEM,
        source: "dem",
        smoothing: 3,
        boundaries: [],
        waypoints: parsed.waypoints,
        dist: parsed.dist,
        lat: parsed.lat,
        lon: parsed.lon,
        eleGpx: parsed.ele,
        eleDem: parsed.ele.map(() => null),
      };
      courses.push(course);
      return response(201).json(toDetail(course));
    }),

    http.get("/api/courses/{course_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      const course = find(params.course_id);
      if (!course) return response.untyped(notFound());
      advanceDem(course);
      return response(200).json(toDetail(course));
    }),

    http.patch("/api/courses/{course_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const course = find(params.course_id);
      if (!course) return response.untyped(notFound());
      const body = await request.json();
      const total = course.dist.at(-1) ?? 0;

      if (body.name !== undefined && body.name !== null) {
        const name = body.name.trim();
        if (name.length < 1 || name.length > 100) {
          return response.untyped(invalid("Use 1 to 100 characters.", "name"));
        }
      }
      if (body.boundaries_km) {
        if (body.boundaries_km.some((km) => !Number.isFinite(km) || km <= 0 || km >= total)) {
          return response.untyped(
            invalid(`Splits must lie between 0 and ${total.toFixed(2)} km.`, "boundaries_km"),
          );
        }
      }
      if (body.elevation_source !== undefined && body.elevation_source !== null) {
        if (body.elevation_source !== "dem" && body.elevation_source !== "gpx") {
          return response.untyped(invalid("elevation_source must be 'dem' or 'gpx'."));
        }
        if (body.elevation_source === "dem" && course.demStatus === "unavailable") {
          return response.untyped(invalid("The terrain model doesn't cover this course."));
        }
      }
      if (body.smoothing_m !== undefined && body.smoothing_m !== null) {
        if (body.smoothing_m < 0 || body.smoothing_m > 50) {
          return response.untyped(invalid("Smoothing must be between 0 and 50 m.", "smoothing_m"));
        }
      }

      if (body.name) course.name = body.name.trim();
      if (body.boundaries_km) {
        course.boundaries = [
          ...new Set(body.boundaries_km.map((km) => Math.round(km * 1000) / 1000)),
        ].sort((a, b) => a - b);
      }
      if (body.elevation_source === "dem" || body.elevation_source === "gpx") {
        course.source = body.elevation_source;
      }
      if (typeof body.smoothing_m === "number") course.smoothing = body.smoothing_m;
      course.updatedAt = new Date().toISOString();
      return response(200).json(toDetail(course));
    }),

    http.delete("/api/courses/{course_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const index = courses.findIndex((course) => course.id === params.course_id);
      if (index === -1) return response.untyped(notFound());
      courses.splice(index, 1);
      return response(204).empty();
    }),

    http.post("/api/predictions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const body = await request.json();
      // Race predictions belong to the races area; only courses are answered here.
      if (!body.course_id) return undefined;
      const course = find(body.course_id);
      if (!course) return response.untyped(notFound());
      const lowered = course.name.toLowerCase();
      if (lowered.includes("nomodel")) {
        return response.untyped(
          problemReply(
            409,
            typed(
              "no-active-model",
              409,
              "Conflict",
              "You have no trained model yet. Train one from your results first.",
            ),
          ),
        );
      }
      if (lowered.includes("stale")) {
        return response.untyped(
          problemReply(
            409,
            typed(
              "stale-model",
              409,
              "Conflict",
              "Your model was trained with an older version of the app. Please train it again.",
            ),
          ),
        );
      }
      const requested =
        body.elevation_source === "gpx" || body.elevation_source === "dem"
          ? body.elevation_source
          : course.source;
      const source: ElevationSource =
        requested === "dem" && course.demStatus !== "ready" ? "gpx" : requested;
      const total = course.dist.at(-1) ?? 0;
      const boundaries = body.boundaries_km ?? course.boundaries;
      if (boundaries.some((km) => km <= 0 || km >= total)) {
        return response.untyped(
          invalid(`Splits must lie between 0 and ${total.toFixed(2)} km.`, "boundaries_km"),
        );
      }
      const profile = buildProfile(
        course.dist,
        elevations(course, source),
        body.smoothing_m ?? course.smoothing,
      );
      const segments = segmentStats(profile, boundaries).map((segment) => ({
        from_km: Math.round(segment.from_km * 1000) / 1000,
        to_km: Math.round(segment.to_km * 1000) / 1000,
        dist_km: Math.round(segment.dist_km * 1000) / 1000,
        gain_m: segment.gain_m,
        loss_m: segment.loss_m,
        seconds: predictSeconds(segment),
      }));
      const warnings = segments.some((segment) => segment.dist_km >= 30)
        ? [
            "Some legs are longer than 30 km, beyond what the model was trained on; their times are less reliable.",
          ]
        : [];
      return response(200).json({
        model_id: "0c9e2b1a-5d4f-4e3a-9b8c-7d6e5f4a3b2c",
        segments,
        total_seconds: segments.reduce((sum, segment) => sum + segment.seconds, 0),
        warnings,
      });
    }),
  ];
}
