"use client";
/**
 * Quick new load for one of your own drivers (A09): one 960 px dialog, no scrolling on a
 * 1366×768 laptop. Where on the left (pickup, delivery, times), extras on the right (how we
 * follow the load, paperwork, a note). The same dialog opens from Drivers, the live map's
 * driver panel and the vehicle page, prefilled with that driver and truck.
 */
import { haversineMeters } from "@rio-gps/core/geo";
import { LOAD_RADIUS_DEFAULT_M } from "@rio-gps/core/loads";
import { toWallTime, wallTimeToUtc } from "@rio-gps/core/timezones";
import type { LoadSummaryDto } from "@/lib/loads";
import * as D from "@radix-ui/react-dialog";
import { Check, Cpu, Info, MapPin, Package, Search, Smartphone, Truck, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { GeocodeResult } from "@/lib/geocode";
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

interface Place {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

function PlaceField({ id, label, value, onChange, invalid }: { id: string; label: string; value: Place | null; onChange: (p: Place | null) => void; invalid?: boolean }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function find() {
    const s = q.trim();
    if (s.length < 3) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ results: GeocodeResult[] }>(`/api/geocode?q=${encodeURIComponent(s)}`);
      if (r.results.length === 1) pick(r.results[0]!);
      else setResults(r.results);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function pick(r: GeocodeResult) {
    onChange({ name: r.name ?? "", address: r.label, latitude: r.latitude, longitude: r.longitude });
    setResults(null);
    setQ("");
  }
  return (
    <div className="relative grid min-w-0 gap-1">
      <label htmlFor={id} className="text-[13px] font-semibold">
        {label}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id={id}
          value={q || (value ? value.name || value.address : "")}
          onChange={(e) => {
            setQ(e.target.value);
            if (value) onChange(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void find();
            }
          }}
          onBlur={() => q.trim().length >= 3 && !value && void find()}
          placeholder="Place, street and city, or 43.65, -79.38"
          aria-invalid={invalid || undefined}
          className="pl-9 pr-16"
          autoComplete="off"
        />
        <button type="button" onClick={() => void find()} disabled={busy || q.trim().length < 3} className="absolute right-1.5 top-1/2 h-7 -translate-y-1/2 cursor-pointer rounded-md border-0 bg-primary-soft px-2 text-xs font-semibold text-primary disabled:cursor-default disabled:opacity-50">
          {busy ? "…" : "Find"}
        </button>
      </div>
      {value ? (
        <p className="m-0 flex items-start gap-1 text-[11.5px] text-muted-foreground">
          <Check className="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />
          <span className="line-clamp-2">{value.address}</span>
        </p>
      ) : err ? (
        <p className="m-0 text-[11.5px] text-danger">{err}</p>
      ) : (
        <p className="m-0 text-[11.5px] text-muted-foreground">Press Enter to search.</p>
      )}
      {results && (
        <ul className="absolute left-0 right-0 top-[60px] z-10 m-0 max-h-56 list-none overflow-auto rounded-lg border border-border bg-background p-1 shadow-pop" aria-label={`${label} results`}>
          {results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No match. Add the city, or type coordinates.</li>}
          {results.map((r) => (
            <li key={`${r.latitude},${r.longitude},${r.name ?? ""}`}>
              <button type="button" onClick={() => pick(r)} className="flex w-full cursor-pointer items-start gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-sm hover:bg-muted">
                <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  {r.name && <span className="block font-medium">{r.name}</span>}
                  <span className={cn("block truncate", r.name && "text-xs text-muted-foreground")}>{r.label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * `driver` for a new load; `edit` to change an existing load's reference, stops and times in the
 * same dialog (A09L "Edit load"). How a load is followed is not changed here (Change driver does).
 */
export function NewLoadDialog({ driver: givenDriver, edit, broker, onClose, onCreated }: { driver?: NewLoadDriver; edit?: LoadSummaryDto; /** Broker plans (A38B): any carrier's driver, found by mobile number. */ broker?: { orgName: string }; onClose: () => void; onCreated?: (load: { id: string; reference: string }) => void }) {
  const t = useTime();
  const u = useUnits();
  const driver: NewLoadDriver = givenDriver ?? { id: "", name: edit?.driverName ?? "No driver yet", phone: edit?.driverPhone ?? null, vehicle: edit?.vehicle ?? null, hasTracker: edit?.trackingMode === "vehicle", hasApp: true };
  const first = driver.name.split(" ")[0] ?? driver.name;
  const placeOf = (s: LoadSummaryDto["pickup"]): Place => ({ name: s.name ?? "", address: s.address, latitude: s.latitude, longitude: s.longitude });
  const [reference, setReference] = useState(edit?.reference ?? "");
  const [pickup, setPickup] = useState<Place | null>(edit ? placeOf(edit.pickup) : null);
  const [delivery, setDelivery] = useState<Place | null>(edit ? placeOf(edit.delivery) : null);
  const [pickupAt, setPickupAt] = useState(edit?.pickup.appointmentAt ? toWallTime(edit.pickup.appointmentAt, t.timeZone) : "");
  const [deliveryAt, setDeliveryAt] = useState(edit?.delivery.appointmentAt ? toWallTime(edit.delivery.appointmentAt, t.timeZone) : "");
  const canTracker = Boolean(driver.vehicle && driver.hasTracker);
  const [follow, setFollow] = useState<"vehicle" | "phone">(edit ? edit.trackingMode : canTracker ? "vehicle" : "phone");
  const [paperwork, setPaperwork] = useState<{ key: string; mode: "off" | "optional" | "required" }[]>([]);
  const [notes, setNotes] = useState("");
  const [text, setText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [carrier, setCarrier] = useState("");
  const [customer, setCustomer] = useState(edit?.customerName ?? "");
  const [bPhone, setBPhone] = useState("");
  const [bName, setBName] = useState("");

  const trip = pickup && delivery ? haversineMeters([pickup.longitude, pickup.latitude], [delivery.longitude, delivery.latitude]) : null;
  const toPickup = pickup && driver.position ? haversineMeters([driver.position.longitude, driver.position.latitude], [pickup.longitude, pickup.latitude]) : null;
  const noPhone = !edit && !broker && follow === "phone" && !driver.phone;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (broker && !edit && !bPhone.trim()) {
      setError("Enter the driver's mobile number. They get the load in the RIO GPS app.");
      return;
    }
    if (!reference.trim() || !pickup || !delivery || noPhone) {
      setError(!reference.trim() ? "Enter the load number." : !pickup || !delivery ? "Find the pickup and the delivery." : `Add ${first}'s mobile number first, or follow the truck's tracker.`);
      return;
    }
    const stop = (p: Place, at: string) => ({ name: p.name || null, address: p.address, latitude: p.latitude, longitude: p.longitude, radiusM: LOAD_RADIUS_DEFAULT_M, appointmentAt: at ? wallTimeToUtc(at, t.timeZone).toISOString() : null });
    setBusy(true);
    setError(null);
    if (edit) {
      try {
        await api(`/api/loads/${edit.id}`, { method: "PATCH", json: { customerName: customer.trim() || null, reference: reference.trim(), pickup: { ...stop(pickup, pickupAt), radiusM: edit.pickup.radiusM }, delivery: { ...stop(delivery, deliveryAt), radiusM: edit.delivery.radiusM } } });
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
          trackingMode: broker ? "phone" : follow,
          customerName: customer.trim() || null,
          ...(follow === "vehicle" ? { vehicleId: driver.vehicle!.id } : {}),
          notes: notes.trim() || null,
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

  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[#0a1838]/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <D.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[min(640px,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-[960px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop focus:outline-none data-[state=open]:animate-in data-[state=open]:zoom-in-95"
        >
          <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
            <header className="flex items-center gap-3 border-b border-border px-5 py-3.5">
              {broker && !edit ? (
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white" aria-hidden="true">
                  <Package className="size-5" />
                </span>
              ) : (
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#c2410c,#9a3412)] text-sm font-bold text-white" aria-hidden="true">
                {driver.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((w) => w[0]?.toUpperCase())
                  .join("")}
              </span>
              )}
              <div className="min-w-0 flex-1">
                <D.Title className="m-0 text-lg font-bold text-[#0a2463] dark:text-foreground">{edit ? `Edit load ${edit.reference}` : broker ? "New load" : `New load for ${driver.name}`}</D.Title>
                <p className="m-0 truncate text-xs text-muted-foreground">{broker && !edit ? `${broker.orgName} · it shows on the map as soon as the driver accepts` : [driver.vehicle?.name ?? "No truck", driver.status].filter(Boolean).join(" · ")}</p>
              </div>
              <label htmlFor="nl-ref" className="text-[13px] font-semibold">
                Load #
              </label>
              <Input id="nl-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={40} placeholder="L-2062" className="w-36" aria-invalid={(tried && !reference.trim()) || undefined} autoFocus />
              <D.Close aria-label="Close" className="grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-muted">
                <X className="size-4" aria-hidden="true" />
              </D.Close>
            </header>

            <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              {/* Where: pickup, delivery and times. */}
              <div className="grid content-start gap-3 border-border px-5 py-4 md:border-r">
                {(
                  [
                    ["pickup", "Pickup", "#15803d", pickup, setPickup, pickupAt, setPickupAt, "Pickup time"],
                    ["delivery", "Delivery", "#b91c1c", delivery, setDelivery, deliveryAt, setDeliveryAt, "Appointment"]
                  ] as const
                ).map(([key, title, color, place, setPlace, at, setAt, atLabel], i) => (
                  <fieldset key={key} className="relative m-0 grid grid-cols-[22px_minmax(0,1fr)] gap-x-2 border-0 p-0">
                    <span aria-hidden="true" className="mt-0.5 size-4 rounded-full border-[3px] bg-background" style={{ borderColor: color }} />
                    {i === 0 && <span aria-hidden="true" className="absolute left-[7.5px] top-6 h-[calc(100%-4px)] border-l border-dashed border-muted-foreground/40" />}
                    <legend className="sr-only">{title}</legend>
                    <div className="grid gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color }}>
                        {title}
                      </span>
                      <div className="grid gap-3">
                        <PlaceField id={`nl-${key}`} label="Place or address" value={place} onChange={setPlace} invalid={tried && !place} />
                        <div className="grid content-start gap-1">
                          <label htmlFor={`nl-${key}-at`} className="text-[13px] font-semibold">
                            {atLabel} <span className="font-normal text-muted-foreground">({t.abbr()})</span>
                          </label>
                          <Input id={`nl-${key}-at`} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="w-full min-w-0 max-w-[240px] px-2 text-[13px]" />
                          <p className="m-0 text-[11.5px] text-muted-foreground">Optional · for on time / late</p>
                        </div>
                      </div>
                    </div>
                  </fieldset>
                ))}
                <p className="m-0 flex items-start gap-2 rounded-lg bg-primary-soft/50 px-3 py-2.5 text-[12.5px]">
                  <Truck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                  {trip !== null ? (
                    <span>
                      <b>About {u.fmtDist((trip * 1.2) / 1000, 0)}</b> pickup to delivery.
                      {toPickup !== null ? ` ${first} is ${u.fmtDist(toPickup / 1000, 0)} from the pickup now.` : ""}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Find the pickup and delivery to see the distance{driver.position ? ` and how far ${first} is` : ""}.</span>
                  )}
                </p>
              </div>

              {/* Extras: how we follow it, paperwork, note. */}
              <div className="grid content-start gap-3.5 bg-canvas/40 px-5 py-4">
                <div className="grid gap-1">
                  <label htmlFor="nl-customer" className="text-[13px] font-semibold">
                    Customer · their ref <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Input id="nl-customer" value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={120} placeholder="Metro Foods · PO 88213" />
                </div>
                {broker && !edit ? (
                  <>
                    <div className="grid gap-1">
                      <label htmlFor="nl-carrier" className="text-[13px] font-semibold">
                        Carrier
                      </label>
                      <Input id="nl-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} maxLength={120} placeholder="Singh Freight" />
                    </div>
                    <div className="grid gap-1">
                      <label htmlFor="nl-phone" className="text-[13px] font-semibold">
                        Driver&apos;s mobile
                      </label>
                      <PhoneInput id="nl-phone" name="driverPhone" autoComplete="off" onChange={setBPhone} />
                      <DriverLookupNote phone={bPhone} onName={(n) => setBName((cur) => cur || n)} />
                    </div>
                    <div className="grid gap-1">
                      <label htmlFor="nl-dname" className="text-[13px] font-semibold">
                        Driver name <span className="font-normal text-muted-foreground">(optional)</span>
                      </label>
                      <Input id="nl-dname" value={bName} onChange={(e) => setBName(e.target.value)} maxLength={80} />
                    </div>
                    <p className="m-0 flex items-start gap-1.5 text-[11.5px] text-muted-foreground">
                      <Smartphone className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      The load follows the driver&apos;s RIO GPS app from pickup until delivery, only while the load is open.
                    </p>
                    <PaperworkPicker onChange={setPaperwork} />
                    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-background p-2.5 text-[12.5px]">
                      <input type="checkbox" checked={text} onChange={(e) => setText(e.target.checked)} className="mt-0.5 accent-primary" />
                      <span>
                        Also text the driver the link. <span className="text-muted-foreground">They agreed to get texts about this load.</span>
                      </span>
                    </label>
                  </>
                ) : edit ? (
                  <div className="grid gap-2 text-[12.5px]">
                    <p className="m-0 flex items-center gap-2">
                      {edit.trackingMode === "vehicle" ? <Cpu className="size-4 text-primary" aria-hidden="true" /> : <Smartphone className="size-4 text-primary" aria-hidden="true" />}
                      <span>
                        <b>{driver.name}</b> · {edit.trackingMode === "vehicle" ? `${edit.vehicle?.name ?? "truck"} tracker` : "driver's phone"}
                      </span>
                    </p>
                    <p className="m-0 text-muted-foreground">To give this load to someone else, use Change driver. Paperwork is on the load&apos;s Paperwork popup.</p>
                  </div>
                ) : (
                <>
                <div className="grid gap-1.5">
                  <span className="text-[13px] font-semibold">How we follow this load</span>
                  <div role="radiogroup" aria-label="How we follow this load" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                    {(
                      [
                        ["vehicle", canTracker ? `${driver.vehicle!.name} tracker` : "Truck tracker", Cpu, !canTracker],
                        ["phone", `${first}'s phone`, Smartphone, false]
                      ] as const
                    ).map(([v, label, Icon, disabled]) => (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={follow === v}
                        disabled={disabled}
                        onClick={() => setFollow(v)}
                        className={cn("inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 truncate rounded-md border-0 px-2 text-[12.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50", follow === v ? "bg-background text-primary shadow-sm" : "bg-transparent text-muted-foreground hover:text-foreground")}
                      >
                        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </button>
                    ))}
                  </div>
                  <p className={cn("m-0 mt-0.5 text-[11.5px]", noPhone ? "text-danger" : "text-muted-foreground")}>
                    {follow === "vehicle" ? "The phone is the backup if the tracker goes quiet." : noPhone ? `${first} has no mobile number yet. Add it on the driver's profile.` : canTracker ? "Use the phone for a rental or a truck without a tracker." : `${driver.vehicle ? `${driver.vehicle.name} has no tracker, so` : "No truck yet, so"} the load follows ${first}'s phone.`}
                  </p>
                </div>

                <PaperworkPicker onChange={setPaperwork} />

                <div className="grid gap-1">
                  <label htmlFor="nl-notes" className="text-[13px] font-semibold">
                    Note for {first} <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Textarea id="nl-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Dock 4, call 15 min before arrival" />
                </div>

                </>
                )}
                {!edit && !broker && follow === "phone" && !driver.hasApp && driver.phone && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-background p-2.5 text-[12.5px]">
                    <input type="checkbox" checked={text} onChange={(e) => setText(e.target.checked)} className="mt-0.5 accent-primary" />
                    <span>
                      Text {first} the link now. <span className="text-muted-foreground">{first} agreed to get texts about loads.</span>
                    </span>
                  </label>
                )}
              </div>
            </div>
            {/* The error sits above the buttons so it is never hidden in a scrolled column. */}
            {error && (
              <p role="alert" className="m-0 mx-5 mt-2 flex items-start gap-1.5 rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
                <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {error}
              </p>
            )}

            <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
              <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                <Package className="size-4 text-primary" aria-hidden="true" />
                {edit ? `${first} sees the changes in the app.` : broker ? "The driver gets a request in the app and taps Accept." : driver.hasApp ? `Shows in ${first}'s app right away.` : follow === "vehicle" ? "Tracking starts on the truck's tracker." : `${first} doesn't have the app yet.`}
              </span>
              <Link href={edit ? `/loads/${edit.id}/edit` : broker ? "/loads/new" : `/loads/new?driver=${driver.id}`} className="ml-auto text-sm font-semibold text-primary no-underline hover:underline">
                More details
              </Link>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                <Package aria-hidden="true" /> {edit ? "Save load" : broker ? "Create & send to driver" : "Create & assign"}
              </Button>
            </footer>
          </form>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
