"use client";
import { useSingleFlight } from "@/lib/client/single-flight";
import { Label } from "@/components/ui/label";
import { DialogOverlay } from "@/components/ui/dialog";
import { appointmentUtc, missingHour, stopZone, stopAbbr } from "@rio-gps/core/stop-time";
import { AddDeliveryButton, NUMBER_INPUT, STOP_GRID, STOP_PLACE, STOP_TIME_WIDE, STOPS_BOX, StopLabel, useStops, zoned } from "./intermediate-stops";
import { useStopsLayout } from "@/lib/client/stops-layout";
/**
 * Quick new load (A09): one 760 px popup, no scrolling on a 1366×768 laptop. Load # and
 * customer, then one row per stop (type-ahead place + calendar time), then how we follow it,
 * a note and paperwork on one line. The same dialog opens from Drivers, the live map's
 * driver panel and the vehicle page, prefilled with that driver and truck.
 */
import { haversineMeters } from "@rio-gps/core/geo";
import { fcfsWindowProblem, loadDistance, LOAD_RADIUS_DEFAULT_M } from "@rio-gps/core/loads";
import { toWallTime } from "@rio-gps/core/timezones";
import type { LoadSummaryDto } from "@/lib/loads";
import Link from "next/link";
import * as D from "@radix-ui/react-dialog";
import { Cpu, Info, Package, Smartphone, Truck, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { newLoadMissing, useClearOnChange } from "@/lib/client/form-errors";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { DateTimeButton, DateTimePopup } from "@/components/app/date-time-panel";
import { PlaceField, type Place } from "@/components/app/place-field";
import { PaperworkPicker } from "./paperwork-picker";
import { DriverLookupNote } from "./driver-lookup";
import { PhoneInput } from "@/components/ui/phone-input";

export interface NewLoadDriver {
  id: string;
  name: string;
  phone: string | null;
  vehicle: { id: string; name: string } | null;
  /** The driver's truck has a reporting RIO tracker. */
  hasTracker: boolean;
  /** The driver has the RIO GPS app (the load shows there right away). */
  hasApp: boolean;
  position?: { latitude: number; longitude: number } | null;
  /** "driving on QEW, Burlington", "free now"… shown under the title. */
  status?: string;
}

/**
 * `driver` for a new load; `edit` to change an existing load's reference, stops and times in the
 * same dialog (A09L "Edit load"). How a load is followed is not changed here (Change driver does).
 */
export function NewLoadDialog({ driver: givenDriver, edit, broker, onClose, onCreated, inline, top, onStops }: { driver?: NewLoadDriver; edit?: LoadSummaryDto; /** Broker plans (A38B): any carrier's driver, found by mobile number. */ broker?: { orgName: string }; onClose: () => void; onCreated?: (load: { id: string; reference: string }) => void; /** A50 §6: on the New load page instead of a popup. */ inline?: boolean; /** Inline: shown above the form (the driver picker). */ top?: ReactNode; /** Inline: the stops as they are picked, for the map beside the form. */ onStops?: (pickup: Place | null, delivery: Place | null, middle: Place[]) => void }) {
  const t = useTime();
  const u = useUnits();
  const driver: NewLoadDriver = givenDriver ?? { id: "", name: edit?.driverName ?? "No driver yet", phone: edit?.driverPhone ?? null, vehicle: edit?.vehicle ?? null, hasTracker: edit?.trackingMode === "vehicle", hasApp: true };
  const first = driver.name.split(" ")[0] ?? driver.name;
  const placeOf = (s: LoadSummaryDto["pickup"]): Place => ({ name: s.name ?? "", address: s.address, latitude: s.latitude, longitude: s.longitude });
  const [reference, setReference] = useState(edit?.reference ?? "");
  const [picking, setPicking] = useState<"pickup" | "delivery" | "pickup-close" | "delivery-close" | number | null>(null);
  const todayAt = (place: Parameters<typeof stopZone>[0]) => toWallTime(Date.now(), stopZone(place, t.timeZone)).slice(0, 10);
  const h24 = t.timeFormat === "24h";
  // Extra stops use the same time picker as the first pickup and the final delivery.
  const extra = useStops(edit?.intermediateStops, edit?.status, (st) => (
    <DateTimeButton id={`stop-${st.id}-at`} value={st.at} today={todayAt(zoned(st.place, st.tz))} h24={h24} placeholder="Appointment" onOpen={() => setPicking(st.id)} onClear={st.clear} />
  ), edit?.stopIndex);
  const [pickup, setPickup] = useState<Place | null>(edit ? placeOf(edit.pickup) : null);
  const [delivery, setDelivery] = useState<Place | null>(edit ? placeOf(edit.delivery) : null);
  const [pickupTz, setPickupTz] = useState<string | null>(edit?.pickup.timeZone ?? null);
  const [deliveryTz, setDeliveryTz] = useState<string | null>(edit?.delivery.timeZone ?? null);
  // No appointment (FCFS): the time is when the place opens; `*Until` when it closes ("" = not given).
  const [pickupFcfs, setPickupFcfs] = useState(edit?.pickup.fcfs === true);
  const [deliveryFcfs, setDeliveryFcfs] = useState(edit?.delivery.fcfs === true);
  const [pickupUntil, setPickupUntil] = useState(edit?.pickup.fcfs && edit.pickup.windowEndAt ? toWallTime(edit.pickup.windowEndAt, stopZone(edit.pickup, t.timeZone)) : "");
  const [deliveryUntil, setDeliveryUntil] = useState(edit?.delivery.fcfs && edit.delivery.windowEndAt ? toWallTime(edit.delivery.windowEndAt, stopZone(edit.delivery, t.timeZone)) : "");
  // Team load: a second, equal driver (mobile number; name optional).
  const [coPhone, setCoPhone] = useState(edit?.coDriverPhone ?? "");
  const [coName, setCoName] = useState(edit?.coDriverName ?? "");
  // Shown when asked for (keeps the dialog within 1366×768) or when the load already has a second driver.
  const [teamOpen, setTeamOpen] = useState(Boolean(edit?.coDriverPhone));
  const [pickupAt, setPickupAt] = useState(edit?.pickup.appointmentAt ? toWallTime(edit.pickup.appointmentAt, stopZone(edit.pickup, t.timeZone)) : "");
  const [deliveryAt, setDeliveryAt] = useState(edit?.delivery.appointmentAt ? toWallTime(edit.delivery.appointmentAt, stopZone(edit.delivery, t.timeZone)) : "");
  const canTracker = Boolean(driver.vehicle && driver.hasTracker);
  const [follow, setFollow] = useState<"vehicle" | "phone">(edit ? edit.trackingMode : canTracker ? "vehicle" : "phone");
  // On the New load page the driver can change under the form: follow the new driver's truck if it can.
  const lastDriver = useRef(driver.id);
  useEffect(() => {
    if (lastDriver.current === driver.id) return;
    lastDriver.current = driver.id;
    setFollow(canTracker ? "vehicle" : "phone");
    setText(false);
  }, [driver.id, canTracker]);
  const [paperwork, setPaperwork] = useState<{ key: string; mode: "off" | "optional" | "required" }[]>([]);
  const [notes, setNotes] = useState("");
  const [text, setText] = useState(false);
  const [busy, setBusy] = useState(false);
  const flight = useSingleFlight();
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [carrier, setCarrier] = useState("");
  const [customer, setCustomer] = useState(edit?.customerName ?? "");
  const [pickupNumber, setPickupNumber] = useState(edit?.pickupNumber ?? "");
  const [deliveryNumber, setDeliveryNumber] = useState(edit?.deliveryNumber ?? "");
  const [bPhone, setBPhone] = useState("");
  const [bName, setBName] = useState("");
  // Stop rows follow the width of the Stops box (one line, two lines or stacked).
  const stopsBox = useStopsLayout<HTMLElement>();
  const stopsCb = useRef(onStops);
  stopsCb.current = onStops;
  // Tell the page (map preview) only when a stop really changed. extra.rows is a new array on every
  // render, so calling on every run made /loads/new re-render in a loop and ignore Create & assign.
  const sentStops = useRef("");
  useEffect(() => {
    const middle = extra.rows.flatMap((r) => (r.place ? [r.place] : []));
    const key = JSON.stringify([pickup, delivery, middle]);
    if (key === sentStops.current) return;
    sentStops.current = key;
    stopsCb.current?.(pickup, delivery, middle);
  }, [pickup, delivery, extra.rows]);
  const pickedStop = typeof picking === "number" ? extra.rows.find((r) => r.id === picking) : undefined;
  // The FCFS closing time of a main stop is picked in its stop's zone, like its opening time.
  const closing = picking === "pickup-close" || picking === "delivery-close";
  const mainKey = picking === "pickup" || picking === "pickup-close" ? "pickup" : "delivery";
  const rawForTime = pickedStop ? pickedStop.place : mainKey === "pickup" ? pickup : delivery;
  const tzForTime = pickedStop ? pickedStop.tz : mainKey === "pickup" ? pickupTz : deliveryTz;
  const placeForTime = zoned(rawForTime, tzForTime);
  const atForTime = pickedStop ? pickedStop.at : picking === "pickup-close" ? pickupUntil : picking === "delivery-close" ? deliveryUntil : mainKey === "pickup" ? pickupAt : deliveryAt;
  const today = todayAt(placeForTime);
  const zone = stopAbbr(placeForTime, atForTime, t.timeZone);

  const trip = pickup && delivery && !extra.incomplete ? loadDistance(null, pickup, delivery, extra.rows.map(r => r.place!)).meters : null;
  const toPickup = pickup && driver.position ? haversineMeters([driver.position.longitude, driver.position.latitude], [pickup.longitude, pickup.latitude]) : null;
  const noPhone = !edit && !broker && follow === "phone" && !driver.phone;

  // What is still missing, worked out from the fields as they are now: after a submit the message
  // follows the form, so "Enter the load number." goes away as soon as it is typed (2026-12-10).
  const missingMessage = () => newLoadMissing({ broker: Boolean(broker), editing: Boolean(edit), brokerPhone: bPhone, reference, pickup, delivery, noPhone, driverFirstName: first, extraStops: extra.rows.length });
  const missing = tried ? missingMessage() : null;
  // Any other message (server error, clock change, a stop without an address) clears when the form changes.
  useClearOnChange([reference, pickup, delivery, pickupAt, deliveryAt, pickupFcfs, deliveryFcfs, pickupUntil, deliveryUntil, coPhone, bPhone, follow, extra.incomplete, extra.invalidTime], () => setError(null));
  const shownError = missing ?? error;

  // One request per click: a double click (or Enter twice) while saving must not send the load twice.
  function submit(e: FormEvent) {
    e.preventDefault();
    if (flight.running) return;
    void flight.run(() => submitNow(e));
  }

  async function submitNow(e: FormEvent) {
    e.preventDefault();
    if (extra.invalidTime || missingHour(zoned(pickup, pickupTz), pickupAt, t.timeZone) || missingHour(zoned(delivery, deliveryTz), deliveryAt, t.timeZone))
      return setError("A clock change skips that local time. Choose another appointment time.");
    if (extra.incomplete) return setError("Choose an address for every stop.");
    setTried(true);
    // The message itself is `missing` (derived from the fields, so it clears as they are filled).
    if (missingMessage() || !pickup || !delivery) return;
    const stop = (p: Place, at: string) => {
      const isPickup = p === pickup;
      const tz = isPickup ? pickupTz : deliveryTz;
      const zone = stopZone(zoned(p, tz), t.timeZone);
      const fcfs = isPickup ? pickupFcfs : deliveryFcfs;
      const until = isPickup ? pickupUntil : deliveryUntil;
      return {
        name: p.name || null, address: p.address, latitude: p.latitude, longitude: p.longitude, googlePlaceId: p.googlePlaceId ?? null, radiusM: LOAD_RADIUS_DEFAULT_M, timeZone: tz,
        appointmentAt: at ? appointmentUtc(at, zone, isPickup ? edit?.pickup.appointmentAt : edit?.delivery.appointmentAt).toISOString() : null,
        fcfs,
        windowEndAt: fcfs && until ? appointmentUtc(until, zone).toISOString() : null
      };
    };
    const hours = [stop(pickup, pickupAt), stop(delivery, deliveryAt)].map((x) => fcfsWindowProblem(x)).find(Boolean);
    if (hours) return setError(hours);
    const co = coPhone.trim();
    const team = edit
      ? co !== (edit.coDriverPhone ?? "") || coName.trim() !== (edit.coDriverName ?? "")
        ? { coDriverPhone: co || null, coDriverName: co ? coName.trim() || null : null }
        : {}
      : co
        ? { coDriverPhone: co, coDriverName: coName.trim() || null }
        : {};
    setBusy(true);
    setError(null);
    if (edit) {
      try {
        await api(`/api/loads/${edit.id}`, { method: "PATCH", json: { ...team, customerName: customer.trim() || null, pickupNumber: pickupNumber.trim() || null, deliveryNumber: deliveryNumber.trim() || null, reference: reference.trim(), ...extra.payload(), ...(!extra.locked && { pickup: { ...stop(pickup, pickupAt), radiusM: edit.pickup.radiusM } }), delivery: { ...stop(delivery, deliveryAt), radiusM: edit.delivery.radiusM }, ...(typeof edit.version === "number" ? { version: edit.version } : {}) } });
        toast.success(`${reference.trim()} saved`);
        onCreated?.({ id: edit.id, reference: reference.trim() });
        onClose();
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const r = await api<{ id: string }>("/api/loads", {
        method: "POST",
        json: {
          reference: reference.trim(),
          ...(broker ? { driverName: bName.trim() || null, driverPhone: bPhone.trim(), carrierName: carrier.trim() || null } : { driverName: driver.name, driverPhone: driver.phone }),
          ...team,
          trackingMode: broker ? "phone" : follow,
          customerName: customer.trim() || null,
          pickupNumber: pickupNumber.trim() || null,
          deliveryNumber: deliveryNumber.trim() || null,
          ...(follow === "vehicle" ? { vehicleId: driver.vehicle!.id } : {}),
          notes: notes.trim() || null,
          ...extra.payload(),
          pickup: stop(pickup, pickupAt),
          delivery: stop(delivery, deliveryAt),
          // Own drivers with the app get it there at once; a text only when asked for (and agreed).
          sendInvite: (broker || follow === "phone") && text,
          driverConsent: (broker || follow === "phone") && text,
          ...(paperwork.length ? { paperwork } : {})
        }
      });
      toast.success(broker ? `${reference.trim()} sent to the driver` : `${reference.trim()} assigned to ${driver.name}`);
      onCreated?.({ id: r.id, reference: reference.trim() });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const followHint =
    follow === "vehicle" ? "The phone is the backup if the tracker goes quiet." : noPhone ? `${first} has no mobile number yet. Add it on the driver's profile.` : canTracker ? "Use the phone for a rental or a truck without a tracker." : `${driver.vehicle ? `${driver.vehicle.name} has no tracker, so` : "No truck yet, so"} the load follows ${first}'s phone.`;
  const textBox = (who: string, why: string) => (
    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-background px-3 py-2 text-ui">
      <input type="checkbox" checked={text} onChange={(e) => setText(e.target.checked)} className="mt-0.5 accent-primary" />
      <span>
        Text {who} the link. <span className="text-muted-foreground">{why}</span>
      </span>
    </label>
  );

  // One line per main stop (first pickup, final delivery), same columns as the extra stops between them.
  const mainStop = (key: "pickup" | "delivery") => {
    const isPickup = key === "pickup";
    const n = isPickup ? (extra.pickupCount > 1 ? " 1" : "") : extra.deliveryCount > 1 ? ` ${extra.deliveryCount}` : "";
    const title = `${isPickup ? "Pickup" : "Delivery"}${n}`;
    const raw = isPickup ? pickup : delivery;
    const place = zoned(raw, isPickup ? pickupTz : deliveryTz);
    const at = isPickup ? pickupAt : deliveryAt;
    return (
      <div className={STOP_GRID}>
        <StopLabel kind={key} title={title} zone={place ? stopAbbr(place, at, t.timeZone, edit?.[key].appointmentAt) : null} />
        <div className={STOP_PLACE}>
          <PlaceField id={`nl-${key}`} label={title} value={raw} onChange={isPickup ? setPickup : setDelivery} invalid={tried && !place} near={isPickup ? (driver.position ?? delivery) : (pickup ?? driver.position)} />
        </div>
        <Label htmlFor={`nl-${key}-no`} className="sr-only">
          {isPickup ? "Pickup number" : "Delivery number"} (optional)
        </Label>
        <input id={`nl-${key}-no`} className={NUMBER_INPUT} value={isPickup ? pickupNumber : deliveryNumber} onChange={(e) => (isPickup ? setPickupNumber : setDeliveryNumber)(e.target.value)} maxLength={40} placeholder={isPickup ? "Pickup #" : "Delivery #"} />
        <div className={STOP_TIME_WIDE}>
          <Label htmlFor={`nl-${key}-at`} className="sr-only">
            {(isPickup ? pickupFcfs : deliveryFcfs) ? `${isPickup ? "Pickup" : "Delivery"} opens` : isPickup ? "Pickup time" : "Delivery appointment"} ({stopAbbr(place, at, t.timeZone, edit?.[key].appointmentAt)})
          </Label>
          <DateTimeButton id={`nl-${key}-at`} value={at} today={todayAt(place)} h24={h24} placeholder={(isPickup ? pickupFcfs : deliveryFcfs) ? "Opens" : isPickup ? "Pickup time" : "Appointment"} onOpen={() => setPicking(key)} onClear={() => (isPickup ? setPickupAt("") : setDeliveryAt(""))} />
        </div>
      </div>
    );
  };

  const body = (
    <>
          <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
            {inline ? top : (
            <header className="flex items-center gap-3 border-b border-border px-5 py-3">
              {broker && !edit ? (
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white" aria-hidden="true">
                  <Package className="size-[18px]" />
                </span>
              ) : (
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#c2410c,#9a3412)] text-ui font-bold text-white" aria-hidden="true">
                  {driver.name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase())
                    .join("")}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <D.Title className="m-0 truncate text-[17px] font-bold text-navy dark:text-foreground">{edit ? `Edit load ${edit.reference}` : broker ? "New load" : `New load for ${driver.name}`}</D.Title>
                <p className="m-0 truncate text-xs text-muted-foreground">{broker && !edit ? `${broker.orgName} · shows on the map once the driver accepts` : [driver.vehicle?.name ?? "No truck", driver.status].filter(Boolean).join(" · ")}</p>
              </div>
              <D.Close aria-label="Close" className="grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-muted">
                <X className="size-4" aria-hidden="true" />
              </D.Close>
            </header>
            )}

            <div className="grid min-h-0 flex-1 content-start gap-3 px-5 py-4 overflow-y-auto">
              <div className="grid gap-3 sm:grid-cols-[150px_minmax(0,1fr)]">
                <div className="grid gap-1">
                  <Label htmlFor="nl-ref">
                    Load #
                  </Label>
                  <Input id="nl-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={40} placeholder="L-2062" aria-invalid={(tried && !reference.trim()) || undefined} autoFocus />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="nl-customer">
                    Customer <span className="font-normal text-muted-foreground">(optional)</span>
                  </Label>
                  <Input id="nl-customer" value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={120} placeholder="Metro Foods" />
                </div>
              </div>

              {/* Where and when: one row per stop. */}
              <section ref={stopsBox} aria-label="Stops" className={cn(STOPS_BOX, "grid gap-2 rounded-xl border border-border bg-canvas/40 p-3")}>
                {extra.locked ? (
                  // Picked up: the first pickup and the stops already reached stay as they happened.
                  <div className="grid gap-1 text-sm text-muted-foreground">
                    <p className="m-0">1 · Pickup · {pickup?.address}{pickupNumber ? ` · #${pickupNumber}` : ""}</p>
                    {extra.lockedList}
                  </div>
                ) : (
                  mainStop("pickup")
                )}
                {extra.pickupsEditor}
                <div className="my-0.5 border-0 border-t border-dashed border-border" />
                {extra.deliveriesEditor}
                {mainStop("delivery")}
                <div className="flex flex-wrap items-center gap-2">
                  <AddDeliveryButton
                    disabled={extra.full}
                    onClick={() => {
                      extra.addDelivery({ place: delivery, at: deliveryAt, number: deliveryNumber, tz: deliveryTz });
                      setDelivery(null);
                      setDeliveryAt("");
                      setDeliveryNumber("");
                      setDeliveryTz(null);
                    }}
                  />
                  {extra.canPopDelivery && (
                    <button
                      type="button"
                      className="h-8 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        const prev = extra.popDelivery();
                        if (!prev) return;
                        setDelivery(prev.place);
                        setDeliveryAt(prev.at);
                        setDeliveryNumber(prev.number ?? "");
                        setDeliveryTz(prev.tz ?? null);
                      }}
                    >
                      Remove last delivery
                    </button>
                  )}
                {/* No appointment (FCFS): the stop's time is when it opens; late only after it closes. */}
                  <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-ui">
                    {(["pickup", "delivery"] as const).map((k) => {
                      const on = k === "pickup" ? pickupFcfs : deliveryFcfs;
                      const until = k === "pickup" ? pickupUntil : deliveryUntil;
                      const place = zoned(k === "pickup" ? pickup : delivery, k === "pickup" ? pickupTz : deliveryTz);
                      return (
                        <span key={k} className="flex items-center gap-2">
                          <label className="flex cursor-pointer items-center gap-1.5">
                            <input type="checkbox" className="accent-primary" checked={on} onChange={(e) => (k === "pickup" ? setPickupFcfs : setDeliveryFcfs)(e.target.checked)} />
                            <span>
                              {k === "pickup" ? "Pickup" : "Delivery"}: no appointment (FCFS)
                            </span>
                          </label>
                          {on && (
                            <DateTimeButton id={`nl-${k}-close`} className="w-44" value={until} today={todayAt(place)} h24={h24} placeholder="Closes (optional)" onOpen={() => setPicking(`${k}-close`)} onClear={() => (k === "pickup" ? setPickupUntil : setDeliveryUntil)("")} />
                          )}
                        </span>
                      );
                    })}
                  </span>
                </div>
                {/* On the New load page the map beside the form says the distance. */}
                {!inline && <p className="m-0 flex items-center gap-2 border-0 border-t border-dashed border-border pt-2 text-[12px]">
                  <Truck className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  {trip !== null ? (
                    <span>
                      <b>About {u.fmtDist(trip / 1000, 0)}</b> pickup to delivery.
                      {toPickup !== null ? ` ${first} is ${u.fmtDist(toPickup / 1000, 0)} from the pickup now.` : ""}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Type a place or address, then pick it from the list. Your earlier stops show first.</span>
                  )}
                </p>}
              </section>

              {broker && !edit ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="grid content-start gap-1">
                      <Label htmlFor="nl-phone">
                        Driver&apos;s mobile
                      </Label>
                      <PhoneInput id="nl-phone" name="driverPhone" autoComplete="off" onChange={setBPhone} />
                      <DriverLookupNote phone={bPhone} onName={(n) => setBName((cur) => cur || n)} />
                    </div>
                    <div className="grid content-start gap-1">
                      <Label htmlFor="nl-dname">
                        Driver name <span className="font-normal text-muted-foreground">(optional)</span>
                      </Label>
                      <Input id="nl-dname" value={bName} onChange={(e) => setBName(e.target.value)} maxLength={80} />
                    </div>
                    <div className="grid content-start gap-1">
                      <Label htmlFor="nl-carrier">
                        Carrier <span className="font-normal text-muted-foreground">(optional)</span>
                      </Label>
                      <Input id="nl-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} maxLength={120} placeholder="Singh Freight" />
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <PaperworkPicker compact onChange={setPaperwork} />
                    {textBox("the driver", "They agreed to texts about this load.")}
                  </div>
                </>
              ) : edit ? (
                <p className="m-0 flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-ui">
                  {edit.trackingMode === "vehicle" ? <Cpu className="size-4 shrink-0 text-primary" aria-hidden="true" /> : <Smartphone className="size-4 shrink-0 text-primary" aria-hidden="true" />}
                  <span>
                    <b>{driver.name}</b> · {edit.trackingMode === "vehicle" ? `${edit.vehicle?.name ?? "truck"} tracker` : "driver's phone"}. <span className="text-muted-foreground">Change driver gives it to someone else; paperwork is on the load.</span>
                  </span>
                </p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid content-start gap-1">
                      <span className="text-sm font-medium" id="nl-follow">
                        How we follow this load
                      </span>
                      <div role="radiogroup" aria-labelledby="nl-follow" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                        {(
                          [
                            ["vehicle", "Truck tracker", canTracker ? driver.vehicle!.name : "None on this truck", Cpu, !canTracker],
                            ["phone", "Driver's phone", first, Smartphone, false]
                          ] as const
                        ).map(([v, title, sub, Icon, disabled]) => (
                          <button
                            key={v}
                            type="button"
                            role="radio"
                            aria-checked={follow === v}
                            disabled={disabled}
                            onClick={() => setFollow(v)}
                            title={`${title} · ${sub}`}
                            className={cn("flex min-w-0 cursor-pointer items-center gap-2 rounded-md border-0 px-2 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50", follow === v ? "bg-background text-primary shadow-sm" : "bg-transparent text-muted-foreground hover:text-foreground")}
                          >
                            <Icon className="size-4 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 leading-tight">
                              <span className="block whitespace-nowrap text-ui font-semibold">{title}</span>
                              <span className="block truncate text-2xs font-normal text-muted-foreground">{sub}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                      <p className={cn("m-0 text-2xs", noPhone ? "text-danger" : "text-muted-foreground")}>{followHint}</p>
                    </div>
                    <div className="grid content-start gap-1">
                      <Label htmlFor="nl-notes">
                        Note for {first} <span className="font-normal text-muted-foreground">(optional)</span>
                      </Label>
                      <Input id="nl-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Dock 4, call 15 min before" />
                      <PaperworkPicker compact onChange={setPaperwork} />
                    </div>
                  </div>
                  {follow === "phone" && !driver.hasApp && driver.phone && textBox(`${first}`, `${first} agreed to get texts about loads.`)}
                </>
              )}
              {/* Team load: a second driver, equal to the first (both see it in the app and send paperwork). */}
              {teamOpen && <div className="grid items-end gap-2 sm:grid-cols-[auto_1fr_1fr]">
                <span className="pb-2 text-ui font-medium">
                  Team driver <span className="font-normal text-muted-foreground">(optional)</span>
                </span>
                <div className="grid gap-1">
                  <Label htmlFor="nl-co-phone" className="sr-only">
                    Second driver&apos;s mobile
                  </Label>
                  <PhoneInput id="nl-co-phone" name="coDriverPhone" autoComplete="off" defaultValue={edit?.coDriverPhone ?? ""} onChange={setCoPhone} placeholder="Second driver's mobile" />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="nl-co-name" className="sr-only">
                    Second driver&apos;s name
                  </Label>
                  <Input id="nl-co-name" value={coName} onChange={(e) => setCoName(e.target.value)} maxLength={80} placeholder="Second driver's name" disabled={!coPhone.trim()} />
                </div>
              </div>}
            </div>
            {/* The error sits above the buttons so it is never hidden. */}
            {shownError && (
              <p role="alert" className="m-0 mx-5 mb-2 flex items-start gap-1.5 rounded-lg bg-danger-soft px-3 py-2 text-ui text-danger">
                <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {shownError}
              </p>
            )}

            <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
              <span className="flex min-w-0 items-center gap-1.5 text-ui text-muted-foreground">
                <Package className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="truncate">{edit ? `${first} sees the changes in the app.` : broker ? "The driver gets a request in the app and taps Accept." : driver.hasApp ? `Shows in ${first}'s app right away.` : follow === "vehicle" ? "Tracking starts on the truck's tracker." : `${first} doesn't have the app yet.`}</span>
              </span>
              <span className="flex-1" />
              {!teamOpen && (
                <button type="button" onClick={() => setTeamOpen(true)} className="h-9 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-ui font-semibold text-primary hover:underline">
                  + Team driver
                </button>
              )}
              {edit && (
                <Link href={inline ? `/loads/${edit.id}/edit?full=1` : `/loads/${edit.id}/edit`} className="text-ui font-semibold text-primary no-underline hover:underline">
                  {inline ? "All fields" : "Full page & documents"}
                </Link>
              )}
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                <Package aria-hidden="true" /> {edit ? "Save load" : broker ? "Create & send" : "Create & assign"}
              </Button>
            </footer>
          </form>

          {/* Extra stops are numbered from 0, so test for null, not for a truthy value. */}
          {picking !== null && (
            <DateTimePopup
              title={pickedStop ? `${pickedStop.kind === "pickup" ? "Pickup" : "Delivery"} appointment (${zone})` : closing ? `${mainKey === "pickup" ? "Pickup" : "Delivery"} closes (${zone})` : (mainKey === "pickup" ? pickupFcfs : deliveryFcfs) ? `${mainKey === "pickup" ? "Pickup" : "Delivery"} opens (${zone})` : picking === "pickup" ? `Pickup time (${zone})` : `Delivery appointment (${zone})`}
              value={atForTime}
              today={today}
              zone={zone}
              zonePick={{
                auto: stopZone(rawForTime, t.timeZone),
                chosen: tzForTime,
                viewer: t.timeZone,
                onChange: (tz) => (pickedStop ? extra.setZone(pickedStop.id, tz) : mainKey === "pickup" ? setPickupTz(tz) : setDeliveryTz(tz))
              }}
              h24={h24}
              minDay={edit ? undefined : today}
              defaultTime={closing ? "17:00" : (pickedStop ? pickedStop.kind : mainKey) === "pickup" ? "08:00" : "14:00"}
              onCancel={() => setPicking(null)}
              onApply={(v) => {
                if (pickedStop) extra.setTime(pickedStop.id, v);
                else if (picking === "pickup-close") setPickupUntil(v);
                else if (picking === "delivery-close") setDeliveryUntil(v);
                else (picking === "pickup" ? setPickupAt : setDeliveryAt)(v);
                setPicking(null);
              }}
            />
          )}
    </>
  );
  if (inline) return <section aria-label={broker ? "New load" : `New load for ${driver.name}`} className="relative flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm">{body}</section>;
  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <DialogOverlay />
        <D.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => picking !== null && e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-[880px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop focus:outline-none data-[state=open]:animate-in data-[state=open]:zoom-in-95"
        >
          {body}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
