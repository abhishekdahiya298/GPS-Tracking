/**
 * Shared screen pieces, so every screen looks and moves the same way: screen header, status
 * pill, icon well, vehicle avatar, filter chip, segmented control, search box, card, grouped
 * rows, empty state, loading rows.
 */
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Image, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { STATE_META, type FleetState, type sheetFacts } from "../fleet/model";
import { haptic } from "../haptics";
import { colors, elevation, font, ink, isDark, radius, size, softTint, space, type, themed } from "../theme";
import { Dots, FadeInUp, PopIn, PressableScale, Skeleton } from "./motion";

export type IconName = keyof typeof Ionicons.glyphMap;

/**
 * The top of a tab: a large title, an optional count badge beside it, and one action on the
 * right. It leaves room for the phone's status bar itself.
 */
/* eslint-disable-next-line @typescript-eslint/no-require-imports -- React Native loads images with require() */
const LOGO = require("../../assets/logo.png") as number;

/** The brand line at the top of the main tabs: logo, a thin rule and the organisation's name. */
export function BrandRow({ org, right }: { org: string; right?: ReactNode }) {
  return (
    <View style={styles.brandRow}>
      <Image source={LOGO} style={styles.brandLogo} resizeMode="contain" accessibilityLabel="RIO GPS" />
      {org ? <View style={styles.brandRule} /> : null}
      <Text style={[styles.brandOrg, right ? styles.flex : null]} numberOfLines={1}>{org}</Text>
      {right}
    </View>
  );
}

