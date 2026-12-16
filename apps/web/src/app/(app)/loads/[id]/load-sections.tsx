"use client";
/**
 * The parts of the load page (A03): the summary strip, the stops list, driver & carrier, the
 * timeline and the details card. Each one is a full card with room to read; load-detail.tsx lays
 * them out and owns the actions.
 */
import { stopAtIndex } from "@rio-gps/core/appointments";
import { formatLoadDistance, isLoadEnded } from "@rio-gps/core/loads";
import { etaStop, stopTime, viewerTime } from "@rio-gps/core/stop-time";
import type { TimeFormat } from "@rio-gps/core/timezones";
import { Check, CircleDot, Cpu, Flag, History, Info, MapPin, Phone, Route, Smartphone, Users, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/app/local-time";
import { StopWhen } from "@/components/app/stop-when";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { ink } from "@/lib/ink";
import { initials, lastSeenBy, loadNextStop, loadStopRows, type LoadStopRow } from "@/lib/load-detail-model";
import { isLoadLate, loadEventText, shortPlace } from "@/lib/load-meta";
import type { LoadDetailDto } from "@/lib/loads";
import { townText } from "@/lib/town-text";
import { progress } from "../load-popups";
import { fmtMinutes } from "../loads-view";

const STOP_COLOR = { pickup: "var(--color-stop-pickup)", delivery: "var(--color-stop-delivery)" } as const;

/**
 * "PICKUP" in green or "DELIVERY" in red, always with the word and its own shape (a ring for a
 * pickup, a flag for a delivery), so the two are told apart without relying on colour.
 */
export function StopKindTag({ kind, children, className }: { kind: "pickup" | "delivery"; children?: ReactNode; className?: string }) {
  const Icon = kind === "pickup" ? CircleDot : Flag;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-2xs font-bold uppercase tracking-wide", className)} style={{ color: ink(STOP_COLOR[kind]) }}>
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      {children ?? (kind === "pickup" ? "Pickup" : "Delivery")}
    </span>
  );
}

/** A card title with its small icon tile, the same on every section of the page. */
export function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <CardTitle className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0">{children}</span>
    </CardTitle>
  );
}

// ---------- summary strip ----------

