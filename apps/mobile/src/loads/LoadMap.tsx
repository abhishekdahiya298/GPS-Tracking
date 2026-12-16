/**
 * Maps for loads (MapLibre, both platforms): one load with its route so far, pickup A, delivery B
 * and where the truck or phone is (F4, B3, D5B); or every open load as a dot (B2, broker Map tab).
 * Native code: load it lazily, never inside Expo Go.
 */
import { Camera, GeoJSONSource, Layer, Map, type CameraRef, type PressEventWithFeatures } from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NativeSyntheticEvent } from "react-native";
import { styleUrl } from "../map/model";
import { colors, isDark, themed } from "../theme";
import { loadMapPoint, LOOK_TONE, planLine } from "./brokerModel";
import { loadLook, type LoadSummary } from "./model";

type Bounds = [number, number, number, number];
const PAD = { top: 48, right: 48, bottom: 48, left: 48 };

function boundsOf(points: [number, number][]): Bounds {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [lng, lat] of points) {
    w = Math.min(w, lng);
    e = Math.max(e, lng);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  if (e - w < 0.02) {
    w -= 0.01;
    e += 0.01;
  }
  if (n - s < 0.02) {
    s -= 0.01;
    n += 0.01;
  }
  return [w, s, e, n];
}

const TONE_HEX = { good: "#0f5c2c", brand: "#1d4ed8", warn: "#b45309", bad: "#c42b2b", neutral: "#414b59" } as const;

export interface OneLoad {
  status?: string;
  intermediateStops?: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex?: number;
  pickup: { latitude: number; longitude: number };
  delivery: { latitude: number; longitude: number };
  lastPosition: { latitude: number; longitude: number } | null;
  /** [lon, lat, ms] oldest first. */
  trail?: [number, number, number][];
}

export default function LoadMap({ load, markerColor }: { load: OneLoad; markerColor?: string }) {
  const camera = useRef<CameraRef>(null);
  const [ready, setReady] = useState(false);
  const a: [number, number] = [load.pickup.longitude, load.pickup.latitude];
  const b: [number, number] = [load.delivery.longitude, load.delivery.latitude];
  const at: [number, number] | null = load.lastPosition ? [load.lastPosition.longitude, load.lastPosition.latitude] : null;
  const middle = useMemo(() => (load.intermediateStops ?? []).map(s => [s.longitude, s.latitude] as [number, number]), [load.intermediateStops]);
  const bounds = useMemo(() => boundsOf([a, ...middle, b, ...(at ? [at] : [])]), [middle, a[0], a[1], b[0], b[1], at?.[0], at?.[1]]);

  const trail = useMemo<GeoJSON.Feature<GeoJSON.LineString>>(() => {
    const pts = (load.trail ?? []).map(([lng, lat]) => [lng, lat]);
    return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.length >= 2 ? pts : [a, a] } };
  }, [load.trail]);
  // Still to go (core loadRouteLines): to the pickup first while heading there, then each stop in order; nothing once ended.
  const plan = useMemo<GeoJSON.Feature<GeoJSON.LineString>>(() => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: planLine(load) ?? [a, a] } }), [middle, load.status, load.stopIndex, a[0], a[1], b[0], b[1], at?.[0], at?.[1]]);
  const ends = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point>>(
    () => ({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { color: "#0f5c2c", label: middle.length ? "1" : "A" }, geometry: { type: "Point", coordinates: a } },
        ...middle.map((coordinates, i): GeoJSON.Feature<GeoJSON.Point> => ({ type: "Feature", properties: { color: load.intermediateStops?.[i]?.kind === "pickup" ? "#0f5c2c" : "#1d4ed8", label: String(i + 2) }, geometry: { type: "Point", coordinates } })),
        { type: "Feature", properties: { color: "#1d4ed8", label: middle.length ? String(middle.length + 2) : "B" }, geometry: { type: "Point", coordinates: b } }
      ]
    }),
    [middle, a[0], a[1], b[0], b[1]]
  );
  const here = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point>>(() => ({ type: "FeatureCollection", features: at ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: at } }] : [] }), [at?.[0], at?.[1]]);

  useEffect(() => {
    if (ready) camera.current?.fitBounds(bounds, { padding: PAD, duration: 500 });
  }, [ready, bounds]);

  return (
    <Map style={styles.map} mapStyle={styleUrl(isDark ? "dark" : "streets")} logo={false} touchPitch={false} onDidFinishLoadingMap={() => setReady(true)}>
      <Camera ref={camera} initialViewState={{ bounds, padding: PAD }} maxZoom={16} />
      <GeoJSONSource id="load-plan" data={plan}>
        <Layer id="load-plan-line" type="line" layout={{ "line-cap": "round" }} paint={{ "line-color": isDark ? "#64748b" : "#94a3b8", "line-width": 3, "line-dasharray": [2, 2] }} />
      </GeoJSONSource>
      <GeoJSONSource id="load-trail" data={trail}>
        <Layer id="load-trail-casing" type="line" layout={{ "line-cap": "round", "line-join": "round" }} paint={{ "line-color": "#ffffff", "line-width": 7 }} />
        <Layer id="load-trail-line" type="line" layout={{ "line-cap": "round", "line-join": "round" }} paint={{ "line-color": colors.primary, "line-width": 4 }} />
      </GeoJSONSource>
      <GeoJSONSource id="load-ends" data={ends}>
        <Layer id="load-ends-dots" type="circle" paint={{ "circle-radius": 12, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 }} />
        <Layer id="load-ends-labels" type="symbol" layout={{ "text-field": ["get", "label"], "text-size": 12, "text-font": ["Noto Sans Bold"], "text-allow-overlap": true, "text-ignore-placement": true }} paint={{ "text-color": "#ffffff" }} />
      </GeoJSONSource>
      <GeoJSONSource id="load-here" data={here}>
        <Layer id="load-here-halo" type="circle" paint={{ "circle-radius": 20, "circle-color": markerColor ?? "#0f5c2c", "circle-opacity": 0.2 }} />
        <Layer id="load-here-dot" type="circle" paint={{ "circle-radius": 9, "circle-color": markerColor ?? "#0f5c2c", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 }} />
      </GeoJSONSource>
    </Map>
  );
}

