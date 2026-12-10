import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { Animated, PanResponder, Pressable, View, type LayoutChangeEvent } from "react-native";
import { colors, elevation, themed } from "@/theme";

export type SheetSnap = "hidden" | "peek" | "half" | "full";
const ORDER: SheetSnap[] = ["hidden", "peek", "half", "full"];
/** Hidden: only the handle shows, so the map has the whole screen. */
export const SHEET_HIDDEN = 30;

/**
 * The sheet over the live map, like Life360's: it rests low (peek) so the map stays big, and is
 * dragged by its handle to half or nearly full height. Lifting it never hides the map entirely.
 * Dragged down from peek it hides to just its handle; a tap on the handle brings it back.
 * `heights` are the visible heights for each stop; `snap` and `onSnap` make it controlled.
 * `onHeaderHeight` reports the handle plus header height, so a stop can fit its content exactly.
 */
export function MapSheet({ heights, snap, onSnap, onHeight, onHeaderHeight, header, children }: { heights: Record<SheetSnap, number>; snap: SheetSnap; onSnap: (s: SheetSnap) => void; onHeight?: (h: number) => void; onHeaderHeight?: (h: number) => void; header: ReactNode; children: ReactNode }) {
  const full = heights.full;
  // translateY 0 = fully open; full - h = showing h.
  const y = useRef(new Animated.Value(full - heights[snap])).current;
  const start = useRef(0);
  const current = useRef(full - heights[snap]);

  useEffect(() => {
    const to = full - heights[snap];
    current.current = to;
    Animated.spring(y, { toValue: to, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
    onHeight?.(heights[snap]);
  }, [snap, full, heights, y, onHeight]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderGrant: () => {
          y.stopAnimation((v) => (start.current = v));
        },
        onPanResponderMove: (_, g) => y.setValue(Math.min(full - heights.hidden + 10, Math.max(0, start.current + g.dy))),
        onPanResponderRelease: (_, g) => {
          const shown = full - (start.current + g.dy);
          // A flick goes one stop in its direction; a slow drag settles on the nearest stop.
          let next: SheetSnap;
          if (Math.abs(g.vy) > 0.6) {
            const i = ORDER.indexOf(snap);
            next = ORDER[Math.max(0, Math.min(ORDER.length - 1, i + (g.vy < 0 ? 1 : -1)))]!;
          } else {
            next = ORDER.reduce((best, s) => (Math.abs(heights[s] - shown) < Math.abs(heights[best] - shown) ? s : best), "peek" as SheetSnap);
          }
          if (next === snap) Animated.spring(y, { toValue: full - heights[snap], useNativeDriver: true, speed: 18, bounciness: 4 }).start();
          else onSnap(next);
        }
      }),
    [full, heights, onSnap, snap, y]
  );

  return (
    <Animated.View style={[styles.sheet, { height: full, transform: [{ translateY: y }] }]}>
      <View {...pan.panHandlers} style={styles.drag} onLayout={onHeaderHeight ? measure(onHeaderHeight) : undefined}>
        <Pressable onPress={() => onSnap(snap === "hidden" ? "peek" : snap === "peek" ? "hidden" : "peek")} hitSlop={{ top: 8, bottom: 8, left: 60, right: 60 }} style={styles.grabTap} accessibilityRole="button" accessibilityLabel={snap === "hidden" ? "Show the list" : "Hide the list"}>
          <View style={styles.grab} />
        </Pressable>
        {header}
      </View>
      <View style={styles.body}>{children}</View>
    </Animated.View>
  );
}

export function measure(set: (h: number) => void) {
  return (e: LayoutChangeEvent) => set(e.nativeEvent.layout.height);
}

const styles = themed(() => ({
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, ...elevation.lg },
  drag: { paddingTop: 4 },
  grabTap: { alignSelf: "center", paddingVertical: 8, paddingHorizontal: 24, marginBottom: 2 },
  grab: { width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
  body: { flex: 1, minHeight: 0 }
}));