export function ScreenHeader({ title, badge, badgeTone = "brand", right, org, brandRight, children }: { title: string; badge?: string; badgeTone?: "brand" | "danger"; right?: ReactNode; org?: string; brandRight?: ReactNode; children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const tint = badgeTone === "danger" ? colors.danger : colors.primary;
  const soft = badgeTone === "danger" ? colors.dangerSoft : colors.primarySoft;
  return (
    <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
      {org !== undefined ? <BrandRow org={org} right={brandRight} /> : null}
      <View style={styles.headerRow}>
        <Text style={type.largeTitle} accessibilityRole="header" numberOfLines={1}>{title}</Text>
        {badge ? (
          <PopIn key={badge} style={[styles.headerBadge, { backgroundColor: soft }]}>
            <Text style={[styles.headerBadgeText, { color: tint }]}>{badge}</Text>
          </PopIn>
        ) : null}
        <View style={styles.flex} />
        {right}
      </View>
      {children}
    </View>
  );
}

/** The small shape that says the state without colour: play, pause, square, no signal. */
const STATE_GLYPH: Record<FleetState, IconName> = { moving: "play", idle: "pause", stopped: "square", power_cut: "flash-off", parked: "unlink", offline: "cloud-offline", never_seen: "cloud-offline" };

/**
 * "Moving", "Idling" … in the status colour, with its shape. The shape pulses while the vehicle moves.
 * `detail` follows the status after a dot, as in MD01: "Moving · 74 km/h".
 */
export const StatusPill = memo(function StatusPill({ state, compact = false, detail }: { state: FleetState; compact?: boolean; detail?: string }) {
  const meta = STATE_META[state];
  const label = compact && state === "parked" ? "Parked" : meta.label;
  return (
    <View style={[styles.pill, { backgroundColor: softTint(meta.color, meta.soft) }]}>
      <Ionicons name={STATE_GLYPH[state]} size={state === "stopped" ? 8 : 10} color={ink(meta.color)} />
      <Text style={[styles.pillText, { color: ink(meta.color) }]} numberOfLines={1}>
        {detail ? `${label} · ${detail}` : label}
      </Text>
    </View>
  );
});

/** The tinted rounded square behind an icon. One size and shape everywhere. */
export function IconWell({ icon, color = colors.primary, soft = colors.primarySoft, box = size.well }: { icon: IconName; color?: string; soft?: string; box?: number }) {
  return (
    <View style={[styles.well, { width: box, height: box, backgroundColor: softTint(color, soft) }]}>
      <Ionicons name={icon} size={Math.round(box * 0.5)} color={ink(color)} />
    </View>
  );
}

const TYPE_ICON: Record<string, keyof typeof MaterialCommunityIcons.glyphMap> = { truck: "truck-outline", semi: "truck-outline", bus: "bus", equipment: "excavator", trailer: "truck-trailer", van: "van-utility", car: "car-outline", pickup: "car-pickup" };

/** The rounded square at the start of a vehicle row: an icon for the kind of vehicle, tinted by status. */
export const VehicleAvatar = memo(function VehicleAvatar({ type: kind, state, size: box = size.well }: { type: string | undefined; state: FleetState; size?: number }) {
  const meta = STATE_META[state];
  return (
    <View style={[styles.well, { width: box, height: box, borderRadius: box > 44 ? radius.xl : radius.lg, backgroundColor: softTint(meta.color, meta.soft) }]}>
      <MaterialCommunityIcons name={TYPE_ICON[kind ?? ""] ?? "car-outline"} size={Math.round(box * 0.55)} color={ink(meta.color)} />
    </View>
  );
});

/* eslint-disable @typescript-eslint/no-require-imports -- React Native loads images with require() */
const PICTURES = { truck: require("../../assets/vehicles/vehicle-truck.png") as number, trailer: require("../../assets/vehicles/vehicle-trailer.png") as number };
/* eslint-enable @typescript-eslint/no-require-imports */

/**
 * The vehicle picture on cards and sheets: one white tractor-trailer for every powered vehicle
 * and one trailer for trailers, on a soft blue tile. The same two pictures everywhere.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- React Native loads images with require() */
const PICTURES_3D: Record<string, number> = {
  "truck-moving": require("../../assets/vehicles/3d-truck-moving.png") as number,
  "truck-idle": require("../../assets/vehicles/3d-truck-idle.png") as number,
  "truck-stopped": require("../../assets/vehicles/3d-truck-stopped.png") as number,
  "truck-parked": require("../../assets/vehicles/3d-truck-parked.png") as number,
  "truck-offline": require("../../assets/vehicles/3d-truck-offline.png") as number,
  "trailer-moving": require("../../assets/vehicles/3d-trailer-moving.png") as number,
  "trailer-idle": require("../../assets/vehicles/3d-trailer-idle.png") as number,
  "trailer-stopped": require("../../assets/vehicles/3d-trailer-stopped.png") as number,
  "trailer-parked": require("../../assets/vehicles/3d-trailer-parked.png") as number,
  "trailer-offline": require("../../assets/vehicles/3d-trailer-offline.png") as number,
  "car-moving": require("../../assets/vehicles/3d-car-moving.png") as number,
  "car-idle": require("../../assets/vehicles/3d-car-idle.png") as number,
  "car-stopped": require("../../assets/vehicles/3d-car-stopped.png") as number,
  "car-parked": require("../../assets/vehicles/3d-car-parked.png") as number,
  "car-offline": require("../../assets/vehicles/3d-car-offline.png") as number,
  "semi-moving": require("../../assets/vehicles/3d-semi-moving.png") as number,
  "semi-idle": require("../../assets/vehicles/3d-semi-idle.png") as number,
  "semi-stopped": require("../../assets/vehicles/3d-semi-stopped.png") as number,
  "semi-parked": require("../../assets/vehicles/3d-semi-parked.png") as number,
  "semi-offline": require("../../assets/vehicles/3d-semi-offline.png") as number,
  "van-moving": require("../../assets/vehicles/3d-van-moving.png") as number,
  "van-idle": require("../../assets/vehicles/3d-van-idle.png") as number,
  "van-stopped": require("../../assets/vehicles/3d-van-stopped.png") as number,
  "van-parked": require("../../assets/vehicles/3d-van-parked.png") as number,
  "van-offline": require("../../assets/vehicles/3d-van-offline.png") as number,
  "pickup-moving": require("../../assets/vehicles/3d-pickup-moving.png") as number,
  "pickup-idle": require("../../assets/vehicles/3d-pickup-idle.png") as number,
  "pickup-stopped": require("../../assets/vehicles/3d-pickup-stopped.png") as number,
  "pickup-parked": require("../../assets/vehicles/3d-pickup-parked.png") as number,
  "pickup-offline": require("../../assets/vehicles/3d-pickup-offline.png") as number,
  "box_truck-moving": require("../../assets/vehicles/3d-box_truck-moving.png") as number,
  "box_truck-idle": require("../../assets/vehicles/3d-box_truck-idle.png") as number,
  "box_truck-stopped": require("../../assets/vehicles/3d-box_truck-stopped.png") as number,
  "box_truck-parked": require("../../assets/vehicles/3d-box_truck-parked.png") as number,
  "box_truck-offline": require("../../assets/vehicles/3d-box_truck-offline.png") as number,
  "tanker-moving": require("../../assets/vehicles/3d-tanker-moving.png") as number,
  "tanker-idle": require("../../assets/vehicles/3d-tanker-idle.png") as number,
  "tanker-stopped": require("../../assets/vehicles/3d-tanker-stopped.png") as number,
  "tanker-parked": require("../../assets/vehicles/3d-tanker-parked.png") as number,
  "tanker-offline": require("../../assets/vehicles/3d-tanker-offline.png") as number,
  "dump_truck-moving": require("../../assets/vehicles/3d-dump_truck-moving.png") as number,
  "dump_truck-idle": require("../../assets/vehicles/3d-dump_truck-idle.png") as number,
  "dump_truck-stopped": require("../../assets/vehicles/3d-dump_truck-stopped.png") as number,
  "dump_truck-parked": require("../../assets/vehicles/3d-dump_truck-parked.png") as number,
  "dump_truck-offline": require("../../assets/vehicles/3d-dump_truck-offline.png") as number,
  "mixer-moving": require("../../assets/vehicles/3d-mixer-moving.png") as number,
  "mixer-idle": require("../../assets/vehicles/3d-mixer-idle.png") as number,
  "mixer-stopped": require("../../assets/vehicles/3d-mixer-stopped.png") as number,
  "mixer-parked": require("../../assets/vehicles/3d-mixer-parked.png") as number,
  "mixer-offline": require("../../assets/vehicles/3d-mixer-offline.png") as number,
  "garbage_truck-moving": require("../../assets/vehicles/3d-garbage_truck-moving.png") as number,
  "garbage_truck-idle": require("../../assets/vehicles/3d-garbage_truck-idle.png") as number,
  "garbage_truck-stopped": require("../../assets/vehicles/3d-garbage_truck-stopped.png") as number,
  "garbage_truck-parked": require("../../assets/vehicles/3d-garbage_truck-parked.png") as number,
  "garbage_truck-offline": require("../../assets/vehicles/3d-garbage_truck-offline.png") as number,
  "bus-moving": require("../../assets/vehicles/3d-bus-moving.png") as number,
  "bus-idle": require("../../assets/vehicles/3d-bus-idle.png") as number,
  "bus-stopped": require("../../assets/vehicles/3d-bus-stopped.png") as number,
  "bus-parked": require("../../assets/vehicles/3d-bus-parked.png") as number,
  "bus-offline": require("../../assets/vehicles/3d-bus-offline.png") as number,
  "school_bus-moving": require("../../assets/vehicles/3d-school_bus-moving.png") as number,
  "school_bus-idle": require("../../assets/vehicles/3d-school_bus-idle.png") as number,
  "school_bus-stopped": require("../../assets/vehicles/3d-school_bus-stopped.png") as number,
  "school_bus-parked": require("../../assets/vehicles/3d-school_bus-parked.png") as number,
  "school_bus-offline": require("../../assets/vehicles/3d-school_bus-offline.png") as number
};
/* eslint-enable @typescript-eslint/no-require-imports */

/** Vehicle type → its 3D picture. Types without a picture yet show a clear symbol instead. */
const PICTURE_OF: Record<string, string> = {
  truck: "truck", semi: "semi", trailer: "trailer", car: "car", van: "van", pickup: "pickup", box_truck: "box_truck", tanker: "tanker",
  dump_truck: "dump_truck", mixer: "mixer", garbage_truck: "garbage_truck", bus: "bus", school_bus: "school_bus"
};
const SYMBOL_OF: Record<string, keyof typeof MaterialCommunityIcons.glyphMap> = { excavator: "excavator", tractor: "tractor", motorcycle: "motorbike", equipment: "tow-truck", other: "map-marker" };

/**
 * The vehicle's 3D picture by its type (truck with trailer, tractor only, trailer, box truck,
 * tanker, dump truck, mixer, garbage truck, van, pickup, car, bus, school bus), in its status
 * colour: green moving, orange idling, red stopped, purple parked, grey not reporting. The type
 * is set per vehicle on the website. Without a state it is the plain truck or trailer picture, unless showTypeArt is set.
 */
export const VehiclePicture = memo(function VehiclePicture({ type: kind, state, showTypeArt, width = 72, height = 56 }: { type: string | undefined; state?: FleetState; showTypeArt?: boolean; width?: number; height?: number }) {
  const st = state === "never_seen" ? "offline" : state;
  const artState = st ?? (showTypeArt ? "idle" : undefined);
  const symbol = artState && kind ? SYMBOL_OF[kind] : undefined;
  const source = artState && !symbol ? PICTURES_3D[`${PICTURE_OF[kind ?? "truck"] ?? "truck"}-${artState}`] : undefined;
  const tint = st ? { backgroundColor: softTint(STATE_META[st].color, STATE_META[st].soft), borderColor: colors.border } : null;
  return (
    <View style={[styles.picture, showTypeArt && !st && styles.unframedPicture, { width, height }, tint]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {symbol ? (
        <MaterialCommunityIcons name={symbol} size={Math.round(height * 0.62)} color={st ? STATE_META[st].color : colors.primary} />
      ) : (
        <Image source={source ?? (kind === "trailer" ? PICTURES.trailer : PICTURES.truck)} style={{ width: width - 6, height: height - 4 }} resizeMode="contain" />
      )}
    </View>
  );
});

/**
 * One live fact in a row of four, on its own soft colour: the icon, a small label and the value in
 * bold. `valueColor` lets the value say good/bad while the tile keeps its own colour.
 */
export function FactTile({ icon, label, value, color = colors.primary, soft = colors.primarySoft, valueColor }: { icon: IconName; label: string; value: string; color?: string; soft?: string; valueColor?: string }) {
  return (
    <View style={[styles.fact, { backgroundColor: softTint(color, soft), borderColor: isDark ? colors.border : `${color}3d` }]} accessible accessibilityLabel={`${label}: ${value}`}>
      <Ionicons name={icon} size={22} color={ink(color)} />
      <Text style={styles.factLabel} numberOfLines={1}>{label}</Text>
      <Text style={[styles.factValue, { color: ink(valueColor ?? color) }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{value}</Text>
    </View>
  );
}

/** A compact fact for a row of four: icon, a tiny label and the value, on its own soft colour. */
/** The four live facts in one row, coloured the same way on every screen: ignition, motion, GPS age, tracker. */
export function FactRow({ facts }: { facts: ReturnType<typeof sheetFacts> }) {
  const off = facts.ignition === "Off";
  return (
    <View style={styles.factRow}>
      <MiniFact icon="key-outline" label="Ignition" value={facts.ignition} color={off ? STATE_META.stopped.color : STATE_META.moving.color} soft={off ? STATE_META.stopped.soft : STATE_META.moving.soft} />
      <MiniFact icon="pulse-outline" label="Motion" value={facts.motion} color={colors.primary} soft={colors.primarySoft} />
      <MiniFact icon="locate-outline" label="GPS" value={facts.gps.value} color={facts.gps.fresh ? STATE_META.parked.color : STATE_META.idle.color} soft={facts.gps.fresh ? STATE_META.parked.soft : STATE_META.idle.soft} />
      <MiniFact icon="wifi-outline" label="Tracker" value={facts.tracker.value} color={facts.tracker.online ? STATE_META.moving.color : STATE_META.offline.color} soft={facts.tracker.online ? STATE_META.moving.soft : STATE_META.offline.soft} />
    </View>
  );
}

export function MiniFact({ icon, label, value, color = colors.primary, soft = colors.primarySoft }: { icon: IconName; label: string; value: string; color?: string; soft?: string }) {
  return (
    <View style={[styles.mini, { backgroundColor: softTint(color, soft), borderColor: isDark ? colors.border : `${color}3d` }]} accessible accessibilityLabel={`${label}: ${value}`}>
      <Ionicons name={icon} size={14} color={ink(color)} />
      <View style={styles.flex}>
        <Text style={styles.miniLabel} numberOfLines={1}>{label}</Text>
        <Text style={[styles.miniValue, { color: ink(color) }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{value}</Text>
      </View>
    </View>
  );
}

/** The speed band on a vehicle sheet: deep blue with white figures, speed on the left, what it is doing on the right. */
export function SpeedBar({ speed, unit, title, detail, headingDeg, state = "moving" }: { speed: string; unit: string; title: string; detail: string; headingDeg?: number | null; state?: FleetState }) {
  const meta = STATE_META[state];
  return (
    <View style={styles.speedRow}>
      <View style={styles.speedCard}>
        <View style={[styles.speedEdge, { backgroundColor: meta.color }]} />
        <IconWell icon="speedometer-outline" color={meta.color} soft={meta.soft} box={34} />
        <View style={styles.flex}>
          <Text style={styles.speedLabel}>Speed</Text>
          <Text style={styles.speedValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {speed}
            <Text style={styles.speedUnit}>{` ${unit}`}</Text>
          </Text>
        </View>
      </View>
      <View style={styles.speedCard}>
        <View style={[styles.speedEdge, { backgroundColor: colors.primary }]} />
        <View style={[styles.speedWell, { backgroundColor: softTint(colors.primary, colors.primarySoft) }]}>
          <Ionicons name="navigate-outline" size={19} color={ink(colors.primary)} style={{ transform: [{ rotate: `${(headingDeg ?? 45) - 45}deg` }] }} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.speedLabel} numberOfLines={1}>{detail}</Text>
          <Text style={styles.speedTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{title}</Text>
        </View>
      </View>
    </View>
  );
}

/**
 * The address block: a pin, the street on one line, the place and coordinates below, and a copy
 * button. When the address is not known yet it shows the coordinates only, never a guess.
 */
export function AddressCard({ title, line, coords, label, onCopy }: { title: string | null; line?: string | null; coords: string; label?: string; onCopy?: () => void }) {
  return (
    <View style={styles.address}>
      <Ionicons name="location" size={20} color={colors.primary} />
      <View style={styles.flex}>
        {label ? <Text style={type.caption}>{label}</Text> : null}
        <Text style={styles.addressTitle} numberOfLines={1}>{title ?? coords}</Text>
        {line ? <Text style={type.caption} numberOfLines={1}>{line}</Text> : null}
        {title ? <Text style={type.caption}>{coords}</Text> : null}
      </View>
      {onCopy ? (
        <PressableScale onPress={onCopy} hitSlop={8} style={styles.addressCopy} accessibilityRole="button" accessibilityLabel="Copy address">
          <Ionicons name="copy-outline" size={18} color={colors.primary} />
        </PressableScale>
      ) : null}
    </View>
  );
}

/** Shape for each filter chip: the same shapes as the status pills; "All" shows stacked layers. */
const FILTER_GLYPH: Record<string, IconName> = { all: "layers", moving: "play", idle: "pause", stopped: "square", offline: "cloud-offline" };

/** A filter chip: a small tinted tile with the status shape, the label and how many there are. */
export const Chip = memo(function Chip({ label, count, selected, dot, glyph, onPress }: { label: string; count?: number; selected: boolean; dot?: string; glyph?: string; onPress: () => void }) {
  const tint = dot ?? colors.primary;
  const icon = glyph ? FILTER_GLYPH[glyph] : undefined;
  // Status chips (U6) wear their status colour: a light wash and border, filled when chosen.
  const status = dot ? (selected ? { backgroundColor: ink(dot), borderColor: ink(dot) } : { backgroundColor: isDark ? colors.background : `${dot}1f`, borderColor: `${dot}66` }) : null;
  const fg = selected ? colors.primaryForeground : dot ? ink(dot) : colors.foreground;
  return (
    <PressableScale onPress={onPress} hitSlop={4} style={[styles.chip, selected && styles.chipOn, status]} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={count === undefined ? label : `${label}, ${count}`}>
      {icon ? (
        <View style={[styles.chipTile, { backgroundColor: selected ? "rgba(255,255,255,0.18)" : dot ? colors.background : softTint(tint, colors.primarySoft) }]}>
          <Ionicons name={icon} size={11} color={selected ? colors.primaryForeground : ink(tint)} />
        </View>
      ) : dot && !selected ? (
        <View style={[styles.chipDot, { backgroundColor: ink(dot) }]} />
      ) : null}
      <Text style={[styles.chipText, { color: fg, fontWeight: dot ? "800" : "600" }]}>{label}</Text>
      {count !== undefined ? (
        <View style={[styles.chipBubble, { backgroundColor: selected ? "rgba(255,255,255,0.22)" : colors.background }]}>
          <Text style={[styles.chipBubbleText, { color: fg }]}>{count}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
});

/**
 * A row of two to four choices where one is always picked. The white thumb slides to the
 * choice. Used for All / Unread, the look of the app, and playback speed.
 */
/** `disabled` greys out one choice (nothing to pick there); `fit` shrinks a long label a little instead of cutting it. */
export function Segmented<T extends string | number | boolean>({ options, value, onChange, label, fit = false }: { options: ReadonlyArray<{ value: T; label: string; icon?: IconName; disabled?: boolean }>; value: T; onChange: (value: T) => void; label: string; fit?: boolean }) {
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const slide = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    Animated.spring(slide, { toValue: index, useNativeDriver: true, speed: 22, bounciness: 5 }).start();
  }, [index, slide]);
  const thumb = width > 0 ? (width - 8) / options.length : 0;
  return (
    <View style={styles.segment} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {thumb > 0 ? <Animated.View pointerEvents="none" style={[styles.segmentThumb, { width: thumb, transform: [{ translateX: Animated.multiply(slide, thumb) }] }]} /> : null}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => {
              if (on || o.disabled) return;
              haptic.tap();
              onChange(o.value);
            }}
            disabled={o.disabled}
            style={[styles.segmentItem, o.disabled && { opacity: 0.45 }]}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: !!o.disabled }}
            accessibilityLabel={o.label}
          >
            {o.icon ? <Ionicons name={o.icon} size={16} color={on ? colors.primary : colors.mutedForeground} /> : null}
            <Text style={[styles.segmentText, on && styles.segmentTextOn]} numberOfLines={1} adjustsFontSizeToFit={fit} minimumFontScale={fit ? 0.8 : undefined}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A search field. `right` sits inside the box after a thin rule (B1: the This week / Today / All time picker). */
export function SearchBox({ value, onChangeText, placeholder, label, right }: { value: string; onChangeText: (text: string) => void; placeholder: string; label: string; right?: ReactNode }) {
  return (
    <View style={[styles.search, right ? styles.searchWithRight : null]}>
      <Ionicons name="search" size={size.icon} color={colors.mutedForeground} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.mutedForeground}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        accessibilityLabel={label}
        style={styles.searchInput}
      />
      {value ? (
        <Pressable onPress={() => onChangeText("")} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.offline} />
        </Pressable>
      ) : null}
      {right ? (
        <>
          <View style={styles.searchRule} />
          {right}
        </>
      ) : null}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

/** Small capitals above a group: "NOTIFICATIONS". */
export function SectionLabel({ text }: { text: string }) {
  return <Text style={styles.sectionLabel} accessibilityRole="header">{text}</Text>;
}

/**
 * The outline of one row in a long list drawn as a single rounded card. Each row carries its
 * own piece of the card's edge, so the list can still recycle rows as it scrolls.
 */
export function groupedRow(first: boolean, last: boolean): StyleProp<ViewStyle> {
  return [styles.grouped, first && styles.groupedFirst, last && styles.groupedLast];
}

/** The hairline between two rows, starting after the icon. */
export function RowLine({ inset = space.md + size.well + space.md }: { inset?: number }) {
  return (
    <View style={styles.rowLineWrap}>
      <View style={[styles.rowLine, { marginLeft: inset }]} />
    </View>
  );
}

/** Centred icon, title and one line of help, for "nothing here" and "could not load". */
export function EmptyState({ icon, title, note, tone = "neutral", children }: { icon: IconName; title: string; note?: string; tone?: "neutral" | "brand" | "danger"; children?: ReactNode }) {
  const tint = tone === "brand" ? colors.primary : tone === "danger" ? colors.danger : colors.offline;
  const soft = tone === "brand" ? colors.primarySoft : tone === "danger" ? colors.dangerSoft : colors.muted;
  return (
    <FadeInUp style={styles.empty}>
      <View style={[styles.emptyRing, { borderColor: soft }]}>
        <View style={[styles.emptyBadge, { backgroundColor: soft }]}>
          <Ionicons name={icon} size={32} color={tint} />
        </View>
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {note ? <Text style={styles.emptyNote}>{note}</Text> : null}
      {children ? <View style={styles.emptyAction}>{children}</View> : null}
    </FadeInUp>
  );
}

/** A calm "working" state for a whole area: moving dots and one line of what is happening. */
export function Loading({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <Dots />
      <Text style={styles.loadingText}>{text}</Text>
    </View>
  );
}

/** Placeholder rows shown while a list loads for the first time. They have the size of real rows. */
export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <View accessibilityLabel="Loading" accessibilityRole="progressbar" style={styles.skeletonList}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.skeletonCard}>
          <Skeleton width={76} height={60} round={radius.lg} />
          <View style={styles.skeletonText}>
            <Skeleton width={`${58 - (i % 3) * 8}%`} height={15} />
            <Skeleton width={`${72 - (i % 2) * 12}%`} height={11} />
            <Skeleton width={`${40 + (i % 2) * 10}%`} height={11} />
          </View>
          <Skeleton width={52} height={44} round={radius.lg} />
        </View>
      ))}
    </View>
  );
}

/** A thin warning strip under the header: "Showing the last update …". */
export function Banner({ text }: { text: string }) {
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <View style={styles.bannerIcon}>
        <Ionicons name="cloud-offline-outline" size={16} color={colors.warning} />
      </View>
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

const styles = themed(() => ({
  flex: { flex: 1 },
  header: { paddingHorizontal: space.lg, paddingBottom: space.sm, gap: space.md, backgroundColor: colors.canvas },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: size.controlSm },
  headerBadge: { paddingHorizontal: 9, paddingVertical: 2, borderRadius: 999 },
  headerBadgeText: { fontSize: font.small, lineHeight: 18, fontWeight: "600", fontVariant: ["tabular-nums"] },
  brandRow: { flexDirection: "row", alignItems: "center", gap: space.md, height: 40 },
  brandLogo: { width: 68, height: 34 },
  brandRule: { width: 1, height: 22, backgroundColor: colors.borderStrong },
  brandOrg: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.foreground },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, paddingLeft: 8, paddingRight: 9, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: font.caption, lineHeight: 16, fontWeight: "700" },
  unframedPicture: { borderWidth: 0, backgroundColor: "transparent" },
  picture: { borderRadius: radius.lg, borderWidth: 1, borderColor: isDark ? colors.border : "#c6d2e4", backgroundColor: isDark ? "#1c2636" : "#d6e0f1", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  fact: { flex: 1, minWidth: 0, alignItems: "center", gap: 2, paddingTop: 10, paddingBottom: 9, paddingHorizontal: 4, borderRadius: radius.xl, borderWidth: 1 },
  factValue: { fontSize: 15, lineHeight: 20, fontWeight: "800" },
  factLabel: { ...type.caption, color: colors.foreground, marginTop: 2 },
  mini: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 5, height: 40, paddingHorizontal: 6, borderRadius: radius.lg, borderWidth: 1 },
  miniLabel: { fontSize: 10, lineHeight: 12, color: colors.mutedForeground },
  miniValue: { fontSize: 12, lineHeight: 16, fontWeight: "800" },
  factRow: { flexDirection: "row", gap: 6 },
  speedRow: { flexDirection: "row", gap: space.sm },
  speedCard: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7, paddingHorizontal: 12, borderRadius: radius.lg + 2, backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: "hidden", ...elevation.sm },
  speedEdge: { position: "absolute", left: 0, top: 10, bottom: 10, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  speedWell: { width: 34, height: 34, borderRadius: radius.md + 1, alignItems: "center", justifyContent: "center" },
  speedLabel: { fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.mutedForeground },
  speedValue: { fontSize: 20, lineHeight: 24, fontWeight: "800", color: colors.foreground, fontVariant: ["tabular-nums"] },
  speedUnit: { fontSize: 13, fontWeight: "600", color: colors.mutedForeground },
  speedTitle: { fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  address: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingLeft: space.md, paddingRight: 6, borderRadius: radius.xl, backgroundColor: colors.primarySoft },
  addressTitle: { fontSize: 14, lineHeight: 20, fontWeight: "700", color: colors.foreground },
  addressCopy: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  well: { borderRadius: radius.lg, alignItems: "center", justifyContent: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 7, paddingLeft: 6, paddingRight: 11, height: 38, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, ...elevation.sm },
  chipOn: { backgroundColor: isDark ? colors.primary : "#0f1f4d", borderColor: isDark ? colors.primary : "#0f1f4d" },
  chipTile: { width: 22, height: 22, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  chipCount: { fontWeight: "600", opacity: 0.7 },
  chipBubble: { minWidth: 22, height: 20, paddingHorizontal: 6, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  chipBubbleText: { fontSize: 11.5, fontWeight: "800", fontVariant: ["tabular-nums"] },
  chipDot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { fontSize: font.small, lineHeight: 18, fontWeight: "600", color: colors.foreground, fontVariant: ["tabular-nums"] },
  chipTextOn: { color: colors.primaryForeground },
  segment: { flexDirection: "row", height: size.controlSm, padding: 4, borderRadius: radius.lg, backgroundColor: colors.muted },
  segmentThumb: { position: "absolute", left: 4, top: 4, bottom: 4, borderRadius: radius.md - 1, backgroundColor: colors.background, ...elevation.sm },
  segmentItem: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: space.xs },
  segmentText: { fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.mutedForeground, fontVariant: ["tabular-nums"] },
  segmentTextOn: { color: colors.foreground },
  search: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: 14, height: size.controlSm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  // 16px text: iOS zooms the screen on focus for anything smaller.
  searchWithRight: { paddingRight: 0, overflow: "hidden" },
  searchRule: { width: 1, height: 24, backgroundColor: colors.border },
  searchInput: { flex: 1, fontSize: 16, color: colors.foreground, paddingVertical: 0 },
  card: { backgroundColor: colors.background, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: space.lg },
  sectionLabel: { ...type.label, paddingHorizontal: space.xs, marginBottom: space.sm },
  grouped: { marginHorizontal: space.lg, backgroundColor: colors.background, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border, overflow: "hidden" },
  groupedFirst: { borderTopWidth: 1, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  groupedLast: { borderBottomWidth: 1, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  rowLineWrap: { marginHorizontal: space.lg, backgroundColor: colors.background, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border },
  rowLine: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl, gap: space.sm },
  emptyRing: { padding: 8, borderRadius: 48, borderWidth: 1, marginBottom: space.sm },
  emptyBadge: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...type.title, textAlign: "center" },
  emptyNote: { ...type.body, color: colors.mutedForeground, textAlign: "center" },
  emptyAction: { marginTop: space.md, alignSelf: "stretch" },
  loadingText: { ...type.small, marginTop: space.sm, textAlign: "center" },
  skeletonList: { gap: 10 },
  skeletonCard: { flexDirection: "row", alignItems: "center", gap: space.md, marginHorizontal: space.lg, padding: space.md, minHeight: 92, backgroundColor: colors.background, borderRadius: radius.xl + 2, borderWidth: 1, borderColor: colors.border },
  skeletonText: { flex: 1, gap: space.sm },
  banner: { flexDirection: "row", alignItems: "center", gap: space.sm, marginHorizontal: space.lg, marginBottom: space.sm, padding: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: isDark ? colors.border : "#f6d7ae", backgroundColor: colors.warningSoft },
  bannerIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: isDark ? colors.muted : "#fde4c4", alignItems: "center", justifyContent: "center" },
  bannerText: { flex: 1, color: colors.foreground, fontSize: font.small, lineHeight: 18, fontWeight: "600" }
}));
