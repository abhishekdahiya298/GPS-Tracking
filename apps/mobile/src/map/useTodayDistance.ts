import { useEffect, useState } from "react";
import { api } from "@/api";
import { dayRange, todayKey, type TripReport } from "@/trips/model";

/** Kept for a few minutes, so tapping back and forth in the rail does not ask the server again. */
const KEEP_MS = 5 * 60 * 1000;
const cache = new Map<string, { km: number; at: number }>();

/**
 * Today's driven distance for the chosen vehicle, from the trips report (the same numbers as its
 * Trips screen). Null while loading or when it cannot be loaded: the card then leaves it out.
 */
export function useTodayDistance(deviceId: string | null, timeZone: string): number | null {
  const [km, setKm] = useState<number | null>(null);
  useEffect(() => {
    if (!deviceId) {
      setKm(null);
      return;
    }
    const day = todayKey(timeZone);
    const key = `${deviceId}|${day}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) {
      setKm(hit.km);
      return;
    }
    setKm(null);
    let live = true;
    const { from, to } = dayRange(day, timeZone);
    api
      .get<TripReport>("reports/trips", { deviceId, from, to, tz: timeZone })
      .then((r) => {
        cache.set(key, { km: r.totals.distanceKm, at: Date.now() });
        if (live) setKm(r.totals.distanceKm);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [deviceId, timeZone]);
  return km;
}
