"use client";
import { ink } from "@/lib/ink";
import { DateTimeField } from "@/components/app/date-field";
import { appointmentUtc, missingHour, stopZone, stopAbbr } from "@rio-gps/core/stop-time";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { LOAD_RADIUS_DEFAULT_M, reachedExtraStops, type IntermediateStop, type LoadStatus, type StopKind } from "@rio-gps/core/loads";
import { toWallTime } from "@rio-gps/core/timezones";
import { PlaceField, type Place } from "@/components/app/place-field";
import { useTime } from "@/components/app/time-context";

type Draft = { id: number; /** Already reached on a load under way: shown, not editable. */ fixed?: boolean; kind: StopKind; place: Place | null; at: string; radiusM: number; number: string; was?: string | null; /** Chosen zone; null = from the address. */ tz: string | null };

/** A place carrying the stop's chosen time zone, for stopZone / stopAbbr. */
export const zoned = (p: Place | null, tz: string | null | undefined) => (tz ? { ...(p ?? {}), timeZone: tz } : p);
/** The final delivery as the form holds it, so "Add delivery" can move it up into the list. */
export type FinalStop = { place: Place | null; at: string; number?: string; tz?: string | null };

export const STOP_COLOR = { pickup: "#15803d", delivery: "#b91c1c" } as const;
const iconButton = "grid size-7 cursor-pointer place-items-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-default disabled:opacity-35";
/** One line per stop: label · place · pickup # / delivery # · time · actions. */
/**
 * One stop row. Sized by the Stops box, not the screen: in a wide box everything sits on one line;
 * in a narrower one (the Edit load page, half a laptop screen) the place gets the whole first line
 * so its name and address show in full, and number, time and buttons go under it.
 * The box is `group/stops` with `data-stops` from useStopsLayout (lib/client/stops-layout.ts). Not CSS
 * container queries: with them Chrome stopped painting the page for 10–20 s after "Add delivery".
 */
export const STOPS_BOX = "group/stops";
export const STOP_GRID = "grid items-center gap-2 group-data-[stops=two]/stops:grid-cols-[92px_112px_minmax(0,1fr)_92px] group-data-[stops=wide]/stops:grid-cols-[92px_minmax(0,1fr)_112px_168px_92px]";
export const STOP_PLACE = "min-w-0 group-data-[stops=two]/stops:col-span-3";
/** The time cell of a main stop spans the last two columns in a two- or one-line layout. */
export const STOP_TIME_WIDE = "group-data-[stops=two]/stops:col-span-2 group-data-[stops=wide]/stops:col-span-2";
export const NUMBER_INPUT = "h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 text-ui text-foreground placeholder:text-muted-foreground group-data-[stops=two]/stops:col-start-2";

/** "PICKUP 2" with its dot, and the stop's time zone under it once a place is chosen. */
export function StopLabel({ kind, title, zone }: { kind: StopKind; title: string; zone: string | null }) {
  return (
    <span className="grid gap-0 leading-tight">
      <span className="flex items-center gap-2 whitespace-nowrap text-2xs font-bold uppercase tracking-wide" style={{ color: ink(STOP_COLOR[kind]) }}>
        <span aria-hidden="true" className="size-3 shrink-0 rounded-full border-[3px] bg-background" style={{ borderColor: STOP_COLOR[kind] }} />
        {title}
      </span>
      {zone && <span className="pl-5 text-2xs text-muted-foreground">Local · {zone}</span>}
    </span>
  );
}

// bg-transparent: without it a <button> gets the browser's button face (grey in dark mode, U-3).
export const addButton = "inline-flex h-7 w-fit cursor-pointer items-center gap-1 rounded-lg border border-dashed bg-transparent px-3 text-xs font-semibold hover:bg-muted disabled:opacity-40";

/**
 * Extra stops of a multi-stop load. Pickups come first (after the first pickup), then deliveries
 * (before the final delivery). Each pickup can carry its own pickup number. The form shows
 * `pickups` under the first pickup with "Add pickup" below them, and `deliveries` above the final
 * delivery with "Add delivery" under the final delivery (a new delivery becomes the last stop).
 */
