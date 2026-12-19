/**
 * The load page (website), as plain data: the rows of the stops list, the stop the load is heading
 * to, and what its position comes from. Pure: a load in, rows and words out (unit-tested).
 */
import { nextStopIndex } from "@rio-gps/core/appointments";
import { isLoadEnded, type IntermediateStop, type LoadEventType, type LoadStatus, type StopKind } from "@rio-gps/core/loads";

interface StopLike {
  name: string | null;
  address: string;
  appointmentAt: string | null;
  timeZone?: string | null;
  fcfs?: boolean;
  windowEndAt?: string | null;
  latitude: number;
  longitude: number;
}

export interface LoadStopsInput<S extends StopLike = StopLike> {
  status: LoadStatus;
  stopIndex: number;
  startsLater?: boolean;
  pickup: S;
  delivery: S;
  intermediateStops: readonly IntermediateStop[];
  pickupNumber: string | null;
  deliveryNumber: string | null;
  events: readonly { type: LoadEventType | string; at: string; stopIndex?: number }[];
}

export interface LoadStopRow {
  /** Route index: 0 = first pickup, last = final delivery. */
  index: number;
  kind: StopKind;
  /** "Pickup", "Delivery", or "Final delivery" on a load with extra stops. */
  title: string;
  /** 1-based stop number, shown only on a load with extra stops. */
  number: number | null;
  stop: StopLike;
  /** The stop's own pickup # / delivery #. */
  reference: string | null;
  referenceLabel: "Pickup #" | "Delivery #";
  arrivedAt: string | null;
  departedAt: string | null;
  /** done: reached and left (or the load was delivered); here: standing at it; next: heading to it; later: not yet. */
  state: "done" | "here" | "next" | "later";
}

/** Every stop of a load in trip order, with its numbers, arrival and departure and where the load is on the way. */
export function loadStopRows(load: LoadStopsInput): LoadStopRow[] {
  const extra = load.intermediateStops;
  const last = extra.length + 1;
  const multi = extra.length > 0;
  const ended = isLoadEnded(load.status);
  const waiting = load.status === "invited" || Boolean(load.startsLater);
  // The stop the load stands at, or is heading to.
  const at = load.status === "at_pickup" || load.status === "at_delivery";
  const heading = nextStopIndex(load.status, load.stopIndex, extra.length);
  const here = !at ? null : multi ? Math.min(last, Math.max(0, load.stopIndex)) : load.status === "at_pickup" ? 0 : last;
  const first = (type: string, index: number) => load.events.find((e) => e.type === type && (e.stopIndex == null || e.stopIndex === index))?.at ?? null;

  const all: { kind: StopKind; stop: StopLike; reference: string | null }[] = [
    { kind: "pickup", stop: load.pickup, reference: load.pickupNumber },
    ...extra.map((s) => ({ kind: s.kind, stop: s as StopLike, reference: s.number ?? null })),
    { kind: "delivery", stop: load.delivery, reference: load.deliveryNumber }
  ];
  return all.map(({ kind, stop, reference }, index) => {
    const arrivedAt = first(`arrived_${kind}`, index);
    const departedAt = first(`departed_${kind}`, index);
    const state: LoadStopRow["state"] =
      load.status === "delivered"
        ? "done"
        : ended
          ? departedAt || arrivedAt ? "done" : "later"
          : waiting
            ? "later"
            : here === index
              ? "here"
              : heading === index
                ? "next"
                : index < (here ?? heading ?? 0)
                  ? "done"
                  : "later";
    return {
      index,
      kind,
      title: kind === "pickup" ? "Pickup" : multi && index === last ? "Final delivery" : "Delivery",
      number: multi ? index + 1 : null,
      stop,
      reference: reference || null,
      referenceLabel: kind === "pickup" ? "Pickup #" : "Delivery #",
      arrivedAt,
      departedAt,
      state
    };
  });
}

/** The stop the load stands at or is heading to; null once it ended or before the driver accepted. */
export function loadNextStop(load: LoadStopsInput): (LoadStopRow & { at: boolean }) | null {
  const row = loadStopRows(load).find((r) => r.state === "here" || r.state === "next");
  return row ? { ...row, at: row.state === "here" } : null;
}

/** What the load's position comes from, in the words of the Loads list: "Truck 101 tracker" or "Driver's phone". */
export function lastSeenBy(load: { trackingMode: "phone" | "vehicle"; vehicle: { name: string } | null; truckTracker?: string }): string {
  if (load.trackingMode === "vehicle") return `${load.vehicle?.name ?? "Truck"} tracker`;
  // Tracker first: a phone load whose driver drives a truck with a tracker.
  return load.truckTracker ? `${load.truckTracker} tracker · phone as backup` : "Driver's phone";
}

/** The load's location comes from a truck tracker (its own truck, or the driver's truck for a phone load). */
export function byTracker(load: { trackingMode: "phone" | "vehicle"; truckTracker?: string }): boolean {
  return load.trackingMode === "vehicle" || Boolean(load.truckTracker);
}

/** "HS" for "Harjit Singh": the letters in a driver's avatar. */
export function initials(name: string | null | undefined, fallback = "D"): string {
  const out = (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return out || fallback;
}
