/**
 * The driver's Map tab (D10): where I am, and the next stop. Uses the same map engine choice as
 * the owner app (the phone's own map, or OpenStreetMap). "You" is drawn from the phone's own fix
 * (or the last position it sent), so it shows even before the map finds the phone, and the map
 * fits both you and the next stop.
 */
import { Camera, Map, Marker as MlMarker, UserLocation, type CameraRef } from "@maplibre/maplibre-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Marker } from "react-native-maps";
import { useMapEngine, useNativeProvider } from "@/map/mapEngine";
import { DEFAULT_CENTER, styleUrl } from "@/map/model";
import { regionFor } from "@/driver/model";
import { isDark } from "@/theme";

export type Stop = { lat: number; lon: number; kind: "pickup" | "delivery"; title: string } | null;
export type Me = { latitude: number; longitude: number } | null;

/** Room for the next-stop card at the bottom and the status chip at the top. */
const EDGE = { top: 90, right: 60, bottom: 230, left: 60 };

export function DriveMap({ stop, me }: { stop: Stop; me: Me }) {
  const engine = useMapEngine();
  const provider = useNativeProvider();
  const color = stop?.kind === "pickup" ? "#136c35" : "#d81e2c";
  const points = [...(me ? [me] : []), ...(stop ? [{ latitude: stop.lat, longitude: stop.lon }] : [])];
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
        {me ? (
          <Marker coordinate={me} title="You" anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            <View style={styles.me} />
          </Marker>
        ) : null}
        {stop ? <Marker coordinate={{ latitude: stop.lat, longitude: stop.lon }} title={stop.title} pinColor={color} /> : null}
      </MapView>
    );
  }
  return (
    <Map style={StyleSheet.absoluteFill} mapStyle={styleUrl(isDark ? "dark" : "streets")} logo={false} attribution={false} compass={false} onDidFinishLoadingMap={() => setReady(true)}>
      <Camera ref={camera} initialViewState={{ center: first ? [first.longitude, first.latitude] : DEFAULT_CENTER, zoom: first ? 9 : 5 }} />
      <UserLocation heading accuracy />
      {me ? (
        <MlMarker lngLat={[me.longitude, me.latitude]} anchor="center">
          <View style={styles.me} />
        </MlMarker>
      ) : null}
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
  me: { width: 20, height: 20, borderRadius: 10, borderWidth: 3, borderColor: "#ffffff", backgroundColor: "#1d4ed8", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 3 }
});