/** Every open load where it is now, coloured by how it stands. Tapping a dot picks that load. */
export function LoadsMap({ loads, selectedId, onSelect }: { loads: LoadSummary[]; selectedId: string | null; onSelect: (id: string | null) => void }) {
  const camera = useRef<CameraRef>(null);
  const [ready, setReady] = useState(false);
  const points = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point>>(
    () => ({
      type: "FeatureCollection",
      features: loads.flatMap((l) => {
        const at = loadMapPoint(l);
        if (!at) return [];
        return [{ type: "Feature" as const, properties: { id: l.id, label: l.reference, color: TONE_HEX[LOOK_TONE[loadLook(l)]], sel: l.id === selectedId ? 1 : 0 }, geometry: { type: "Point" as const, coordinates: at } }];
      })
    }),
    [loads, selectedId]
  );
  const bounds = useMemo(() => (points.features.length ? boundsOf(points.features.map((f) => f.geometry.coordinates as [number, number])) : ([-96, 36, -66, 52] as Bounds)), [points.features.length]);

  useEffect(() => {
    if (ready) camera.current?.fitBounds(bounds, { padding: { top: 140, right: 80, bottom: 260, left: 80 }, duration: 0 });
  }, [ready, bounds]);

  // The picked load: centre on its own dot from the data (the same last position its card describes),
  // and follow it as new positions arrive.
  const picked = selectedId ? loads.find((l) => l.id === selectedId) : undefined;
  const pickedAt = picked ? loadMapPoint(picked) : null;
  useEffect(() => {
    if (ready && pickedAt) camera.current?.easeTo({ center: pickedAt, padding: { top: 140, right: 40, bottom: 300, left: 40 }, duration: 500 });
  }, [ready, selectedId, pickedAt?.[0], pickedAt?.[1]]);

  // The map's own tap fires after a dot's tap; remember the dot so it doesn't clear the pick.
  const dotTapAt = useRef(0);
  const onPress = (e: NativeSyntheticEvent<PressEventWithFeatures>) => {
    const f = e.nativeEvent.features?.[0];
    const id = f?.properties?.id;
    if (typeof id === "string") {
      dotTapAt.current = Date.now();
      onSelect(id);
    }
  };

  return (
    <Map style={styles.map} mapStyle={styleUrl(isDark ? "dark" : "streets")} logo={false} touchPitch={false} onDidFinishLoadingMap={() => setReady(true)} onPress={() => {
        if (Date.now() - dotTapAt.current > 400) onSelect(null);
      }}>
      <Camera ref={camera} initialViewState={{ bounds, padding: { top: 140, right: 80, bottom: 260, left: 80 } }} maxZoom={15} />
      <GeoJSONSource id="loads" data={points} onPress={onPress} hitbox={{ top: 20, right: 20, bottom: 20, left: 20 }}>
        <Layer id="loads-halo" type="circle" filter={["==", ["get", "sel"], 1]} paint={{ "circle-radius": 22, "circle-color": ["get", "color"], "circle-opacity": 0.22 }} />
        <Layer id="loads-dot" type="circle" paint={{ "circle-radius": ["case", ["==", ["get", "sel"], 1], 11, 9], "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 }} />
        <Layer
          id="loads-label"
          type="symbol"
          layout={{ "text-field": ["get", "label"], "text-size": 11, "text-font": ["Noto Sans Bold"], "text-offset": [0, 1.5], "text-anchor": "top", "text-allow-overlap": false, "symbol-sort-key": ["-", 1, ["get", "sel"]] }}
          paint={{ "text-color": isDark ? "#f1f3f6" : "#0f172a", "text-halo-color": isDark ? "#0d1117" : "#ffffff", "text-halo-width": 1.5 }}
        />
      </GeoJSONSource>
    </Map>
  );
}

const styles = themed(() => ({ map: { flex: 1 } }));
