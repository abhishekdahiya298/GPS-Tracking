import { useEffect, useMemo, useState } from "react";
import { api } from "@/api";
import { useFleet } from "@/fleet/FleetProvider";
import { distanceUnit, townText, type NearTown } from "./town";

export interface StreetAddress {
  line1: string;
  line2: string | null;
  label: string;
}

/** What the server said for a spot: the street address and/or the nearest town (worded at render, in the company's unit). */
interface Found {
  address: StreetAddress | null;
  town: NearTown | null;
}
const memo = new Map<string, Found>();

/**
 * Street address for a position, from the server (platform console → Maps & addresses), so the
 * phone needs no map key and the address matches the website. Rounded to ~11 m (~110 m while
 * moving) and remembered while the app runs. With no street address, the nearest town in the
 * company's unit ("6 mi NE of …"); with neither (or until it arrives) null, and screens say
 * "Location received" (NO_PLACE_TEXT), never coordinates.
 */
export function useAddress(lat: number | null | undefined, lon: number | null | undefined, moving = false): StreetAddress | null {
  const digits = moving ? 3 : 4;
  const key = lat == null || lon == null ? null : `${lat.toFixed(digits)},${lon.toFixed(digits)}`;
  const unit = distanceUnit(useFleet().units.system);
  const [found, setValue] = useState<Found | null>(key ? (memo.get(key) ?? null) : null);
  useEffect(() => {
    if (!key) {
      setValue(null);
      return;
    }
    if (memo.has(key)) {
      setValue(memo.get(key) ?? null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      const [la, lo] = key.split(",");
      api
        .get<{ address: StreetAddress | null; town?: NearTown | null; retryAfter?: number }>("geocode/reverse", { lat: la, lon: lo })
        .then((r) => {
          // No street address (service off, slow or nothing there): the nearest town instead, as on
          // the website. A slow lookup is not remembered, so the street comes next time.
          const value: Found = { address: r.address ?? null, town: r.town ?? null };
          if (!r.retryAfter) memo.set(key, value);
          if (live) setValue(value);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);
  return useMemo(() => {
    if (!found) return null;
    if (found.address) return found.address;
    if (!found.town) return null;
    const text = townText(found.town, unit);
    return { line1: text, line2: null, label: text };
  }, [found, unit]);
}
