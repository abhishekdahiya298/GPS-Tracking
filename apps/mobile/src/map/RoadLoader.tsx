import { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { replayImages } from "../trips/replayImages";

/** Run only while restoring the session. Never keep the app waiting for an animation. */
export function RoadLoader() {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let mounted = true;
    const drive = Animated.loop(Animated.timing(progress, {
      toValue: 1, duration: 1700, easing: Easing.linear, useNativeDriver: true
    }));
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (mounted && !reduced) drive.start();
    });
    return () => { mounted = false; drive.stop(); };
  }, [progress]);
  return (
    <View style={styles.canvas} accessibilityRole="progressbar" accessibilityLabel="Loading RIO GPS">
      <Text style={styles.title}>RIO GPS</Text>
      <View style={styles.road}>
        <Animated.View style={[styles.lanes, { transform: [{ translateX: Animated.multiply(progress, -96) }] }]}>
          {Array.from({length: 14}, (_, i) => <View key={i} style={styles.dash} />)}
        </Animated.View>
        <Animated.Image source={replayImages.truck["truck-4"]} style={[styles.truck, { transform: [{ translateY: progress.interpolate({inputRange: [0, .5, 1], outputRange: [0, -2, 0]}) }] }]} />
      </View>
      <View style={styles.location}><Ionicons name="location" color="#7dd3fc" size={16}/><Text style={styles.label}>Loading your workspace…</Text></View>
    </View>
  );
}
const styles = StyleSheet.create({
  canvas: {flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "#0b1e42"},
  title: {color: "white", fontWeight: "900", letterSpacing: 2, fontSize: 24, marginBottom: 28},
  road: {width: 274, height: 66, alignItems: "center", justifyContent: "center", borderRadius: 16, overflow: "hidden", backgroundColor: "#243d60"},
  lanes: {position: "absolute", left: 0, bottom: 10, flexDirection: "row"},
  dash: {height: 2, width: 16, marginRight: 16, backgroundColor: "#a5bad3"},
  truck: {width: 104, height: 104, marginTop: -14},
  location: {marginTop: 16, flexDirection: "row", alignItems: "center", gap: 6},
  label: {color: "#e0f2fe", fontSize: 14, fontWeight: "600"}
});
