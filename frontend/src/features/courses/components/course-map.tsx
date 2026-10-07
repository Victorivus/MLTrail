/**
 * The course on a MapLibre map (lazy chunk, with MapLibre's CSS): the track
 * coloured by gradient over a dark casing, start/finish, waypoints and
 * numbered split markers, a marker synced with the profile hover, and an
 * optional 3D terrain from the AWS terrain tiles.
 *
 * Base map: OpenFreeMap vector tiles (liberty in light, dark in dark mode).
 * Hosts allowed by the CSP: tiles.openfreemap.org, s3.amazonaws.com.
 */
import "maplibre-gl/dist/maplibre-gl.css";

import { BoxIcon, ScanIcon } from "lucide-react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { useEditor } from "../editor/context";
import type { GradeRun } from "../lib/gradient";
import { interp, nearestIndex } from "../lib/profile";
import { useVizColors, type VizColors } from "../lib/viz-colors";

maplibregl.setWorkerUrl(workerUrl);

const STYLES = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
/** Room for the buttons overlaid on the top corners. */
const FIT_PADDING = { top: 56, bottom: 32, left: 32, right: 56 };
const FONT_REGULAR = ["Noto Sans Regular"];
const FONT_BOLD = ["Noto Sans Bold"];

type Geometry =
  { type: "LineString"; coordinates: number[][] } | { type: "Point"; coordinates: number[] };
interface Feature {
  type: "Feature";
  properties: Record<string, string | number>;
  geometry: Geometry;
}
const collection = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });

interface MapData {
  track: Feature[];
  splits: Feature[];
  waypoints: Feature[];
  ends: Feature[];
  bounds: maplibregl.LngLatBounds | null;
}

function buildData(
  lat: readonly number[],
  lon: readonly number[],
  dist: readonly number[],
  runs: readonly GradeRun[],
  splits: readonly number[],
  waypoints: readonly { km: number; name: string }[],
  labels: { start: string; finish: string; startFinish: string },
): MapData {
  const at = (km: number): [number, number] => [interp(dist, lon, km), interp(dist, lat, km)];
  const track: Feature[] =
    runs.length > 0
      ? runs.map((run) => ({
          type: "Feature",
          properties: { grade: run.gradeClass },
          geometry: {
            type: "LineString",
            coordinates: lat
              .slice(run.start, run.end + 1)
              .map((la, i) => [lon[run.start + i] ?? 0, la]),
          },
        }))
      : [
          {
            type: "Feature",
            properties: { grade: 0 },
            geometry: { type: "LineString", coordinates: lat.map((la, i) => [lon[i] ?? 0, la]) },
          },
        ];
  const first: [number, number] = [lon[0] ?? 0, lat[0] ?? 0];
  const last: [number, number] = [lon.at(-1) ?? 0, lat.at(-1) ?? 0];
  const loop =
    Math.hypot((first[0] - last[0]) * Math.cos((first[1] * Math.PI) / 180), first[1] - last[1]) *
      111.32 <
    0.3;
  const ends: Feature[] = loop
    ? [
        {
          type: "Feature",
          properties: { label: labels.startFinish, kind: "start" },
          geometry: { type: "Point", coordinates: first },
        },
      ]
    : [
        {
          type: "Feature",
          properties: { label: labels.start, kind: "start" },
          geometry: { type: "Point", coordinates: first },
        },
        {
          type: "Feature",
          properties: { label: labels.finish, kind: "finish" },
          geometry: { type: "Point", coordinates: last },
        },
      ];
  let bounds: maplibregl.LngLatBounds | null = null;
  if (lat.length > 0) {
    bounds = new maplibregl.LngLatBounds(first, first);
    lat.forEach((la, i) => bounds?.extend([lon[i] ?? 0, la]));
  }
  return {
    track,
    splits: splits.map((km, i) => ({
      type: "Feature",
      properties: { n: i + 1 },
      geometry: { type: "Point", coordinates: at(km) },
    })),
    waypoints: waypoints.map((waypoint) => ({
      type: "Feature",
      properties: { name: waypoint.name },
      geometry: { type: "Point", coordinates: at(waypoint.km) },
    })),
    ends,
    bounds,
  };
}

function setData(map: MapLibreMap, id: string, features: Feature[]) {
  const source = map.getSource<GeoJSONSource>(id);
  void source?.setData(collection(features));
}

