/**
 * A person's picture in a circle, or their initials when there is none (or it can't be read).
 * Driver pictures are private files: the image is fetched with the signed-in token, and the
 * URL carries the picture's version so the phone keeps it until the driver changes it.
 */
import { useEffect, useState } from "react";
import { Image, Text, View } from "react-native";
import { tokenStore } from "../api";
import { buildUrl } from "../api/client";
import { API_BASE_URL } from "../config";
import { driverTokens } from "../driver/api";
import { colors } from "../theme";

export const initialsOf = (name: string | null | undefined): string =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** The private URL of a picture and which sign-in opens it. */
export type PhotoSource = { kind: "driver"; driverId: string; version: number } | { kind: "me"; version: number };

export function photoRequest(src: PhotoSource): { path: string; who: "owner" | "driver" } {
  return src.kind === "me" ? { path: "driver-app/me/photo", who: "driver" } : { path: `drivers/${encodeURIComponent(src.driverId)}/photo`, who: "owner" };
}

export function Avatar({ name, photo, size = 40, ring, dark = false }: { name: string | null | undefined; photo?: PhotoSource | null; size?: number; /** A status-coloured ring (map pins, selected card). */ ring?: string; /** Navy with white letters (the driver's own account) instead of the soft blue. */ dark?: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const version = photo?.version ?? 0;
  const who = photo ? photoRequest(photo).who : null;
  useEffect(() => {
    setFailed(false);
    if (!who) return;
    let live = true;
    void (who === "driver" ? driverTokens : tokenStore).get().then((t) => live && setToken(t));
    return () => {
      live = false;
    };
  }, [who, version]);
  const box = { width: size, height: size, borderRadius: size / 2 };
  const ringStyle = ring ? { borderWidth: Math.max(2, Math.round(size / 16)), borderColor: ring } : null;
  if (photo && token && !failed) {
    const uri = buildUrl(API_BASE_URL, photoRequest(photo).path, { query: { v: photo.version } });
    return <Image source={{ uri, headers: { Authorization: `Bearer ${token}` } }} style={[box, { backgroundColor: colors.muted }, ringStyle]} onError={() => setFailed(true)} accessibilityIgnoresInvertColors accessibilityLabel={name ? `Photo of ${name}` : "Photo"} />;
  }
  return (
    <View style={[box, { backgroundColor: dark ? "#133a8f" : colors.primarySoft, alignItems: "center", justifyContent: "center" }, ringStyle]}>
      <Text style={{ color: dark ? "#ffffff" : colors.primary, fontSize: Math.round(size * 0.36), fontWeight: "800" }}>{initialsOf(name)}</Text>
    </View>
  );
}
