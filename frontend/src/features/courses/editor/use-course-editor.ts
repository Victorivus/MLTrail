/**
 * The course editor's state: splits (with undo/redo), elevation source and
 * smoothing, saved to the course with a debounced PATCH, plus everything
 * derived from them (cumulative profile, D+/D- per segment, gradients).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { useApi } from "@/lib/api/context";
import type { CourseDetail, CourseUpdate } from "@/lib/api/schema";

import { courseKeys, updateCourse, useUpdateCourse } from "../api";
import { gradients, gradeRuns, type GradeRun } from "../lib/gradient";
import { createHoverStore, type HoverStore } from "../lib/hover-store";
import {
  buildProfile,
  fillElevations,
  normalizeCuts,
  parseElevationSource,
  profileTotals,
  segmentStats,
  type CumulativeProfile,
  type ElevationSource,
  type ElevationTotals,
  type SegmentStats,
} from "../lib/profile";
import { initSplits, splitsReducer, type SplitsAction, type SplitsState } from "../lib/splits";

/** Quiet time after the last edit before the course is saved. */
export const SAVE_DEBOUNCE_MS = 800;

export type SaveStatus = "saved" | "unsaved" | "saving" | "error";

export interface CourseEditor {
  course: CourseDetail;
  totalKm: number;
  splits: SplitsState;
  dispatch: (action: SplitsAction) => void;
  /** The source in use: DEM only once the terrain model is ready. */
  source: ElevationSource;
  setSource: (source: ElevationSource) => void;
  smoothing: number;
  setSmoothing: (smoothing: number) => void;
  /** Elevation per profile point for the active source, gaps filled (null: no elevation). */
  elevation: number[] | null;
  /** The other source's elevation, for comparison (null when it has none). */
  altElevation: number[] | null;
  profile: CumulativeProfile;
  segments: SegmentStats[];
  totals: Record<ElevationSource, ElevationTotals | null>;
  /** True when totals are computed here (smoothing not saved yet), not by the server. */
  totalsEstimated: boolean;
  grades: number[];
  runs: GradeRun[];
  saveStatus: SaveStatus;
  saveError: unknown;
  retrySave: () => void;
  hover: HoverStore;
}

interface Saved {
  boundaries: number[];
  source: ElevationSource | null;
  smoothing: number;
}

function sameList(a: readonly number[], b: readonly number[]) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** The PATCH body for what changed since the last save (null: nothing to save). */
function changes(saved: Saved, current: Saved): CourseUpdate | null {
  const body: CourseUpdate = {};
  if (!sameList(saved.boundaries, current.boundaries)) body.boundaries_km = current.boundaries;
  if (current.source !== null && current.source !== saved.source) {
    body.elevation_source = current.source;
  }
  if (current.smoothing !== saved.smoothing) body.smoothing_m = current.smoothing;
  return Object.keys(body).length > 0 ? body : null;
}