function StripCell({ label, children, sub, className }: { label: string; children: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 content-start gap-1 px-4 py-3.5 sm:px-5", className)}>
      <span className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
      <div className="min-w-0 text-base font-semibold leading-snug text-navy [overflow-wrap:anywhere] dark:text-foreground">{children}</div>
      {sub && <div className="min-w-0 text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{sub}</div>}
    </div>
  );
}

/** At a glance: how far along, the ETA, the next stop, and when and by what it was last seen. */
export function LoadSummaryStrip({ load }: { load: LoadDetailDto }) {
  const t = useTime();
  const u = useUnits();
  const p = progress(load);
  const ended = isLoadEnded(load.status);
  const delivered = load.status === "delivered";
  const waiting = load.status === "invited" || Boolean(load.startsLater);
  const late = isLoadLate(load);
  const pct = Math.round(delivered ? 100 : p.pct);
  const bar = late ? "var(--color-status-stopped)" : delivered ? "var(--color-status-moving)" : "var(--color-status-progress)";
  // Before the driver accepts there is no "next" stop yet: the first pickup is where it will start.
  const next = loadNextStop(load) ?? (waiting && !ended ? { ...loadStopRows(load)[0]!, at: false } : null);
  const total = u.fmtDist(p.total / 1000, 0);
  const trip = formatLoadDistance(load.distance, u.system) ?? total;

  return (
    <Card aria-label="Load summary" role="group" className="mb-4 grid divide-y divide-border overflow-hidden sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))] lg:divide-x">
      <StripCell label="Progress" className="sm:col-span-2 sm:border-b sm:border-border lg:col-span-1 lg:border-b-0">
        {waiting || (ended && !delivered) ? (
          <>
            <span className="block">{load.status === "cancelled" ? "Cancelled" : load.status === "declined" ? "Driver declined" : load.startsLater ? "Starts later" : "Not started"}</span>
            <span className="block text-xs font-normal text-muted-foreground">{ended ? `${trip} trip` : load.startsLater ? `${trip} trip · starts after the driver's current load` : `${trip} trip · starts when the driver accepts`}</span>
          </>
        ) : (
          <>
            <span className="flex items-baseline justify-between gap-3">
              <span className="tabular-nums">{pct}%</span>
              <span className="text-xs font-normal tabular-nums text-muted-foreground">
                {delivered ? `${total} · delivered` : `${u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")} of ${total} done · ${u.fmtDist(p.left / 1000, 0)} left`}
              </span>
            </span>
            <span className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
              <CircleDot className="size-3.5" style={{ color: ink(STOP_COLOR.pickup) }} aria-hidden="true" />
              <span className="relative block h-2 rounded-full bg-muted" role="img" aria-label={`${pct}% of the way from pickup to delivery`}>
                <span className="block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${pct}%`, background: bar }} />
                <span aria-hidden="true" className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-background shadow-sm" style={{ left: `clamp(7px, ${pct}%, calc(100% - 7px))`, borderColor: bar }} />
              </span>
              <Flag className="size-3.5" style={{ color: ink(STOP_COLOR.delivery) }} aria-hidden="true" />
            </span>
          </>
        )}
      </StripCell>

      {delivered ? (
        <StripCell label="Delivered" sub={load.delivered ? <span className={load.delivered.late ? "font-semibold text-danger" : "font-semibold text-success"}>{load.delivered.late ? `${fmtMinutes(load.delivered.lateByMinutes)} late` : "On time"}</span> : "No delivery appointment"}>
          <span suppressHydrationWarning>{load.endedAt ? stopTime(load.delivery, load.deliveryArrivedAt ?? load.endedAt, t.timeFormat, true) : "—"}</span>
        </StripCell>
      ) : (
        <StripCell
          label={load.eta?.target === "pickup" ? "ETA to pickup" : "ETA"}
          sub={
            load.eta ? (
              <span title="An estimate from distance and average truck speed.">
                {load.eta.lateByMinutes === null ? "No appointment to compare with" : load.eta.late ? <b className="font-semibold text-danger">About {fmtMinutes(load.eta.lateByMinutes)} late</b> : <b className="font-semibold text-success">On time</b>}
              </span>
            ) : ended ? (
              "Tracking has stopped"
            ) : waiting ? (
              "Shown once the load is moving"
            ) : load.status === "at_pickup" || load.status === "at_delivery" ? (
              "At the stop now"
            ) : late ? (
              <b className="font-semibold text-danger">Late for the appointment</b>
            ) : (
              "No fresh location to estimate from"
            )
          }
        >
          <span className={cn("tabular-nums", load.eta?.late && "text-danger")} suppressHydrationWarning>
            {load.eta ? stopTime(etaStop(load), load.eta.at, t.timeFormat, true) : "—"}
          </span>
        </StripCell>
      )}

      {next ? (
        <StripCell label={next.at ? "At this stop now" : waiting ? "First stop" : "Next stop"} sub={
            <>
              {next.number && <span className="block">Stop {next.number} of {load.intermediateStops.length + 2}</span>}
              {next.stop.appointmentAt ? <StopWhen place={next.stop} at={next.stop.appointmentAt} prefix="Appt" short /> : "No appointment"}
            </>
          }>
          <StopKindTag kind={next.kind} className="mr-1.5 align-middle">
            {next.title}
          </StopKindTag>
          <span className="align-middle">{shortPlace(next.stop.name, next.stop.address)}</span>
        </StripCell>
      ) : (
        <StripCell label="Delivery appointment" sub={<StopKindTag kind="delivery">{shortPlace(load.delivery.name, load.delivery.address)}</StopKindTag>}>
          {load.delivery.appointmentAt ? <StopWhen place={load.delivery} at={load.delivery.appointmentAt} short /> : "No appointment"}
        </StripCell>
      )}

      <StripCell
        label={ended || waiting ? "Tracked by" : "Last seen"}
        sub={
          ended ? (
            "Tracking has stopped"
          ) : waiting ? (
            load.startsLater ? "Starts after the driver's current load" : "Starts when the driver accepts"
          ) : (
            <>
              <span className="flex min-w-0 items-center gap-1">
                {load.trackingMode === "vehicle" ? <Cpu className="size-3 shrink-0" aria-hidden="true" /> : <Smartphone className="size-3 shrink-0" aria-hidden="true" />}
                <span className="min-w-0">by {lastSeenBy(load)}</span>
              </span>
              {load.near && load.lastPosition && (
                <span className="flex min-w-0 items-center gap-1">
                  <MapPin className="size-3 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">{townText(load.near, u.system === "metric" ? "km" : "mi")}</span>
                </span>
              )}
            </>
          )
        }
      >
        {ended || waiting ? lastSeenBy(load) : load.lastPosition ? <RelativeTime iso={load.lastPosition.at} /> : "No location yet"}
      </StripCell>
    </Card>
  );
}

// ---------- stops ----------

const STATE_WORD: Record<LoadStopRow["state"], { text: string; cls: string } | null> = {
  done: { text: "Done", cls: "bg-success-soft text-success" },
  here: { text: "Here now", cls: "bg-primary-soft text-primary" },
  next: { text: "Next", cls: "bg-info-soft text-info" },
  later: null
};

function StopRow({ row, last, late }: { row: LoadStopRow; last: boolean; late: boolean }) {
  const t = useTime();
  const { stop } = row;
  const color = STOP_COLOR[row.kind];
  const name = shortPlace(stop.name, stop.address);
  const yours = stop.appointmentAt ? viewerTime(stop, stop.appointmentAt, t.timeZone, t.timeFormat) : null;
  const word = row.state === "next" && late ? { text: "Late", cls: "bg-danger-soft text-danger" } : STATE_WORD[row.state];
  return (
    <li className="relative grid grid-cols-[28px_minmax(0,1fr)] gap-x-3">
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-[13px] top-8 border-l-2 border-dashed border-border" />}
      <span aria-hidden="true" className="relative mt-0.5 grid size-7 place-items-center rounded-full border-2 bg-background text-xs font-bold tabular-nums" style={{ borderColor: color, color: ink(color) }}>
        {row.state === "done" ? <Check className="size-3.5" /> : (row.number ?? (row.kind === "pickup" ? <CircleDot className="size-3.5" /> : <Flag className="size-3.5" />))}
      </span>
      <div className={cn("min-w-0", !last && "pb-5")}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {/* The last stop of a multi-stop load reads "Final delivery"; its number is in the marker. */}
          <StopKindTag kind={row.kind}>{row.number && row.title !== "Final delivery" ? `${row.number} · ${row.title}` : row.title}</StopKindTag>
          {word && <span className={cn("rounded-full px-1.5 py-px text-2xs font-semibold", word.cls)}>{word.text}</span>}
        </div>
        <p className="m-0 mt-0.5 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{name}</p>
        {name !== stop.address && <p className="m-0 text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{stop.address}</p>}
        <dl className="m-0 mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-snug">
          <dt className="text-muted-foreground">{stop.fcfs ? "Open" : "Appointment"}</dt>
          <dd className="m-0 font-medium tabular-nums" suppressHydrationWarning>
            {stop.appointmentAt ? (
              <>
                {stopTime(stop, stop.appointmentAt, t.timeFormat)}
                {stop.fcfs && <span className="font-normal text-muted-foreground"> · first come, first served</span>}
                {yours && !row.arrivedAt && <span className="block text-2xs font-normal text-muted-foreground">{yours}</span>}
              </>
            ) : (
              <span className="font-normal text-muted-foreground">No appointment</span>
            )}
          </dd>
          {row.arrivedAt && (
            <>
              <dt className="text-muted-foreground">Arrived</dt>
              <dd className="m-0 font-medium tabular-nums text-success" suppressHydrationWarning>{stopTime(stop, row.arrivedAt, t.timeFormat, true)}</dd>
            </>
          )}
          {row.departedAt && (
            <>
              <dt className="text-muted-foreground">Left</dt>
              <dd className="m-0 font-medium tabular-nums text-success" suppressHydrationWarning>{stopTime(stop, row.departedAt, t.timeFormat, true)}</dd>
            </>
          )}
          {row.reference && (
            <>
              <dt className="text-muted-foreground">{row.referenceLabel}</dt>
              <dd className="m-0 font-semibold [overflow-wrap:anywhere]">{row.reference}</dd>
            </>
          )}
        </dl>
      </div>
    </li>
  );
}

/** Pickup, extra stops and delivery in trip order: appointment, arrived and left times, the dock's numbers. */
export function LoadStopsCard({ load, className }: { load: LoadDetailDto; className?: string }) {
  const rows = loadStopRows(load);
  const late = isLoadLate(load);
  return (
    <Card id="stops" className={cn("min-w-0 scroll-mt-4", className)}>
      <CardHeader className="items-center">
        <SectionTitle icon={Route}>Stops</SectionTitle>
        <span className="text-xs text-muted-foreground">{rows.length} stops</span>
      </CardHeader>
      <CardContent>
        <ol className="m-0 grid list-none p-0">
          {rows.map((r, i) => (
            <StopRow key={r.index} row={r} last={i === rows.length - 1} late={late} />
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

// ---------- driver & carrier ----------

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0 text-sm font-medium leading-snug [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

const tel = (phone: string) => `tel:${phone.replace(/[^+\d]/g, "")}`;

/** Who hauls it and how to reach them: call the driver, change the driver or truck. */
export function LoadDriverCard({ load, onChangeDriver, className }: { load: LoadDetailDto; /** Carriers who can change loads, while the load is open. */ onChangeDriver?: () => void; className?: string }) {
  const hasDriver = Boolean(load.driverName || load.driverPhone);
  return (
    <Card id="driver" className={cn("min-w-0 scroll-mt-4", className)}>
      <CardHeader className="items-center">
        <SectionTitle icon={Users}>Driver &amp; carrier</SectionTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className={cn("grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold", hasDriver ? "bg-navy text-white dark:bg-primary" : "border border-dashed border-muted-foreground/50 text-muted-foreground")} aria-hidden="true">
            {hasDriver ? initials(load.driverName) : <Users className="size-4" />}
          </span>
          <span className="min-w-0 flex-1 basis-40 leading-snug">
            <b className="block text-base font-semibold [overflow-wrap:anywhere]">{load.driverName ?? (load.driverPhone ? "Driver" : "No driver yet")}</b>
            {load.driverPhone && <span className="block text-sm tabular-nums text-muted-foreground">{load.driverPhone}</span>}
          </span>
          <span className="flex flex-wrap gap-2">
            {load.driverPhone && (
              <Button asChild variant="secondary" size="sm">
                <a href={tel(load.driverPhone)} aria-label={`Call ${load.driverName ?? "the driver"} at ${load.driverPhone}`}>
                  <Phone aria-hidden="true" /> Call
                </a>
              </Button>
            )}
            {onChangeDriver && (
              <Button variant="secondary" size="sm" onClick={onChangeDriver}>
                <Users aria-hidden="true" /> {hasDriver || load.vehicle ? "Change driver" : "Assign driver"}
              </Button>
            )}
          </span>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3">
          <Fact label="Tracked by">
            <span className="flex min-w-0 items-center gap-1.5">
              {load.trackingMode === "vehicle" ? <Cpu className="size-3.5 shrink-0 text-primary" aria-hidden="true" /> : <Smartphone className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
              <span className="min-w-0">{lastSeenBy(load)}</span>
            </span>
          </Fact>
          {load.vehicle && <Fact label="Truck">{load.vehicle.name}</Fact>}
          {load.coDriverPhone && (
            <Fact label="Second driver (team)">
              {load.coDriverName ?? "Driver"} ·{" "}
              <a href={tel(load.coDriverPhone)} className="tabular-nums text-primary no-underline hover:underline">
                {load.coDriverPhone}
              </a>
            </Fact>
          )}
          {load.carrierName && <Fact label="Carrier">{load.carrierName}</Fact>}
          {load.customerName && <Fact label="Customer">{load.customerName}</Fact>}
        </dl>
      </CardContent>
    </Card>
  );
}

// ---------- timeline ----------

/** Arrived / left / delivered: in that stop's own zone ("Today · 10:42 AM EST"); null for other events. */
function eventWhen(load: LoadDetailDto, e: LoadDetailDto["events"][number], format: TimeFormat): string | null {
  const m = /^(arrived|departed)_(pickup|delivery)$|^delivered$/.exec(e.type);
  if (!m) return null;
  const extra = load.intermediateStops.length;
  const index = typeof e.stopIndex === "number" ? e.stopIndex : m[2] === "pickup" ? 0 : extra + 1;
  const stop = stopAtIndex(load, e.type === "delivered" ? extra + 1 : index)?.stop ?? (m[2] === "pickup" ? load.pickup : load.delivery);
  return stopTime(stop, e.at, format);
}

const EVENT_DOT: Record<string, string> = {
  arrived_pickup: STOP_COLOR.pickup,
  departed_pickup: STOP_COLOR.pickup,
  arrived_delivery: STOP_COLOR.delivery,
  departed_delivery: STOP_COLOR.delivery,
  delivered: "var(--color-status-moving)",
  cancelled: "var(--color-status-offline)",
  declined: "var(--color-status-stopped)",
  sharing_stopped: "var(--color-status-idle)"
};

/** Everything that happened to the load, newest first, with who set it when it was set by hand. */
export function LoadTimelineCard({ load, className }: { load: LoadDetailDto; className?: string }) {
  const t = useTime();
  const events = [...load.events].reverse();
  return (
    <Card id="timeline" className={cn("min-w-0 scroll-mt-4", className)}>
      <CardHeader className="items-center">
        <SectionTitle icon={History}>Timeline</SectionTitle>
        <span className="text-xs text-muted-foreground">
          {events.length} event{events.length === 1 ? "" : "s"} · newest first
        </span>
      </CardHeader>
      <CardContent>
        {events.length === 0 && <p className="m-0 text-sm text-muted-foreground">Nothing has happened on this load yet.</p>}
        <ol className="m-0 grid list-none p-0">
          {events.map((e, i) => {
            const text = loadEventText(e);
            const dot = EVENT_DOT[e.type] ?? "var(--color-status-progress)";
            return (
              <li key={`${e.type}-${e.at}-${i}`} className="relative grid grid-cols-[12px_minmax(0,1fr)] gap-x-3">
                {i < events.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[5px] top-4 w-0.5 bg-border" />}
                <span aria-hidden="true" className="relative mt-1.5 size-3 rounded-full border-2 border-background shadow-[0_0_0_1px_var(--color-border)]" style={{ background: dot }} />
                <div className={cn("flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5", i < events.length - 1 && "pb-4")}>
                  <span className="min-w-0 text-sm leading-snug">
                    <span className="font-semibold [overflow-wrap:anywhere]">{text.label}</span>
                    {text.setBy && <span className="ml-2 inline-block rounded-full bg-muted px-1.5 py-px align-middle text-2xs font-semibold text-muted-foreground">{text.setBy}</span>}
                    {e.actorName && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{e.actorName}</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground" suppressHydrationWarning>
                    {eventWhen(load, e, t.timeFormat) ?? `${t.dateTime(e.at)} ${t.abbr(e.at)}`}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

// ---------- details ----------

/** The rest: who it is for, the numbers, distance, when it was created, sent and ended, the note. */
export function LoadDetailsCard({ load, className }: { load: LoadDetailDto; className?: string }) {
  const t = useTime();
  const u = useUnits();
  // Company clock, named: "Dec 10, 6:52 AM PST" (never an unlabelled time).
  const when = (iso: string) => `${t.dateTime(iso)} ${t.abbr(iso)}`;
  return (
    <Card id="details" className={cn("min-w-0 scroll-mt-4", className)}>
      <CardHeader className="items-center">
        <SectionTitle icon={Info}>Details</SectionTitle>
        {load.archivedAt && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">Archived</span>}
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Fact label="Load number">{load.reference}</Fact>
          <Fact label="Distance">{formatLoadDistance(load.distance, u.system) ?? "—"}</Fact>
          <Fact label="Customer">{load.customerName ?? "—"}</Fact>
          <Fact label="Carrier">{load.carrierName ?? "—"}</Fact>
          <Fact label="Pickup #">{load.pickupNumber ?? "—"}</Fact>
          <Fact label="Delivery #">{load.deliveryNumber ?? "—"}</Fact>
          <Fact label="Created">
            <span suppressHydrationWarning>{when(load.createdAt)}</span>
            {load.createdByName && <span className="block text-xs font-normal text-muted-foreground">by {load.createdByName}</span>}
          </Fact>
          <Fact label="Shipper link">{load.hasShipperLink ? "On" : "Off"}</Fact>
          {load.inviteSentAt && (
            <Fact label="Sent to driver">
              <span suppressHydrationWarning>{when(load.inviteSentAt)}</span>
            </Fact>
          )}
          {load.acceptedAt && (
            <Fact label="Accepted">
              <span suppressHydrationWarning>{when(load.acceptedAt)}</span>
            </Fact>
          )}
          {load.endedAt && (
            <Fact label={load.status === "delivered" ? "Delivered" : load.status === "cancelled" ? "Cancelled" : "Ended"}>
              {/* Delivered: in the delivery's own zone, like "Arrived"; otherwise the company clock, named (bugs-matrix W-4). */}
              <span suppressHydrationWarning>{load.status === "delivered" ? stopTime(load.delivery, load.endedAt, t.timeFormat) : when(load.endedAt)}</span>
            </Fact>
          )}
        </dl>
        {load.status === "cancelled" && load.cancelReason && (
          <p className="m-0 rounded-lg bg-muted px-3 py-2 text-sm">
            <b className="font-semibold">Cancelled:</b> {load.cancelReason}
          </p>
        )}
        <div className="grid gap-1">
          <span className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">Note</span>
          {load.notes ? <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{load.notes}</p> : <p className="m-0 text-sm text-muted-foreground">No note on this load.</p>}
        </div>
      </CardContent>
    </Card>
  );
}