/** The form's own time picker for an extra stop (the dialog uses the same picker as its main stops). */
export type StopTimeField = (stop: { id: number; label: string; place: Place | null; tz: string | null; at: string; zone: string; clear: () => void }) => ReactNode;

export function useStops(initial: IntermediateStop[] = [], status?: string, timeField?: StopTimeField, stopIndex?: number) {
  const t = useTime();
  const id = useRef(initial.length);
  // Under way (picked up): the first pickup and the stops already reached are kept; stops ahead stay editable.
  const locked = !!status && !["invited", "tracking"].includes(status);
  const reached = status ? reachedExtraStops(status as LoadStatus, stopIndex, initial.length) : 0;
  const [rows, setRows] = useState<Draft[]>(() => initial.map((s, i) => ({
    id: i, fixed: i < reached, kind: s.kind, place: { ...s, name: s.name ?? "" }, radiusM: s.radiusM, number: s.number ?? "", was: s.appointmentAt, tz: s.timeZone ?? null,
    at: s.appointmentAt ? toWallTime(s.appointmentAt, stopZone(s, t.timeZone)) : ""
  })));
  // Reached stops first as they happened; then pickups before deliveries, each group in the order the dispatcher set.
  const fixedRows = rows.filter((r) => r.fixed);
  const open = rows.filter((r) => !r.fixed);
  const ordered = [...fixedRows, ...open.filter((r) => r.kind === "pickup"), ...open.filter((r) => r.kind === "delivery")];
  const pickups = ordered.filter((r) => r.kind === "pickup" && !r.fixed);
  const deliveries = ordered.filter((r) => r.kind === "delivery" && !r.fixed);
  const fixedPickups = fixedRows.filter((r) => r.kind === "pickup").length;
  const fixedDeliveries = fixedRows.length - fixedPickups;

  const update = (rid: number, patch: Partial<Draft>) => setRows((all) => all.map((r) => (r.id === rid ? { ...r, ...patch } : r)));
  const remove = (rid: number) => setRows((all) => all.filter((r) => r.id !== rid));
  /** Swap with the previous / next stop of the same kind. */
  const move = (rid: number, by: -1 | 1) =>
    setRows((all) => {
      const r = all.find((x) => x.id === rid);
      if (!r) return all;
      const group = all.filter((x) => x.kind === r.kind && !x.fixed);
      const i = group.indexOf(r);
      const other = group[i + by];
      if (!other) return all;
      return all.map((x) => (x.id === r.id ? other : x.id === other.id ? r : x));
    });
  const blank = (kind: StopKind, from?: FinalStop): Draft => ({ id: id.current++, kind, place: from?.place ?? null, at: from?.at ?? "", radiusM: LOAD_RADIUS_DEFAULT_M, number: from?.number ?? "", tz: from?.tz ?? null });
  const addPickup = () => setRows((all) => [...all, blank("pickup")]);
  /** The current final delivery moves up into the list; the form then clears its final delivery for the new last stop. */
  const addDelivery = (final: FinalStop) => setRows((all) => [...all, blank("delivery", final)]);
  /** Removing the final delivery: the last listed delivery becomes final (returned so the form can show it). */
  const popDelivery = (): FinalStop | null => {
    const last = deliveries.at(-1);
    if (!last) return null;
    remove(last.id);
    return { place: last.place, at: last.at, number: last.number, tz: last.tz };
  };

  /** One editable stop; `i` is its place among the editable stops of its kind. */
  const row = (r: Draft, i: number, of: number) => {
    const n = i + (r.kind === "pickup" ? fixedPickups + 2 : fixedDeliveries + 1);
    const label = `${r.kind === "pickup" ? "Pickup" : "Delivery"} ${n}`;
    const first = i === 0;
    return (
      <div key={r.id} className={STOP_GRID}>
        <StopLabel kind={r.kind} title={label} zone={r.place || r.tz ? stopAbbr(zoned(r.place, r.tz), r.at, t.timeZone, r.was) : null} />
        <div className={STOP_PLACE}>
          <PlaceField id={`stop-${r.id}`} label={`${label} address`} value={r.place} onChange={(place) => update(r.id, { place })} />
        </div>
        <input aria-label={`${label} number (optional)`} className={NUMBER_INPUT} placeholder={r.kind === "pickup" ? "Pickup #" : "Delivery #"} maxLength={40} value={r.number} onChange={(e) => update(r.id, { number: e.target.value })} />
        {timeField ? (
          timeField({ id: r.id, label, place: r.place, tz: r.tz, at: r.at, zone: stopAbbr(zoned(r.place, r.tz), r.at, t.timeZone, r.was), clear: () => update(r.id, { at: "" }) })
        ) : (
          <DateTimeField title={`${label} appointment`} placeholder="Appointment" zone={stopAbbr(zoned(r.place, r.tz), r.at, t.timeZone, r.was)} value={r.at} onChange={(e) => update(r.id, { at: e.target.value })} />
        )}
        <span className="flex justify-end gap-1">
          <button type="button" className={iconButton} disabled={first} onClick={() => move(r.id, -1)} aria-label={`Move ${label} earlier`} title="Earlier">
            <ArrowUp className="size-3.5" aria-hidden="true" />
          </button>
          <button type="button" className={iconButton} disabled={i >= of - 1} onClick={() => move(r.id, 1)} aria-label={`Move ${label} later`} title="Later">
            <ArrowDown className="size-3.5" aria-hidden="true" />
          </button>
          <button type="button" className={iconButton} onClick={() => remove(r.id)} aria-label={`Remove ${label}`} title="Remove">
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </span>
      </div>
    );
  };

  const full = rows.length >= 48;
  const pickupsEditor = (
    <>
      {pickups.map((r, i) => row(r, i, pickups.length))}
      <button type="button" disabled={full} className={addButton} style={{ color: ink(STOP_COLOR.pickup), borderColor: `${STOP_COLOR.pickup}66` }} onClick={addPickup}>
        <Plus className="size-3.5" aria-hidden="true" /> Add pickup
      </button>
    </>
  );
  const deliveriesEditor = <>{deliveries.map((r, i) => row(r, i, deliveries.length))}</>;
  const lockedList = fixedRows.length ? (
    <ul className="m-0 grid list-none gap-1 p-0 text-sm">
      {fixedRows.map((r, i) => (
        <li key={r.id}>
          {i + 2} · {r.kind === "pickup" ? "Pickup" : "Delivery"} · {r.place?.address}
          {r.number ? ` · #${r.number}` : ""}
        </li>
      ))}
    </ul>
  ) : null;

  return {
    pickupsEditor,
    deliveriesEditor,
    lockedList,
    /** Extra stops in route order. */
    rows: ordered,
    /** Set an extra stop's time (from the form's picker). */
    setTime: (rid: number, at: string) => update(rid, { at }),
    /** Set an extra stop's time zone (null = from the address). */
    setZone: (rid: number, tz: string | null) => update(rid, { tz }),
    pickupCount: pickups.length + fixedPickups + 1,
    deliveryCount: deliveries.length + fixedDeliveries + 1,
    /** "Remove last delivery" can only take back a delivery that is still ahead. */
    canPopDelivery: deliveries.length > 0,
    full,
    addDelivery,
    popDelivery,
    locked,
    incomplete: rows.some((r) => !r.place),
    invalidTime: rows.some((r) => missingHour(zoned(r.place, r.tz), r.at, t.timeZone)),
    payload: () => ({
      intermediateStops: ordered.map((r) => ({
        ...r.place,
        kind: r.kind,
        name: r.place?.name || null,
        radiusM: r.radiusM,
        number: r.number.trim() || null,
        timeZone: r.tz,
        appointmentAt: r.at ? appointmentUtc(r.at, stopZone(zoned(r.place, r.tz), t.timeZone), r.was ?? undefined).toISOString() : null
      }))
    })
  };
}

/** "+ Add delivery" under the final delivery. */
export function AddDeliveryButton({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} className={addButton} style={{ color: ink(STOP_COLOR.delivery), borderColor: `${STOP_COLOR.delivery}66` }} onClick={onClick}>
      <Plus className="size-3.5" aria-hidden="true" /> Add delivery
    </button>
  );
}
