/**
 * The driver's Map tab (D10): where I am, and the next stop. Uses the same map engine choice as
 * the owner app (the phone's own map, or OpenStreetMap). What to draw comes from driveMarkers
 * (driver/model.ts): for a load that follows the truck's tracker, the truck ("Truck 101") is the
 * main marker and "You" is added only from a fresh phone fix; otherwise "You" from the phone (or
 * the last position it sent). The map fits every marker and the next stop.
 */
import { Camera, Map, Marker as MlMarker, UserLocation, type CameraRef } from "@maplibre/maplibre-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import MapView, { Marker } from "react-native-maps";
import { useMapEngine, useNativeProvider } from "@/map/mapEngine";
import { DEFAULT_CENTER, styleUrl } from "@/map/model";
import { regionFor, type DriveMarker } from "@/driver/model";
import { isDark } from "@/theme";

export type Stop = { lat: number; lon: number; kind: "pickup" | "delivery"; title: string } | null;

/** Room for the next-stop card at the bottom and the status chip at the top. */
const EDGE = { top: 90, right: 60, bottom: 230, left: 60 };

/** The marker's look: the blue "You" dot, or the truck with its name. */
function MarkerBody({ m }: { m: DriveMarker }) {
  if (m.kind === "you") return <View style={styles.me} />;
  return (
    <View style={styles.truck}>
      <Text style={styles.truckText} numberOfLines={1}>{m.label}</Text>
    </View>
  );
}

export function DriveMap({ stop, main, you, fit }: { stop: Stop; main: DriveMarker | null; you: DriveMarker | null; fit: { latitude: number; longitude: number }[] }) {
  const engine = useMapEngine();
  const provider = useNativeProvider();
  const color = stop?.kind === "pickup" ? "#136c35" : "#d81e2c";
  const points = fit;
  const markers = [main, you].filter((m): m is DriveMarker => m !== null);
  const key = points.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`).join("|");
  const native = useRef<MapView>(null);
  const camera = useRef<CameraRef>(null);
  const [ready, setReady] = useState(false);

  // Fit you and the next stop whenever either moves noticeably.
  useEffect(() => {
    if (!ready || !points.length) return;
    if (engine === "native") {
      if (points.length > 1) native.current?.fitToCoordinates(points, { edgePadding: EDGE, animated: true });
      else native.current?.animateToRegion(regionFor(points)!, 400);
    } else {
      const lons = points.map((p) => p.longitude);
      const lats = points.map((p) => p.latitude);
      const pad = points.length > 1 ? 0 : 0.03;
      camera.current?.fitBounds([Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad], { padding: EDGE, duration: 400 });
    }
  }, [ready, key, engine]);

  const first = regionFor(points);
  if (engine === "native") {
    return (
      <MapView
        ref={native}
        provider={provider}
        style={StyleSheet.absoluteFill}
        showsUserLocation
        showsMyLocationButton
        userInterfaceStyle={isDark ? "dark" : "light"}
        initialRegion={first ?? { latitude: DEFAULT_CENTER[1], longitude: DEFAULT_CENTER[0], latitudeDelta: 8, longitudeDelta: 8 }}
        onMapReady={() => setReady(true)}
        toolbarEnabled={false}
      >
        {markers.map((m) => (
          <Marker key={m.kind} coordinate={{ latitude: m.latitude, longitude: m.longitude }} title={m.label} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            <MarkerBody m={m} />
          </Marker>
        ))}
        {stop ? <Marker coordinate={{ latitude: stop.lat, longitude: stop.lon }} title={stop.title} pinColor={color} /> : null}
      </MapView>
    );
  }
  return (
    <Map style={StyleSheet.absoluteFill} mapStyle={styleUrl(isDark ? "dark" : "streets")} logo={false} attribution={false} compass={false} onDidFinishLoadingMap={() => setReady(true)}>
      <Camera ref={camera} initialViewState={{ center: first ? [first.longitude, first.latitude] : DEFAULT_CENTER, zoom: first ? 9 : 5 }} />
      <UserLocation heading accuracy />
      {markers.map((m) => (
        <MlMarker key={m.kind} lngLat={[m.longitude, m.latitude]} anchor="center">
          <View accessible accessibilityLabel={m.label}>
            <MarkerBody m={m} />
          </View>
        </MlMarker>
      ))}
      {stop ? (
        <MlMarker lngLat={[stop.lon, stop.lat]} anchor="bottom">
          <View style={[styles.pin, { backgroundColor: color }]} />
        </MlMarker>
      ) : null}
    </Map>
  );
}

const styles = StyleSheet.create({
  pin: { width: 22, height: 22, borderRadius: 11, borderWidth: 3, borderColor: "#ffffff" },
  truck: { maxWidth: 140, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: 2, borderColor: "#ffffff", backgroundColor: "#0a2463", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 3 },
  truckText: { color: "#ffffff", fontSize: 12, fontWeight: "700" },
  me: { width: 20, height: 20, borderRadius: 10, borderWidth: 3, borderColor: "#ffffff", backgroundColor: "#1d4ed8", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 3 }
});
