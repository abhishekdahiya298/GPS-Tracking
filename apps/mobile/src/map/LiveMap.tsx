import { Ionicons } from "@expo/vector-icons";
import { Camera, GeoJSONSource, Images, Layer, Map, ViewAnnotation, type CameraRef, type GeoJSONSourceRef, type PressEventWithFeatures } from "@maplibre/maplibre-react-native";
import { dateFormatter } from "@rio-gps/core/timezones";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Linking, Platform, Pressable, ScrollView, Text, View, type NativeSyntheticEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api";
import { Chip } from "@/components/kit";
import { Dots, FadeIn, PressableScale, PulseDot, SlideUp } from "@/components/motion";
import { useFleet, useNow } from "@/fleet/FleetProvider";
import { FILTERS, isTracker, STATE_META, coordsText, countByFilter, displayName, fleetState, selectDevices, sheetHeadline, timeAgo, type FleetDevice, type FleetFilter } from "@/fleet/model";
import { haptic } from "@/haptics";
import { colors, elevation, font, isDark, radius, size, space, themed, type } from "@/theme";
import { FleetSheet } from "./FleetSheet";
import { MapSheet, SHEET_HIDDEN, type SheetSnap } from "./MapSheet";
import { useStillSince } from "./useStillSince";
import { VehicleRow } from "@/fleet/VehicleRow";
import { durationText } from "@/trips/model";
import { GlobeIntro } from "./GlobeIntro";
import { DEFAULT_CENTER, DEFAULT_ZOOM, WORLD_VIEW, FOCUS_ZOOM, MAP_STYLES, focusZoom, boundsOf, isMapStyleId, positionOf, readTap, styleUrl, zoneFeatures, type MapStyleId, type Zone } from "./model";
import { fleetFrames, framesInUse, liveFrame } from "./liveFrames";
import { iconImages } from "./sprites";
import { useMapEngine, useNativeProvider } from "./mapEngine";
import { NativeLiveMap, type CameraLike, type NativeMapType } from "./NativeLiveMap";
import { EdgeChips } from "./NeighbourHints";
import { RAIL_WIDTH, VehicleRail } from "./VehicleRail";
import { useIconPrefs } from "./iconPrefs";
import { useAddress } from "./useAddress";
import { iconPrefix, vehicleGlow } from "./model";
import { pillDetail, sheetStops, updatedLine } from "./cardModel";
import { useTodayDistance } from "./useTodayDistance";
import { displayPhone } from "@rio-gps/core/phone";
import { Avatar } from "@/components/Avatar";
import { FilterChipRow, StatusPill as TonePill, toneColors } from "@/components/chips";
import { TONES } from "@/components/chipMeaning";
import { StatusPill, VehiclePicture } from "@/components/kit";
import { loadsApi } from "@/loads/api";
import { routeText } from "@/loads/CarrierCards";
import { driverChips, filterDrivers, type DriverFilter } from "@/loads/carrierModel";
import { driverState } from "@/loads/model";
import { usePolled } from "@/loads/useLoads";
import { softTint } from "@/theme";
import { DRIVER_ROW_H, DriverListSheet, DriverRail, DriverRow, NativeDriverPins, OsmDriverPins, photoOf } from "./DriverLayer";
import { clusterPins, driverOfDevice, driverPins, driversTitle, loadRowText, pinBounds, type MapMode, type PinGroup } from "./driverMapModel";
import { ModeSwitch, PanelActions, PanelHead, PanelNote, PanelRow, PeekLine, PEEK_LINE_H, SlideHint } from "./MapPanels";
import { buttonsFit, panelStops } from "./cardModel";

const NO_DEVICES: FleetDevice[] = [];
/** Movement trails only once the map is close enough for them to read as roads. */
const TRAIL_ZOOM = 11;
/** Zoomed out further than this, vehicles are plain status dots; closer in, the 3D icons. */
const DOT_ZOOM = 4;
import { useGlide } from "./useGlide";

// Left: room for the vehicle rail (F9).
const FIT_PADDING = { top: 190, right: 50, bottom: 240, left: 50 + 64 };
// The phone's own map already keeps its content clear of the search box and the sheet (its map
// padding), so "show all" only needs room for the rail and the pins themselves.
const NATIVE_FIT_PADDING = { top: 56, right: 56, bottom: 48, left: 50 + 64 };
const FOLLOW_ZOOM = FOCUS_ZOOM;
const STYLE_KEY = "rio.map-style";
const MAP_TYPE_KEY = "rio.map-type";
/** The opening: how long the whole Earth is held, and how long the descent to the fleet takes. */
const GLOBE_HOLD_MS = 220;
const DIVE_MS = 1250;
const MAP_TYPES: ReadonlyArray<{ id: NativeMapType; label: string }> = [
  { id: "street", label: "Streets" },
  { id: "satellite", label: "Satellite" },
  { id: "dark", label: "Dark" }
];
const NOT_CLUSTER: ["!", ["has", string]] = ["!", ["has", "point_count"]];
// The dive from space is shown once each time the app is opened, not on every visit to the tab.
let introPlayed = false;

/**
 * The live map. Vehicles are drawn by the map engine itself (pictures, dots and labels from one
 * GeoJSON source), not as React views, so hundreds of vehicles stay smooth. It follows the
 * website's map: status dots when zoomed out, small top-down vehicles that turn with the road
 * when zoomed in, a short trail behind moving vehicles, zones, and a choice of base map.
 */