function addCourseLayers(map: MapLibreMap, data: MapData, colors: VizColors, terrain: boolean) {
  const add = (id: string, features: Feature[]) => {
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: collection(features) });
    else setData(map, id, features);
  };
  add("course-track", data.track);
  add("course-splits", data.splits);
  add("course-waypoints", data.waypoints);
  add("course-ends", data.ends);

  const grade = (i: number) => colors.grades[i] ?? "#888888";
  const gradeColor: maplibregl.ExpressionSpecification = [
    "match",
    ["get", "grade"],
    0,
    grade(0),
    1,
    grade(1),
    2,
    grade(2),
    3,
    grade(3),
    4,
    grade(4),
    grade(5),
  ];

  if (!map.getLayer("course-casing")) {
    map.addLayer({
      id: "course-casing",
      type: "line",
      source: "course-track",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": colors.casing,
        "line-opacity": 0.6,
        "line-width": ["interpolate", ["linear"], ["zoom"], 9, 5, 14, 9],
      },
    });
    map.addLayer({
      id: "course-line",
      type: "line",
      source: "course-track",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": gradeColor,
        "line-width": ["interpolate", ["linear"], ["zoom"], 9, 3, 14, 5.5],
      },
    });
    // Invisible and wide, so hovering near the line is enough.
    map.addLayer({
      id: "course-hit",
      type: "line",
      source: "course-track",
      paint: { "line-color": "#000000", "line-opacity": 0, "line-width": 18 },
    });
    map.addLayer({
      id: "course-waypoints",
      type: "circle",
      source: "course-waypoints",
      paint: {
        "circle-radius": 4,
        "circle-color": colors.surface,
        "circle-stroke-color": colors.waypoint,
        "circle-stroke-width": 1.75,
      },
    });
    map.addLayer({
      id: "course-waypoint-labels",
      type: "symbol",
      source: "course-waypoints",
      minzoom: 10,
      layout: {
        "text-field": ["get", "name"],
        "text-font": FONT_REGULAR,
        "text-size": 11.5,
        "text-offset": [0, 1.1],
        "text-anchor": "top",
        "text-optional": true,
      },
      paint: {
        "text-color": colors.waypoint,
        "text-halo-color": colors.surface,
        "text-halo-width": 1.5,
      },
    });
    map.addLayer({
      id: "course-ends",
      type: "circle",
      source: "course-ends",
      paint: {
        "circle-radius": 7,
        "circle-color": ["match", ["get", "kind"], "finish", colors.casing, colors.cumulative],
        "circle-stroke-color": colors.surface,
        "circle-stroke-width": 2.5,
      },
    });
    map.addLayer({
      id: "course-end-labels",
      type: "symbol",
      source: "course-ends",
      layout: {
        "text-field": ["get", "label"],
        "text-font": FONT_BOLD,
        "text-size": 12,
        "text-offset": [0, -1.4],
        "text-anchor": "bottom",
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": colors.waypoint,
        "text-halo-color": colors.surface,
        "text-halo-width": 1.75,
      },
    });
    map.addLayer({
      id: "course-splits",
      type: "circle",
      source: "course-splits",
      paint: {
        "circle-radius": 9,
        "circle-color": colors.split,
        "circle-stroke-color": colors.surface,
        "circle-stroke-width": 2,
      },
    });
    map.addLayer({
      id: "course-split-labels",
      type: "symbol",
      source: "course-splits",
      layout: {
        "text-field": ["to-string", ["get", "n"]],
        "text-font": FONT_BOLD,
        "text-size": 11,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: { "text-color": colors.surface },
    });
  }
  applyTerrain(map, terrain);
}