export function useCourseEditor(course: CourseDetail): CourseEditor {
  const api = useApi();
  const queryClient = useQueryClient();
  const totalKm = course.profile.dist_km.at(-1) ?? course.distance_km;
  const demReady = course.dem_status === "ready";

  const [splits, dispatch] = useReducer(splitsReducer, undefined, () =>
    initSplits(course.boundaries_km, totalKm),
  );
  // Only an explicit choice is sent; otherwise follow the server, which switches to DEM by itself.
  const [sourceChoice, setSourceChoice] = useState<ElevationSource | null>(null);
  const [smoothing, setSmoothing] = useState(course.smoothing_m);
  const [hover] = useState(createHoverStore);

  const serverSource = parseElevationSource(course.elevation_source) ?? "gpx";
  const source: ElevationSource = demReady ? (sourceChoice ?? serverSource) : "gpx";

  // --- Saving --------------------------------------------------------------------------------
  const update = useUpdateCourse(course.id);
  const { mutate } = update;
  // What the server has. While DEM is pending the stored source is unknown (the API reports
  // the effective one), so any explicit choice is sent.
  const [saved, setSaved] = useState<Saved>(() => ({
    boundaries: normalizeCuts(course.boundaries_km, totalKm),
    source: demReady ? serverSource : null,
    smoothing: course.smoothing_m,
  }));
  const current = useMemo<Saved>(
    () => ({ boundaries: splits.present, source: sourceChoice, smoothing }),
    [splits.present, sourceChoice, smoothing],
  );
  const pending = useMemo(() => changes(saved, current), [saved, current]);
  const pendingKey = pending ? JSON.stringify(pending) : null;

  const save = useCallback(
    (body: CourseUpdate, snapshot: Saved) => {
      mutate(body, {
        onSuccess: () => {
          setSaved((previous) => ({
            boundaries: body.boundaries_km ?? previous.boundaries,
            source: body.elevation_source ? snapshot.source : previous.source,
            smoothing: body.smoothing_m ?? previous.smoothing,
          }));
        },
      });
    },
    [mutate],
  );

  const latest = useRef({ pending, current });
  useEffect(() => {
    latest.current = { pending, current };
  });

  useEffect(() => {
    if (pendingKey === null) return;
    const timer = window.setTimeout(() => {
      const { pending: body, current: snapshot } = latest.current;
      if (body) save(body, snapshot);
    }, SAVE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [pendingKey, save]);

  // Leaving the page within the debounce window still saves the last edit.
  useEffect(
    () => () => {
      const body = latest.current.pending;
      if (!body) return;
      void updateCourse(api, course.id, body).then(
        (fresh) => {
          queryClient.setQueryData(courseKeys.detail(course.id), fresh);
          return queryClient.invalidateQueries({ queryKey: courseKeys.list });
        },
        () => undefined,
      );
    },
    [api, queryClient, course.id],
  );

  const retrySave = useCallback(() => {
    if (pending) save(pending, current);
  }, [pending, current, save]);

  let saveStatus: SaveStatus = "saved";
  if (update.isPending) saveStatus = "saving";
  else if (pending && update.isError) saveStatus = "error";
  else if (pending) saveStatus = "unsaved";

  // --- Derived data --------------------------------------------------------------------------
  const { dist_km: dist, ele_dem: eleDem, ele_gpx: eleGpx } = course.profile;
  const elevation = useMemo(
    () => fillElevations(source === "dem" ? eleDem : eleGpx),
    [source, eleDem, eleGpx],
  );
  const altElevation = useMemo(() => {
    if (!demReady) return null;
    return fillElevations(source === "dem" ? eleGpx : eleDem);
  }, [demReady, source, eleDem, eleGpx]);

  const profile = useMemo(
    () => buildProfile(dist, source === "dem" ? eleDem : eleGpx, smoothing),
    [dist, source, eleDem, eleGpx, smoothing],
  );
  const segments = useMemo(() => segmentStats(profile, splits.present), [profile, splits.present]);

  const totalsEstimated = smoothing !== course.smoothing_m;
  const serverTotals = course.profile.totals;
  const totals = useMemo<Record<ElevationSource, ElevationTotals | null>>(() => {
    if (!totalsEstimated) {
      return { dem: serverTotals.dem ?? null, gpx: serverTotals.gpx ?? null };
    }
    return {
      dem: profileTotals(dist, eleDem, smoothing),
      gpx: profileTotals(dist, eleGpx, smoothing),
    };
  }, [totalsEstimated, serverTotals, dist, eleDem, eleGpx, smoothing]);

  const grades = useMemo(() => (elevation ? gradients(dist, elevation) : []), [dist, elevation]);
  const runs = useMemo(() => gradeRuns(grades), [grades]);

  const setSource = useCallback((next: ElevationSource) => {
    setSourceChoice(next);
  }, []);

  return {
    course,
    totalKm,
    splits,
    dispatch,
    source,
    setSource,
    smoothing,
    setSmoothing,
    elevation,
    altElevation,
    profile,
    segments,
    totals,
    totalsEstimated,
    grades,
    runs,
    saveStatus,
    saveError: update.error,
    retrySave,
    hover,
  };
}