export default function LiveMap() {
  const router = useRouter();
  const params = useLocalSearchParams<{ device?: string; driver?: string }>();
  const { devices: allDevices, loading, error, units, connection, timeZone, timeFormat } = useFleet();
  const devices = useMemo(() => allDevices.filter(isTracker), [allDevices]);
  const fmt = useMemo(() => dateFormatter(timeZone, timeFormat), [timeZone, timeFormat]);
  const now = useNow();
  const camera = useRef<CameraRef>(null);
  const fitPad = useRef(FIT_PADDING);
  const source = useRef<GeoJSONSourceRef>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Vehicles or drivers: the map, the rail, the search and the card are about one of them at a time.
  const [mode, setMode] = useState<MapMode>(params.driver ? "drivers" : "vehicles");
  const [driverId, setDriverId] = useState<string | null>(null);
  const driverNow = useRef<string | null>(null);
  driverNow.current = driverId;
  const [driverFilter, setDriverFilter] = useState<DriverFilter>("all");
  const [driverListOpen, setDriverListOpen] = useState(false);
  // The zoom in half steps: decides which driver pins overlap and become one numbered circle.
  const [zoomStep, setZoomStep] = useState<number | null>(null);
  const noteZoom = useCallback((z: number) => {
    zoomNow.current = z;
    setZoomStep(Math.round(z * 2) / 2);
  }, []);
  // For the two-step zoom: a second tap on the chosen vehicle goes down to its road.
  const selectedNow = useRef<string | null>(null);
  selectedNow.current = selectedId;
  const [following, setFollowing] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [listOpen, setListOpen] = useState(false);
  const [style, setStyle] = useState<MapStyleId>(isDark ? "dark" : "streets");
  const [styleMenu, setStyleMenu] = useState(false);
  const [mapType, setMapType] = useState<NativeMapType>(isDark ? "dark" : "street");
  // What the map shows now, [west, south, east, north]: tells which vehicles are just off screen.
  const [areaWidth, setAreaWidth] = useState(0);
  const [bounds, setBounds] = useState<[number, number, number, number] | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const insets = useSafeAreaInsets();
  // The selected-vehicle card's height, so the round buttons can sit just above it.
  const [cardHeight, setCardHeight] = useState(0);
  // The chosen vehicle's low card, measured (handle + card + actions), so its low stop shows all of it.
  const [peekFit, setPeekFit] = useState<number | null>(null);
  // The card's rows, measured once it is slid up, so the sheet opens to exactly their height.
  const [bodyFit, setBodyFit] = useState<number | null>(null);
  const [areaHeight, setAreaHeight] = useState(0);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  // Where the vehicle list rests: low, or hidden to its handle when the person swiped it away.
  const fleetRest = useRef<SheetSnap>("peek");
  // Choosing a vehicle starts the sheet low so the map stays big; going back to the fleet returns
  // the list to where it was left (hidden stays hidden).
  const chosen = mode === "vehicles" ? selectedId : driverId;
  useEffect(() => {
    setBodyFit(null);
    setSnap(chosen ? "peek" : fleetRest.current);
  }, [chosen, mode]);
  // Swiping a vehicle's sheet down past its low stop closes it, like its close button.
  const onSnap = useCallback(
    (s: SheetSnap) => {
      if (chosen && s === "hidden") {
        setSelectedId(null);
        setDriverId(null);
        return;
      }
      if (!chosen) fleetRest.current = s === "hidden" ? "hidden" : "peek";
      // One vehicle or driver has two stops only: low and open.
      setSnap(chosen && s === "full" ? "half" : s);
    },
    [chosen]
  );
  const fitted = useRef(false);
  // The Earth shows from the first frame (so a slow map never looks blank) and dives once the fleet is known.
  const [intro, setIntro] = useState(() => !introPlayed && !params.device && !params.driver);
  const [diveReady, setDiveReady] = useState(false);
  const diveTo = useRef<ReturnType<typeof boundsOf>>(null);
  // A tap on a vehicle must not also count as a tap on empty map (which closes the card).
  const vehicleTapAt = useRef(0);
  // How far in the map is right now, and the latest fleet, for use inside tap handlers.
  const zoomNow = useRef<number | null>(null);
  const devicesNow = useRef(devices);
  devicesNow.current = devices;

  // The status filter narrows the map exactly as it narrows the list.
  const visible = useMemo(() => (filter === "all" ? devices : selectDevices(devices, filter, "")), [devices, filter]);
  const prefs = useIconPrefs();
  const engine = useMapEngine();
  fitPad.current = engine === "native" ? NATIVE_FIT_PADDING : FIT_PADDING;
  // Google Maps on iPhone (Google package) has no Apple 3D Earth: it uses the drawn globe intro instead.
  const nativeProvider = useNativeProvider();
  const [cameraBearing, setCameraBearing] = useState(0);
  const isPin = prefs.style === "pin" || prefs.style === "photo";
  // In Drivers the vehicle pictures and trails are not drawn at all.
  const { vehicles, trails } = useGlide(mode === "vehicles" ? visible : NO_DEVICES, units.fmtSpeed, prefs, selectedId);
  const drawnVehicles = useMemo(() => {
    if (prefs.style !== "top" || engine === "native") return vehicles;
    return { ...vehicles, features: vehicles.features.map(f => {
      const p = f.properties;
      return { ...f, properties: { ...p, ...liveFrame(p.body, p.rot, cameraBearing, p.state) } };
    }) };
  }, [vehicles, engine, prefs.style, cameraBearing]);
  // Live 3D: only the pictures on the map now are loaded (there are 384 in all).
  const pinsKey = prefs.style === "top" ? [...new Set(drawnVehicles.features.map((f) => f.properties.pin))].sort().join("|") : "";
  const images = useMemo(() => (prefs.style === "top" ? framesInUse(fleetFrames, pinsKey.split("|")) : iconImages(iconPrefix(prefs))), [prefs, pinsKey]);
  const driversData = usePolled(() => loadsApi.drivers(), []);
  const drivers = useMemo(() => driversData.data ?? [], [driversData.data]);
  const fmtDriverSpeed = useCallback((kph: number) => units.fmtSpeed(kph), [units]);
  const shownDrivers = useMemo(() => (driverFilter === "all" ? drivers : filterDrivers(drivers, driverFilter, "", now)), [drivers, driverFilter, now]);
  const pins = useMemo(() => driverPins(shownDrivers, now, fmtDriverSpeed), [shownDrivers, now, fmtDriverSpeed]);
  const placedPins = useMemo(() => clusterPins(pins, zoomStep, driverId), [pins, zoomStep, driverId]);
  const dChips = useMemo(() => driverChips(driversData.data ? drivers : null, now), [driversData.data, drivers, now]);
  const driver = driverId ? (drivers.find((d) => d.id === driverId) ?? null) : null;
  const driverSt = driver ? driverState(driver, now, fmtDriverSpeed) : null;
  const zoneData = useMemo(() => zoneFeatures(zones), [zones]);
  const counts = useMemo(() => countByFilter(devices), [devices]);
  const selected = devices.find((d) => d.deviceId === selectedId);
  const selectedAt = positionOf(selected);
  const dark = engine === "native" ? mapType === "dark" : style === "dark";

  // The base map the person picked last time, and the organization's zones. Both are optional:
  // without them the map still works.
  useEffect(() => {
    SecureStore.getItemAsync(STYLE_KEY)
      .then((saved) => {
        if (isMapStyleId(saved)) setStyle(saved);
      })
      .catch(() => undefined);
    SecureStore.getItemAsync(MAP_TYPE_KEY)
      .then((saved) => {
        if (saved === "street" || saved === "satellite" || saved === "dark") setMapType(saved);
      })
      .catch(() => undefined);
    api
      .get<{ geofences?: Zone[] }>("geofences")
      .then((body) => {
        if (Array.isArray(body.geofences)) setZones(body.geofences);
      })
      .catch(() => undefined);
  }, []);

  function pickMapType(id: NativeMapType) {
    haptic.tap();
    setStyleMenu(false);
    setMapType(id);
    SecureStore.setItemAsync(MAP_TYPE_KEY, id).catch(() => undefined);
  }
  function pickStyle(id: MapStyleId) {
    haptic.tap();
    setStyleMenu(false);
    if (id === style) return;
    setStyle(id);
    SecureStore.setItemAsync(STYLE_KEY, id).catch(() => undefined);
  }

  const fitAll = useCallback(() => {
    const bounds = mode === "drivers" ? pinBounds(pins) : boundsOf(visible);
    if (bounds) camera.current?.fitBounds(bounds, { padding: fitPad.current, duration: 600 });
  }, [visible, mode, pins]);

  // Switching between vehicles and drivers closes any card and shows all of the new kind.
  const switchMode = useCallback(
    (next: MapMode) => {
      setMode(next);
      setSelectedId(null);
      setDriverId(null);
      setFollowing(false);
      setStyleMenu(false);
      const bounds = next === "drivers" ? pinBounds(driverPins(drivers, Date.now())) : boundsOf(devicesNow.current);
      if (bounds) camera.current?.fitBounds(bounds, { padding: fitPad.current, duration: 600 });
    },
    [drivers]
  );

  // First positions: show the whole fleet once. After that the camera is the person's to move.
  useEffect(() => {
    if (!mapReady || fitted.current || params.device || params.driver) return;
    const bounds = boundsOf(devices);
    if (!bounds) return;
    fitted.current = true;
    if (introPlayed || !intro) {
      camera.current?.fitBounds(bounds, { padding: FIT_PADDING, duration: 0 });
      return;
    }
    // First visit since the app opened: the Earth is already showing; dive to the fleet now.
    introPlayed = true;
    diveTo.current = bounds;
    setDiveReady(true);
  }, [mapReady, devices, params.device, params.driver, intro]);

  const dive = useCallback(() => {
    if (diveTo.current) camera.current?.fitBounds(diveTo.current, { padding: FIT_PADDING, duration: DIVE_MS, easing: "fly" });
  }, []);
  const endIntro = useCallback(() => {
    introPlayed = true;
    setIntro(false);
  }, []);

  // On iPhone with Apple Maps the opening is the real 3D Earth: the map starts as the globe and
  // flies down to the fleet once it is known, like Life360. Other maps use the drawn GlobeIntro.
  const appleGlobe = engine === "native" && Platform.OS === "ios" && !nativeProvider;
  useEffect(() => {
    if (!appleGlobe || !intro) return;
    if (!diveReady) {
      const giveUp = setTimeout(endIntro, 2000);
      return () => clearTimeout(giveUp);
    }
    // Hold on the whole Earth for a moment, then descend; the street map takes over as it lands.
    const start = setTimeout(dive, GLOBE_HOLD_MS);
    const done = setTimeout(endIntro, GLOBE_HOLD_MS + DIVE_MS + 400);
    return () => {
      clearTimeout(start);
      clearTimeout(done);
    };
  }, [appleGlobe, intro, diveReady, dive, endIntro]);

  // Where the camera centres a chosen vehicle: in the open map above the sheet, not under it.
  const cardH = useRef(0);
  cardH.current = cardHeight;
  const focusPad = useCallback(() => ({ top: 170, left: 40 + RAIL_WIDTH, right: 40, bottom: (cardH.current || 260) + 24 }), []);

  const focus = useCallback(
    (deviceId: string) => {
      const at = positionOf(devices.find((d) => d.deviceId === deviceId));
      const again = selectedNow.current === deviceId;
      setFilter("all");
      setMode("vehicles");
      setDriverId(null);
      setSelectedId(deviceId);
      if (!at) return;
      fitted.current = true;
      setFollowing(false);
      camera.current?.flyTo({ center: at, zoom: focusZoom(zoomNow.current, again), duration: 800, padding: focusPad() });
    },
    [devices, focusPad]
  );

  // A driver: from the rail, the list, a pin, or "Locate" on the Drivers screen.
  const focusDriver = useCallback(
    (id: string) => {
      const d = drivers.find((x) => x.id === id);
      const again = driverNow.current === id;
      setMode("drivers");
      setDriverFilter("all");
      setSelectedId(null);
      setDriverId(id);
      setFollowing(false);
      if (!d?.where) return;
      fitted.current = true;
      camera.current?.flyTo({ center: [d.where.longitude, d.where.latitude], zoom: focusZoom(zoomNow.current, again), duration: 800, padding: focusPad() });
    },
    [drivers, focusPad]
  );
  // A numbered circle: zoom to just the drivers in it, so they come apart in one tap.
  const openGroup = useCallback((g: PinGroup) => {
    camera.current?.fitBounds(g.bounds, { padding: fitPad.current, duration: 500 });
  }, []);
  useEffect(() => {
    if (!mapReady || !params.driver) return;
    if (!drivers.some((d) => d.id === params.driver)) return;
    focusDriver(params.driver);
    router.setParams({ driver: undefined });
  }, [mapReady, params.driver, drivers, router, focusDriver]);

  // Opened from a vehicle's "Show on map": select it and follow it.
  useEffect(() => {
    if (!mapReady || !params.device) return;
    if (!devices.some((d) => d.deviceId === params.device)) return;
    focus(params.device);
    router.setParams({ device: undefined });
  }, [mapReady, params.device, devices, router, focus]);

  // Follow mode: keep the selected vehicle centred as new positions arrive.
  const chosenAt: [number, number] | null = mode === "drivers" ? (driver?.where ? [driver.where.longitude, driver.where.latitude] : null) : selectedAt;
  const lng = chosenAt?.[0];
  const lat = chosenAt?.[1];
  useEffect(() => {
    if (following && lng !== undefined && lat !== undefined) camera.current?.easeTo({ center: [lng, lat], duration: 1000, padding: focusPad() });
  }, [following, lng, lat, focusPad]);

  const onVehiclesPress = useCallback(async (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
    const tap = readTap(event.nativeEvent.features);
    if (tap.kind !== "none") vehicleTapAt.current = Date.now();
    if (tap.kind === "vehicle") {
      haptic.tap();
      const again = selectedNow.current === tap.deviceId;
      setSelectedId(tap.deviceId);
      setFollowing(false);
      // Bring the vehicle to the middle at area level; a second tap goes down to its road.
      const at = positionOf(devicesNow.current.find((d) => d.deviceId === tap.deviceId));
      if (at) camera.current?.flyTo({ center: at, zoom: focusZoom(zoomNow.current, again), duration: 700, padding: focusPad() });
    } else if (tap.kind === "cluster") {
      // Zoom in just far enough for the group to split.
      const zoom = await source.current?.getClusterExpansionZoom(tap.clusterId).catch(() => null);
      camera.current?.easeTo({ center: tap.at, zoom: (zoom ?? 12) + 0.5, duration: 500 });
    }
  }, [focusPad]);

  function toggleFollow() {
    if (!chosenAt) return;
    haptic.press();
    if (!following) camera.current?.flyTo({ center: chosenAt, zoom: FOLLOW_ZOOM, duration: 700, padding: focusPad() });
    setFollowing(!following);
  }
  const call = (phone: string | null | undefined) => {
    if (phone) void Linking.openURL(`tel:${phone}`);
  };

  function openInMaps() {
    if (!selected || !selectedAt) return;
    const at = `${selectedAt[1]},${selectedAt[0]}`;
    const label = encodeURIComponent(displayName(selected));
    const url = Platform.OS === "ios" ? `http://maps.apple.com/?ll=${at}&q=${label}` : `geo:${at}?q=${at}(${label})`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${at}`));
  }

  const labelColor = dark ? "#ffffff" : "#0f172a";
  const labelHalo = dark ? "#0b1220" : "#ffffff";
  const selectedState = selected ? fleetState(selected) : null;
  const loc = selected?.location;
  const headline = selected ? sheetHeadline(selected, now) : { title: "", detail: "" };
  const still = useStillSince(selected?.deviceId ?? null, selectedState);
  const bubble = !selected
    ? null
    : selectedState === "moving"
      ? `${units.fmtSpeed(loc?.speedKph ?? null)}${headline.title.startsWith("Driving ") ? ` · ${headline.title.replace("Driving ", "")}` : ""}`
      : still
        ? `Here for ${durationText((now - still.since) / 60000)}${still.whole ? "+" : ""}`
        : null;
  // One address lookup: for the chosen vehicle, or the chosen driver.
  const address = useAddress(mode === "drivers" ? driver?.where?.latitude : selected?.location?.latitude, mode === "drivers" ? driver?.where?.longitude : selected?.location?.longitude, mode === "drivers" ? driverSt?.key === "driving" : selectedState === "moving");
  // After the address: "Updated just now", "Here since 7:42 AM", "Seen 6 h ago".
  const silentNow = selectedState === "offline" || selectedState === "parked" || selectedState === "never_seen";
  const placeLine = !selected || !selectedState ? "" : updatedLine(selectedState, timeAgo(silentNow ? selected.lastSeenAt : (selected.location?.recordedAt ?? selected.lastSeenAt), now), still ? `${fmt.time(still.since)} ${fmt.abbr(still.since)}` : null);
  const silent =
    selected && (selectedState === "offline" || selectedState === "parked" || selectedState === "never_seen")
      ? {
          title: selected.lastSeenAt ? `Not reporting for ${durationText((now - Date.parse(selected.lastSeenAt)) / 60000)}` : "No report yet",
          note: selectedState === "parked" ? "Unhooked trailer: reports on its own battery" : "Usually no power or no mobile signal"
        }
      : null;
  // Low by default so the map stays big (owner, 3 Dec). With a vehicle chosen the low stop is the
  // card's own measured height, so the action row is never cut off; drag up for the facts.
  const panel = mode === "vehicles" ? !!(selected && selectedState) : !!(driver && driverSt);
  const sheetHeights = useMemo(
    () =>
      panel
        ? panelStops({ areaHeight, insetTop: insets.top, hidden: SHEET_HIDDEN, headHeight: peekFit, peekLine: PEEK_LINE_H, bodyHeight: bodyFit, bodyFallback: 330 })
        : sheetStops({ areaHeight, insetTop: insets.top, selected: false, silent: false, measuredPeek: null, hidden: SHEET_HIDDEN }),
    [areaHeight, insets.top, panel, peekFit, bodyFit]
  );
  const todayKm = useTodayDistance(selected?.deviceId ?? null, timeZone);
  const open = snap !== "peek" && snap !== "hidden";
  // The vehicle's driver (for Call and the load) and the driver's vehicle (for "On map").
  const vehicleDriver = driverOfDevice(drivers, selected?.deviceId);
  const driverDevice = driver?.vehicle?.deviceId ? devices.find((d) => d.deviceId === driver.vehicle!.deviceId) : undefined;
  const topEdge = insets.top + space.sm + size.control;
  const showButtons = buttonsFit({ areaHeight, sheetHeight: cardHeight, topEdge });
  const railRoom = areaHeight - cardHeight - space.md - (topEdge + space.sm) >= 120;
  const where = address?.label ?? address?.line1 ?? null;
  // The card was slid open or shut over the chosen vehicle or driver: once it has settled, slide
  // the map so they stay in the part of the map that is still showing.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (!chosen || lng === undefined || lat === undefined) return;
    const t = setTimeout(() => camera.current?.easeTo({ center: [lng, lat], duration: 350, padding: focusPad() }), 320);
    return () => clearTimeout(t);
    // Runs when the card moves; `chosen`, `lng` and `lat` are read as they are at that moment.
  }, [open, chosen, lng, lat, focusPad]);

  return (
    <View style={styles.wrap} onLayout={(e) => {
        setAreaWidth(e.nativeEvent.layout.width);
        setAreaHeight(e.nativeEvent.layout.height);
      }}>
      {engine === "native" ? (
        <NativeLiveMap
          ref={camera as unknown as React.Ref<CameraLike>}
          vehicles={vehicles}
          trails={trails}
          selectedId={selectedId}
          prefs={prefs}
          topInset={insets.top + 70}
          bottomInset={cardHeight}
          initial={{ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM }}
          globe={appleGlobe && intro}
          mapType={mapType}
          bubble={bubble}
          onBounds={setBounds}
          onReady={() => setMapReady(true)}
          onZoom={noteZoom}
          onUserMove={() => setFollowing(false)}
          onMapPress={() => {
            setStyleMenu(false);
            if (Date.now() - vehicleTapAt.current > 400) {
              setSelectedId(null);
              setDriverId(null);
            }
          }}
          onSelect={(id) => {
            vehicleTapAt.current = Date.now();
            haptic.tap();
            const again = selectedNow.current === id;
            setSelectedId(id);
            setFollowing(false);
            const at = positionOf(devicesNow.current.find((d) => d.deviceId === id));
            if (at) camera.current?.flyTo({ center: at, zoom: focusZoom(zoomNow.current, again), duration: 700, padding: focusPad() });
          }}
        >
          {mode === "drivers" ? (
            <NativeDriverPins
              singles={placedPins.singles}
              groups={placedPins.groups}
              selectedId={driverId}
              onSelect={(id) => {
                vehicleTapAt.current = Date.now();
                haptic.tap();
                focusDriver(id);
              }}
              onGroup={(g) => {
                vehicleTapAt.current = Date.now();
                openGroup(g);
              }}
            />
          ) : null}
        </NativeLiveMap>
      ) : (
      <Map
        style={styles.map}
        mapStyle={styleUrl(style)}
        logo={false}
        compass
        // Right side: the vehicle rail fills the left edge.
        compassPosition={{ top: insets.top + 72, right: 12 }}
        touchPitch={false}
        onDidFinishLoadingMap={() => setMapReady(true)}
        onDidFailLoadingMap={() => setMapFailed(true)}
        // Dragging the map by hand ends follow mode, as on the website.
        onRegionIsChanging={e => setCameraBearing(Math.round(e.nativeEvent.bearing))}
        onRegionDidChange={(e) => {
          setCameraBearing(e.nativeEvent.bearing);
          noteZoom(e.nativeEvent.zoom);
          const b = e.nativeEvent.bounds;
          if (Array.isArray(b) && b.length === 4) setBounds([b[0], b[1], b[2], b[3]]);
        }}
        onRegionWillChange={(e) => {
          if (e.nativeEvent.userInteraction) setFollowing(false);
        }}
        onPress={() => {
          setStyleMenu(false);
          if (Date.now() - vehicleTapAt.current > 400) {
            setSelectedId(null);
            setDriverId(null);
          }
        }}
      >
        <Camera ref={camera} initialViewState={introPlayed || params.device ? { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM } : WORLD_VIEW} maxZoom={18} />
        <Images images={images} />

        <GeoJSONSource id="zones" data={zoneData}>
          <Layer id="zone-fill" type="fill" paint={{ "fill-color": ["get", "color"], "fill-opacity": 0.12 }} />
          <Layer id="zone-edge" type="line" paint={{ "line-color": ["get", "color"], "line-width": 1.5, "line-opacity": 0.8 }} />
          <Layer
            id="zone-names"
            type="symbol"
            minzoom={10}
            layout={{ "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-optional": true }}
            paint={{ "text-color": ["get", "color"], "text-halo-color": labelHalo, "text-halo-width": 1.5 }}
          />
        </GeoJSONSource>

        <GeoJSONSource id="trails" data={trails}>
          <Layer id="trail-lines" type="line" minzoom={TRAIL_ZOOM} layout={{ "line-cap": "round", "line-join": "round" }} paint={{ "line-color": STATE_META.moving.color, "line-width": 3, "line-opacity": 0.35 }} />
        </GeoJSONSource>

        <GeoJSONSource id="vehicles" ref={source} data={drawnVehicles} cluster clusterRadius={42} clusterMaxZoom={9} onPress={onVehiclesPress} hitbox={{ top: 22, right: 22, bottom: 22, left: 22 }}>
          <Layer id="clusters" type="circle" filter={["has", "point_count"]} paint={{ "circle-color": colors.primary, "circle-radius": ["step", ["get", "point_count"], 16, 10, 20, 50, 25, 200, 30], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 }} />
          <Layer
            id="cluster-count"
            type="symbol"
            filter={["has", "point_count"]}
            layout={{ "text-field": ["to-string", ["get", "point_count"]], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-allow-overlap": true }}
            paint={{ "text-color": "#ffffff" }}
          />
          <Layer
            id="vehicle-selected"
            type="circle"
            filter={["all", NOT_CLUSTER, ["==", ["get", "deviceId"], selectedId ?? ""]]}
            // A soft blue glow behind the pin's head (the pin stands on the point, so its head is ~28 px up).
            paint={{ "circle-radius": ["step", ["zoom"], 14, DOT_ZOOM, 30], "circle-color": colors.primary, "circle-opacity": 0.24, "circle-blur": 0.35, "circle-translate": isPin ? ["step", ["zoom"], ["literal", [0, 0]], DOT_ZOOM, ["literal", [0, -32]]] : [0, 0] }}
          />
          {/* Zoomed out: a status dot per vehicle, so the map stays readable. */}
          <Layer
            id="vehicle-dots"
            type="circle"
            maxzoom={DOT_ZOOM}
            filter={NOT_CLUSTER}
            paint={{ "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 5, DOT_ZOOM, 7], "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 }}
          />
          <Layer {...vehicleGlow(prefs.style)} minzoom={DOT_ZOOM} filter={NOT_CLUSTER} paint={{ "circle-radius": ["interpolate", ["linear"], ["zoom"], DOT_ZOOM, 14, 12, 22, 16, 28], "circle-color": ["get", "color"], "circle-opacity": 0.16, "circle-blur": 0.5 }} />
          <Layer
            id="vehicle-pictures"
            type="symbol"
            minzoom={DOT_ZOOM}
            filter={NOT_CLUSTER}
            layout={{
              "icon-image": ["get", "pin"],
              "icon-size": prefs.style === "top" ? ["interpolate", ["linear"], ["zoom"], DOT_ZOOM, 0.23, 8, 0.29, 12, 0.34, 16, 0.39] : ["interpolate", ["linear"], ["zoom"], DOT_ZOOM, 0.22, 8, 0.27, 12, 0.32, 16, 0.36],
              "icon-anchor": isPin ? "bottom" : "center",
              "icon-rotate": prefs.style === "top" ? ["get", "rot"] : 0,
              "icon-rotation-alignment": prefs.style === "top" ? "map" : "viewport",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "symbol-sort-key": ["case", ["==", ["get", "deviceId"], selectedId ?? ""], 10, ["==", ["get", "state"], "moving"], 3, 1]
            }}
          />
          <Layer
            id="vehicle-names"
            type="symbol"
            minzoom={12}
            filter={NOT_CLUSTER}
            layout={{
              "text-field": ["format", ["get", "name"], { "font-scale": 1 }, "\n", {}, ["get", "sub"], { "font-scale": 0.85 }],
              "text-font": ["Noto Sans Regular"],
              "text-size": 11,
              "text-line-height": 1.2,
              "text-offset": isPin ? [0, 0.6] : [0, 2],
              "text-anchor": "top",
              "text-optional": true
            }}
            paint={{ "text-color": labelColor, "text-halo-color": labelHalo, "text-halo-width": 1.6 }}
          />
        </GeoJSONSource>
        {/* The bubble over the chosen vehicle: how long it has stood there, or how fast it goes. */}
        {mode === "drivers" ? (
          <OsmDriverPins
            singles={placedPins.singles}
            groups={placedPins.groups}
            selectedId={driverId}
            onSelect={(id) => {
              vehicleTapAt.current = Date.now();
              haptic.tap();
              focusDriver(id);
            }}
            onGroup={(g) => {
              vehicleTapAt.current = Date.now();
              openGroup(g);
            }}
          />
        ) : null}
        {mode === "vehicles" && selected && selectedAt && bubble ? (
          <ViewAnnotation id="selected-bubble" lngLat={selectedAt} anchor="bottom" offset={[0, isPin ? -64 : -34]}>
            <View style={styles.bubble}>
              <Ionicons name={selectedState === "moving" ? "speedometer-outline" : "location"} size={13} color={colors.primary} />
              <Text style={styles.bubbleText}>{bubble}</Text>
            </View>
          </ViewAnnotation>
        ) : null}
      </Map>
      )}

      {/* Top: search (opens the fleet list) and the status chips. */}
      <View style={[styles.top, { top: insets.top + space.sm }]} pointerEvents="box-none">
        <PressableScale onPress={() => (mode === "drivers" ? setDriverListOpen(true) : setListOpen(true))} outerStyle={styles.flex} style={styles.search} scaleTo={0.985} accessibilityRole="button" accessibilityLabel={mode === "drivers" ? "Find a driver" : "Find a vehicle"}>
          <Ionicons name="search" size={size.icon} color={colors.mutedForeground} />
          <Text style={styles.searchText} numberOfLines={1}>{mode === "drivers" ? "Find a driver" : "Find a vehicle"}</Text>
          <View style={styles.live}>
            <PulseDot size={7} color={connection === "live" ? colors.success : colors.warning} live={connection === "live"} />
            <Text style={[styles.liveText, { color: connection === "live" ? colors.success : colors.warning }]}>{connection === "live" ? "Live" : error ? "Offline" : "Updating"}</Text>
          </View>
        </PressableScale>
        <ModeSwitch value={mode} onChange={switchMode} />
      </View>

      {loading || !mapReady ? (
        <View style={[styles.notice, { top: insets.top + 116 }]} pointerEvents="none">
          {mapFailed ? <Text style={styles.noticeText}>The map could not load. Check your connection.</Text> : <Dots size={6} />}
        </View>
      ) : error ? (
        <View style={[styles.notice, { top: insets.top + 116 }]} pointerEvents="none">
          <Text style={styles.noticeText}>Showing the last update. {error}</Text>
        </View>
      ) : mode === "drivers" ? (
        pins.length === 0 && !driversData.loading ? (
          <View style={[styles.notice, { top: insets.top + 116 }]} pointerEvents="none">
            <Text style={styles.noticeText}>{driversData.error ? driversData.error : drivers.length === 0 ? "No drivers yet. Add them on the website: Drivers & loads." : driverFilter !== "all" ? "No driver has this status right now." : "No driver has shared a position yet."}</Text>
          </View>
        ) : null
      ) : vehicles.features.length === 0 ? (
        <View style={[styles.notice, { top: insets.top + 116 }]} pointerEvents="none">
          <Text style={styles.noticeText}>{devices.length > 0 && filter !== "all" ? "No vehicle has this status right now." : "No vehicle has reported a position yet."}</Text>
        </View>
      ) : null}

      {mapReady && !intro && !styleMenu && !open && mode === "vehicles" && areaWidth >= 340 ? (
        <EdgeChips devices={visible} bounds={bounds} area={{ top: topEdge + 16, bottom: areaHeight - cardHeight - 122, width: areaWidth }} skipId={selectedId} onPick={focus} />
      ) : null}
      {mapReady && !intro && areaHeight > 0 && railRoom ? (
        mode === "drivers" ? (
          <DriverRail drivers={drivers} selectedId={driverId} onPick={focusDriver} now={now} top={topEdge + space.sm} bottom={cardHeight + space.md} />
        ) : (
          <VehicleRail devices={visible} selectedId={selectedId} onPick={focus} now={now} top={topEdge + space.sm} bottom={cardHeight + space.md} />
        )
      ) : null}

      {/* Round buttons on the right, just above the card (or the bottom edge when no vehicle is picked). */}
      {showButtons ? (
      <View style={[styles.fabs, { bottom: cardHeight + space.md }]} pointerEvents="box-none">
        {styleMenu ? (
          <SlideUp style={styles.styleMenu}>
            {engine === "native"
              ? MAP_TYPES.map((m) => (
                  <Pressable key={m.id} onPress={() => pickMapType(m.id)} style={styles.styleItem} accessibilityRole="button" accessibilityState={{ selected: m.id === mapType }}>
                    <Text style={[styles.styleText, m.id === mapType && styles.styleTextOn]}>{m.label}</Text>
                    {m.id === mapType ? <Ionicons name="checkmark" size={16} color={colors.primary} /> : null}
                  </Pressable>
                ))
              : MAP_STYLES.map((m) => (
                  <Pressable key={m.id} onPress={() => pickStyle(m.id)} style={styles.styleItem} accessibilityRole="button" accessibilityState={{ selected: m.id === style }}>
                    <Text style={[styles.styleText, m.id === style && styles.styleTextOn]}>{m.label}</Text>
                    {m.id === style ? <Ionicons name="checkmark" size={16} color={colors.primary} /> : null}
                  </Pressable>
                ))}
          </SlideUp>
        ) : null}
        <PressableScale onPress={fitAll} scaleTo={0.9} style={styles.fab} accessibilityRole="button" accessibilityLabel={mode === "drivers" ? "Show all drivers" : "Show all vehicles"}>
          <Ionicons name="scan-outline" size={size.icon} color={colors.foreground} />
        </PressableScale>
        <PressableScale onPress={() => setStyleMenu((open) => !open)} scaleTo={0.9} style={styles.fab} accessibilityRole="button" accessibilityLabel="Change the map type">
          <Ionicons name="layers-outline" size={size.icon} color={colors.foreground} />
        </PressableScale>
      </View>
      ) : null}


      {/* Life360-style sheet: the fleet when nothing is chosen, the vehicle when one is.
          It rests low so the map stays big; drag the handle up for more. */}
      {areaHeight > 0 ? (
        <MapSheet
          heights={sheetHeights}
          snap={snap}
          onSnap={onSnap}
          onHeight={setCardHeight}
          onHeaderHeight={(h) => {
            // The card's top (handle, hint, name) is the same low and open: it sets the low stop.
            if (panel) setPeekFit(h);
          }}
          header={
            mode === "vehicles" && selected && selectedState ? (
              <FadeIn key={selected.deviceId}>
                <SlideHint up={open} />
                <PanelHead
                  picture={
                    <View style={styles.headPicture}>
                      <VehiclePicture type={selected.vehicle?.type} state={selectedState} width={50} height={36} />
                    </View>
                  }
                  name={displayName(selected)}
                  pill={<StatusPill state={selectedState} detail={pillDetail(selectedState, loc?.speedKph != null ? units.fmtSpeed(loc.speedKph) : null)} />}
                  updated={placeLine}
                  tint={softTint(STATE_META[selectedState].color, STATE_META[selectedState].soft)}
                  edge={`${STATE_META[selectedState].color}55`}
                  onClose={() => setSelectedId(null)}
                  closeLabel="Close, back to all vehicles"
                />
              </FadeIn>
            ) : mode === "drivers" && driver && driverSt ? (
              <FadeIn key={driver.id}>
                <SlideHint up={open} />
                <PanelHead
                  picture={<Avatar name={driver.name} photo={photoOf(driver)} size={46} ring={TONES[driverSt.tone].color} />}
                  name={driver.name}
                  pill={<TonePill label={driverSt.label} tone={driverSt.tone} />}
                  updated={driver.where ? `Updated ${timeAgo(driver.where.at, now)}` : "No position yet"}
                  tint={toneColors(driverSt.tone).bg}
                  edge={`${TONES[driverSt.tone].color}55`}
                  onClose={() => setDriverId(null)}
                  closeLabel="Close, back to all drivers"
                />
              </FadeIn>
            ) : mode === "drivers" ? (
              <View style={styles.sheetHead}>
                <View style={styles.fleetHead}>
                  <Text style={styles.fleetTitle}>{driversData.data ? driversTitle(drivers.length) : "Drivers"}</Text>
                  {driversData.data ? <Text style={styles.fleetSub}>{dChips.find((c) => c.key === "driving")?.count ?? 0} driving</Text> : null}
                </View>
                <View style={styles.driverChipsWrap}>
                  <FilterChipRow label="Show drivers" options={dChips} value={driverFilter} onChange={setDriverFilter} style={styles.driverChips} />
                </View>
              </View>
            ) : (
              <View style={styles.sheetHead}>
                <View style={styles.fleetHead}>
                  <Text style={styles.fleetTitle}>{counts.all === 1 ? "1 vehicle" : `${counts.all} vehicles`}</Text>
                  <Text style={styles.fleetSub}>{counts.moving} moving</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                  {FILTERS.map((f) => (
                    <Chip key={f.key} label={f.label} count={loading && devices.length === 0 ? undefined : counts[f.key]} selected={f.key === filter} dot={f.key === "all" ? undefined : STATE_META[f.key].color} glyph={f.key} onPress={() => setFilter(f.key)} />
                  ))}
                </ScrollView>
              </View>
            )
          }
        >
          {mode === "vehicles" && selected && selectedState ? (
            !open ? (
              <PeekLine
                left={selected.vehicle?.type === "trailer" ? <Ionicons name="location-outline" size={18} color={colors.mutedForeground} /> : <Avatar name={selected.vehicle?.driverName ?? "?"} photo={vehicleDriver ? photoOf(vehicleDriver) : null} size={24} />}
                strong={selected.vehicle?.type === "trailer" ? (where ?? "No position yet") : (selected.vehicle?.driverName ?? "No driver")}
                rest={selected.vehicle?.type === "trailer" ? null : where}
              />
            ) : (
              <ScrollView contentContainerStyle={styles.panelBody} onContentSizeChange={(_, h) => setBodyFit(h)} showsVerticalScrollIndicator={false} bounces={false}>
                {silent ? <PanelNote icon="cloud-offline-outline" title={silent.title} note={silent.note} bg={softTint(STATE_META.idle.color, STATE_META.idle.soft)} fg={colors.warning} /> : null}
                {selected.vehicle?.type !== "trailer" ? (
                  <PanelRow
                    left={<Avatar name={selected.vehicle?.driverName ?? "?"} photo={vehicleDriver ? photoOf(vehicleDriver) : null} size={34} />}
                    label="Driver"
                    value={selected.vehicle?.driverName ?? "No driver"}
                    warn={!selected.vehicle?.driverName}
                    action={vehicleDriver?.phone ? { icon: "call-outline", label: "Call", a11y: `Call ${vehicleDriver.name}`, onPress: () => call(vehicleDriver.phone) } : null}
                  />
                ) : null}
                {vehicleDriver?.load ? (
                  <PanelRow
                    icon="document-text-outline"
                    label="Load"
                    value={loadRowText(vehicleDriver.load.reference, routeText(vehicleDriver.load))}
                    action={{ icon: "chevron-forward", label: "Open", a11y: `Open load ${vehicleDriver.load.reference}`, onPress: () => router.push({ pathname: "/load/[id]", params: { id: vehicleDriver.load!.id } }) }}
                  />
                ) : null}
                {todayKm != null && Number.isFinite(todayKm) && todayKm >= 0 ? <PanelRow icon="time-outline" label="Today" value={`${units.fmtDist(todayKm)} driven`} /> : null}
                <PanelRow icon="location-outline" label={silent ? "Last known location" : "Location"} value={where ?? coordsText(selected) ?? "No position yet"} valueLines={2} last />
                <PanelActions
                  main={{ icon: following ? "navigate" : "navigate-outline", label: following ? "Following" : "Follow", onPress: toggleFollow, disabled: !!silent || !selectedAt, selected: following }}
                  items={[
                    { icon: "time-outline", label: "Trips", onPress: () => router.push({ pathname: "/trips/[id]", params: { id: selected.deviceId } }) },
                    { icon: "compass-outline", label: "Navigate", onPress: openInMaps, disabled: !selectedAt },
                    { icon: "information-circle-outline", label: "Details", onPress: () => router.push({ pathname: "/vehicle/[id]", params: { id: selected.deviceId } }) }
                  ]}
                />
              </ScrollView>
            )
          ) : mode === "drivers" && driver && driverSt ? (
            !open ? (
              <PeekLine
                left={driverDevice ? <VehiclePicture type={driverDevice.vehicle?.type} state={fleetState(driverDevice, now)} width={30} height={22} /> : <Ionicons name={driver.where?.source === "phone" ? "phone-portrait-outline" : "location-outline"} size={18} color={colors.mutedForeground} />}
                strong={driver.vehicle?.name ?? "No truck"}
                rest={where}
              />
            ) : (
              <ScrollView contentContainerStyle={styles.panelBody} onContentSizeChange={(_, h) => setBodyFit(h)} showsVerticalScrollIndicator={false} bounces={false}>
                <PanelRow
                  left={driverDevice ? <VehiclePicture type={driverDevice.vehicle?.type} state={fleetState(driverDevice, now)} width={36} height={26} /> : undefined}
                  icon="bus-outline"
                  label="Vehicle"
                  value={driver.vehicle?.name ?? "No truck"}
                  warn={!driver.vehicle}
                  action={driverDevice ? { icon: "location-outline", label: "On map", a11y: `Show ${driver.vehicle!.name} on the map`, onPress: () => focus(driverDevice.deviceId) } : null}
                />
                {driver.load ? (
                  <PanelRow
                    icon="document-text-outline"
                    label="Load"
                    value={loadRowText(driver.load.reference, routeText(driver.load))}
                    action={{ icon: "chevron-forward", label: "Open", a11y: `Open load ${driver.load.reference}`, onPress: () => router.push({ pathname: "/load/[id]", params: { id: driver.load!.id } }) }}
                  />
                ) : null}
                {driver.phone ? <PanelRow icon="phone-portrait-outline" label="Phone" value={displayPhone(driver.phone)} action={{ icon: "call-outline", label: "Call", a11y: `Call ${driver.name}`, onPress: () => call(driver.phone) }} /> : null}
                <PanelRow
                  icon="location-outline"
                  label={driver.where ? (driver.where.source === "tracker" ? "Location · from the truck tracker" : "Location · from the driver's phone") : "Location"}
                  value={driver.where ? (where ?? `${driver.where.latitude.toFixed(4)}, ${driver.where.longitude.toFixed(4)}`) : "No position yet"}
                  valueLines={2}
                  last
                />
                <PanelActions
                  main={{ icon: following ? "navigate" : "navigate-outline", label: following ? "Following" : "Follow", onPress: toggleFollow, disabled: !driver.where, selected: following }}
                  items={[
                    { icon: "call-outline", label: "Call", onPress: () => call(driver.phone), disabled: !driver.phone },
                    { icon: "person-outline", label: "Details", onPress: () => router.push({ pathname: "/driver-detail/[id]", params: { id: driver.id } }) }
                  ]}
                />
              </ScrollView>
            )
          ) : mode === "drivers" ? (
            <FlatList
              data={shownDrivers}
              keyExtractor={(d) => d.id}
              renderItem={({ item }) => <DriverRow d={item} now={now} fmtSpeed={fmtDriverSpeed} onPress={focusDriver} />}
              getItemLayout={(_, index) => ({ length: DRIVER_ROW_H, offset: DRIVER_ROW_H * index, index })}
              scrollEnabled={snap !== "peek"}
              contentContainerStyle={styles.fleetList}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={<Text style={styles.fleetEmpty}>{driversData.loading ? "Loading your drivers…" : (driversData.error ?? "No driver matches this filter.")}</Text>}
            />
          ) : (
            <FlatList
              data={visible}
              keyExtractor={(d) => d.deviceId}
              renderItem={({ item }) => <VehicleRow device={item} fmtSpeed={units.fmtSpeed} now={now} onPress={focus} />}
              scrollEnabled={snap !== "peek"}
              contentContainerStyle={styles.fleetList}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={<Text style={styles.fleetEmpty}>{loading ? "Loading your fleet…" : "No vehicle matches this filter."}</Text>}
            />
          )}
        </MapSheet>
      ) : null}


      {intro && !appleGlobe ? <GlobeIntro ready={diveReady} count={devices.length} onDive={dive} onDone={endIntro} /> : null}

      <DriverListSheet
        visible={driverListOpen}
        drivers={drivers}
        filter={driverFilter}
        onFilter={setDriverFilter}
        now={now}
        fmtSpeed={fmtDriverSpeed}
        onClose={() => setDriverListOpen(false)}
        onPick={(id) => {
          setDriverListOpen(false);
          focusDriver(id);
        }}
      />
      <FleetSheet
        visible={listOpen}
        devices={devices}
        filter={filter}
        onFilter={setFilter}
        fmtSpeed={units.fmtSpeed}
        now={now}
        onClose={() => setListOpen(false)}
        onPick={(id) => {
          setListOpen(false);
          focus(id);
        }}
      />
    </View>
  );
}

const styles = themed(() => ({
  flexFill: { flex: 1, minWidth: 0 },
  wrap: { flex: 1, backgroundColor: colors.canvas },
  map: { flex: 1 },
  flex: { flex: 1 },
  dim: { opacity: 0.35 },
  top: { position: "absolute", left: space.md, right: space.md, flexDirection: "row", alignItems: "center", gap: space.sm },
  search: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, height: size.control, borderRadius: radius.xl, backgroundColor: colors.background, ...elevation.md },
  searchText: { flex: 1, fontSize: font.body, lineHeight: 20, color: colors.mutedForeground },
  live: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: space.md, borderLeftWidth: 1, borderLeftColor: colors.border },
  liveText: { fontSize: font.caption, lineHeight: 16, fontWeight: "600" },
  chips: { paddingHorizontal: space.md, gap: 6, paddingBottom: 6 },
  fabs: { position: "absolute", right: space.md, gap: space.sm, alignItems: "flex-end" },
  fab: { width: size.controlSm, height: size.controlSm, borderRadius: size.controlSm / 2, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", ...elevation.md },
  styleMenu: { minWidth: 150, backgroundColor: colors.background, borderRadius: radius.lg, paddingVertical: 4, ...elevation.lg },
  styleItem: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingHorizontal: space.md, minHeight: size.controlSm },
  styleText: { fontSize: font.body, color: colors.foreground },
  styleTextOn: { color: colors.primary, fontWeight: "600" },
  notice: { position: "absolute", alignSelf: "center", maxWidth: "72%", backgroundColor: colors.background, borderRadius: radius.lg, paddingHorizontal: space.md, paddingVertical: space.sm, ...elevation.md },
  noticeText: { fontSize: font.small, lineHeight: 18, color: colors.foreground, textAlign: "center" },
  card: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, ...elevation.lg },
  cardBody: { paddingHorizontal: 14, paddingBottom: space.md, gap: space.sm },
  cardInner: { gap: space.sm },
  grabZone: { alignSelf: "stretch", alignItems: "center", paddingTop: space.sm, paddingBottom: 2 },
  grab: { width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  vehicleHead: { paddingBottom: space.sm, gap: space.sm },
  sheetHead: { paddingHorizontal: 14, paddingBottom: space.sm, gap: space.sm },
  panelBody: { paddingHorizontal: 14, paddingBottom: space.md },
  headPicture: { width: 62, height: 46, alignItems: "center", justifyContent: "center" },
  driverChipsWrap: { marginHorizontal: -14 },
  driverChips: { paddingHorizontal: 14, paddingBottom: 6 },
  fleetHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingHorizontal: 2 },
  fleetTitle: { fontSize: 20, lineHeight: 26, fontWeight: "700", color: colors.foreground },
  fleetSub: { ...type.small, color: colors.success, fontWeight: "600" },
  fleetList: { paddingTop: 2, paddingBottom: space.xl },
  fleetEmpty: { ...type.small, textAlign: "center", padding: space.xl },
  liveDot: { width: 9, height: 9, borderRadius: 5 },
  todayCard: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  todayIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  todayTitle: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  bubble: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: colors.background, ...elevation.md },
  bubbleText: { fontSize: 13, lineHeight: 17, fontWeight: "700", color: colors.foreground, fontVariant: ["tabular-nums"] },
  more: { width: size.controlSm, height: size.controlSm, alignItems: "center", justifyContent: "center" },
  tiles: { flexDirection: "row", gap: 6 },
  stepRow: { position: "absolute", left: space.lg, right: space.lg, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  stepPill: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: space.lg, borderRadius: 20, backgroundColor: colors.primary, ...elevation.md },
  stepText: { fontSize: 14, fontWeight: "700", color: colors.primaryForeground },
  stepCount: { height: 34, paddingHorizontal: space.md, borderRadius: 17, backgroundColor: colors.background, justifyContent: "center", ...elevation.md },
  stepCountText: { fontSize: 13, fontWeight: "700", color: colors.foreground, fontVariant: ["tabular-nums"] }
}));