function applyTerrain(map: MapLibreMap, on: boolean) {
  if (on) {
    if (!map.getSource("course-terrain")) {
      map.addSource("course-terrain", {
        type: "raster-dem",
        tiles: [TERRAIN_TILES],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 15,
        attribution: "Terrain: Mapzen / AWS Open Data",
      });
    }
    map.setTerrain({ source: "course-terrain", exaggeration: 1.4 });
  } else if (map.getTerrain()) {
    map.setTerrain(null);
  }
}

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function CourseMap() {
  const { t } = useTranslation("courses");
  const editor = useEditor();
  const { course, runs, splits, hover } = editor;
  const { colors, theme } = useVizColors();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [failed] = useState(() => !supportsWebGL());
  const [terrain, setTerrain] = useState(false);
  const { lat, lon, dist_km: dist } = course.profile;

  const data = useMemo(
    () =>
      buildData(lat, lon, dist, runs, splits.present, course.waypoints, {
        start: t("map.start"),
        finish: t("map.finish"),
        startFinish: t("map.startFinish"),
      }),
    [lat, lon, dist, runs, splits.present, course.waypoints, t],
  );
  // Read by MapLibre callbacks, which outlive renders.
  const latest = useRef({ data, colors, terrain });
  useEffect(() => {
    latest.current = { data, colors, terrain };
  });

  // Create the map once; the style follows the theme below.
  useEffect(() => {
    const element = container.current;
    if (!element || failed) return;
    let map: MapLibreMap;
    try {
      map = new maplibregl.Map({
        container: element,
        style: STYLES[document.documentElement.classList.contains("dark") ? "dark" : "light"],
        bounds: latest.current.data.bounds ?? undefined,
        fitBoundsOptions: { padding: FIT_PADDING },
        attributionControl: { compact: true },
        cooperativeGestures: window.matchMedia("(pointer: coarse)").matches,
        maxPitch: 75,
      });
    } catch (error) {
      console.error("The map could not start", error);
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    // The container may have changed size while the chunk loaded: fit once it is laid out.
    map.once("load", () => {
      map.resize();
      const bounds = latest.current.data.bounds;
      if (bounds) map.fitBounds(bounds, { padding: FIT_PADDING, duration: 0 });
    });
    map.on("style.load", () => {
      const { data: current, colors: palette, terrain: on } = latest.current;
      addCourseLayers(map, current, palette, on);
    });

    // Hover on the track moves the profile cursor.
    let mapOwnsHover = false;
    map.on("mousemove", "course-hit", (event) => {
      const { lngLat } = event;
      const cos = Math.cos((lngLat.lat * Math.PI) / 180);
      let best = 0;
      let bestGap = Number.POSITIVE_INFINITY;
      for (let i = 0; i < lat.length; i++) {
        const dx = ((lon[i] ?? 0) - lngLat.lng) * cos;
        const dy = (lat[i] ?? 0) - lngLat.lat;
        const gap = dx * dx + dy * dy;
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      }
      mapOwnsHover = true;
      map.getCanvas().style.cursor = "crosshair";
      hover.set(dist[best] ?? null);
    });
    map.on("mouseleave", "course-hit", () => {
      map.getCanvas().style.cursor = "";
      if (mapOwnsHover) hover.set(null);
      mapOwnsHover = false;
    });

    // The marker that follows the profile hover.
    const dot = document.createElement("div");
    dot.className = "course-hover-marker";
    Object.assign(dot.style, {
      width: "16px",
      height: "16px",
      borderRadius: "9999px",
      border: "3px solid #ffffff",
      boxShadow: "0 0 0 2px rgb(0 0 0 / 0.45), 0 1px 4px rgb(0 0 0 / 0.35)",
      pointerEvents: "none",
      display: "none",
    });
    const marker = new maplibregl.Marker({ element: dot })
      .setLngLat([lon[0] ?? 0, lat[0] ?? 0])
      .addTo(map);
    const unsubscribe = hover.subscribe(() => {
      const km = hover.get();
      if (km === null) {
        dot.style.display = "none";
        return;
      }
      const i = nearestIndex(dist, km);
      dot.style.display = "block";
      dot.style.background = latest.current.colors.cursor;
      marker.setLngLat([interp(dist, lon, km), interp(dist, lat, km)]);
      if (i < 0) dot.style.display = "none";
    });

    return () => {
      unsubscribe();
      map.remove();
      mapRef.current = null;
    };
    // The profile arrays are stable for a course; the page remounts per course.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme: swap the base style; the course layers are re-added on style.load.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(STYLES[theme], { diff: false });
  }, [theme]);

  // Data: splits, gradient colours (source changes), waypoints.
  useEffect(() => {
    const map = mapRef.current;
    if (!map?.isStyleLoaded() || !map.getSource("course-track")) return;
    setData(map, "course-track", data.track);
    setData(map, "course-splits", data.splits);
    setData(map, "course-waypoints", data.waypoints);
    setData(map, "course-ends", data.ends);
  }, [data]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map?.isStyleLoaded()) return;
    applyTerrain(map, terrain);
    map.easeTo({ pitch: terrain ? 60 : 0, duration: 600 });
  }, [terrain]);

  function fit() {
    const bounds = latest.current.data.bounds;
    if (bounds)
      mapRef.current?.fitBounds(bounds, {
        padding: FIT_PADDING,
        pitch: terrain ? 60 : 0,
        duration: 600,
      });
  }

  if (failed) {
    return (
      <div className="flex size-full items-center justify-center bg-muted p-6 text-center text-sm text-muted-foreground">
        <p className="max-w-sm">{t("map.unavailable")}</p>
      </div>
    );
  }

  return (
    <div className="course-map relative size-full">
      {/* Inline position: MapLibre's unlayered CSS (.maplibregl-map) beats Tailwind's layers. */}
      <div ref={container} style={{ position: "absolute", inset: 0 }} />
      <div className="absolute top-2.5 left-2.5 flex gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="bg-card/95 shadow-sm backdrop-blur aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary-soft-foreground"
          aria-pressed={terrain}
          onClick={() => setTerrain((on) => !on)}
          title={t("map.terrainToggle")}
        >
          <BoxIcon aria-hidden />
          {t("map.terrainOn")}
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          className="bg-card/95 shadow-sm backdrop-blur"
          onClick={fit}
          aria-label={t("map.fit")}
          title={t("map.fit")}
        >
          <ScanIcon aria-hidden />
        </Button>
      </div>
    </div>
  );
}
