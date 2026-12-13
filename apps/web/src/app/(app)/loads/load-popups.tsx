"use client";
import { ink } from "@/lib/ink";
import { Label } from "@/components/ui/label";
import { stopTime, etaStop } from "@rio-gps/core/stop-time";
/**
 * Every load action as a popup on the same screen (A03B, A09L): quick view, change driver,
 * paperwork, share tracking link, cancel. Used by Drivers → Loads, the live map and the loads
 * pages, so a load looks and behaves the same everywhere. Esc or × closes and the list stays put.
 */
import { haversineMeters } from "@rio-gps/core/geo";
import { loadDistance, orderedStops, ROAD_FACTOR } from "@rio-gps/core/loads";
import { AlertTriangle, Copy, Cpu, FileText, Lock, Mail, MapPin, MessageSquareText, Search, Share2, Smartphone, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { MapDriverDto } from "@/lib/driver-app";
import { LOAD_STATUS_META, shortPlace } from "@/lib/load-meta";
import type { LoadSummaryDto } from "@/lib/loads";
import { townText } from "@/lib/town-text";
import { useAddress } from "@/lib/use-address";
import { PaperworkPanel } from "./[id]/paperwork-panel";

/** Pickup → delivery progress: road distance when known (else straight line), what is left from the ETA. */
export function progress(load: LoadSummaryDto) {
  if (load.intermediateStops.length) {
    const total = load.distance.meters;
    const stops = orderedStops(load.pickup, load.intermediateStops, load.delivery);
    const current = stops[load.stopIndex]!;
    const rest = load.stopIndex === stops.length - 1 ? 0 : loadDistance(null, current, load.delivery, load.intermediateStops.slice(load.stopIndex)).meters;
    const left = load.status === "delivered" ? 0 : Math.min(total, rest + (load.eta?.distanceM ?? 0));
    const done = total - left;
    return { total, left, done, pct: total ? 100 * done / total : 0, road: false };
  }
  const straight = haversineMeters([load.pickup.longitude, load.pickup.latitude], [load.delivery.longitude, load.delivery.latitude]);
  // Road distance when we have it; the ETA's distance left is scaled the same way.
  const total = load.routeDistanceM ?? straight * ROAD_FACTOR;
  const ratio = straight > 0 ? total / straight : 1;
  const toDelivery = load.eta?.target === "delivery";
  // The ETA's distance already has the road allowance; take it off, then scale like the total.
  // No ETA (old position): measure from the last position, like the "to delivery" line.
  const pos = load.lastPosition;
  const fromPos = !toDelivery && pos && (load.status === "in_transit" || load.status === "at_delivery") ? haversineMeters([pos.longitude, pos.latitude], [load.delivery.longitude, load.delivery.latitude]) * ratio : null;
  const left = load.status === "delivered" ? 0 : toDelivery ? Math.min(total, (load.eta!.distanceM / ROAD_FACTOR) * ratio) : fromPos !== null ? Math.min(total, fromPos) : total;
  const done = Math.max(0, total - left);
  const pct = total > 0 ? Math.min(100, Math.max(toDelivery || fromPos !== null ? 3 : 0, (done / total) * 100)) : 0;
  return { total, left, done, pct, road: load.routeDistanceM !== null };
}


/**
 * Where the load is now, in one line: the town at the last position and how far to the next stop
 * ("8 mi W of Battle Creek, MI · 120 mi to pickup"). Null before the first position.
 */
export function NowLine({ load, className, wrap }: { load: LoadSummaryDto; className?: string; /** Show the whole place text on as many lines as it needs (tables); otherwise one line with "…". */ wrap?: boolean }) {
  const u = useUnits();
  if (!load.near || ["delivered", "cancelled", "declined"].includes(load.status)) return null;
  // From the ETA when there is one; else from the last position, straight line × road allowance.
  const target = load.eta?.target ?? (load.status === "in_transit" || load.status === "at_pickup" ? "delivery" : load.status === "tracking" ? "pickup" : null);
  const stop = target === "pickup" ? load.pickup : load.delivery;
  const meters = load.eta?.distanceM ?? (target && load.lastPosition ? haversineMeters([load.lastPosition.longitude, load.lastPosition.latitude], [stop.longitude, stop.latitude]) * ROAD_FACTOR : null);
  const to = target && meters !== null ? (meters < 800 ? `at the ${target}` : `${u.fmtDist(meters / 1000, 0)} to ${target}`) : null;
  return (
    <span className={cn("flex min-w-0 gap-1 text-2xs text-muted-foreground", wrap ? "items-start" : "items-center", className)}>
      <MapPin className={cn("size-3 shrink-0 text-primary", wrap && "mt-0.5")} aria-hidden="true" />
      {wrap ? (
        // Two tidy lines: where it is, then what is left (never broken mid-phrase).
        <span className="grid min-w-0 leading-snug">
          <b className="font-semibold text-foreground [overflow-wrap:anywhere]">{townText(load.near, u.system === "metric" ? "km" : "mi")}</b>
          {to && <span className="whitespace-nowrap">{to}</span>}
        </span>
      ) : (
        <span className="truncate">
          {townText(load.near, u.system === "metric" ? "km" : "mi")}
          {to && <b className="font-semibold text-foreground"> · {to}</b>}
        </span>
      )}
    </span>
  );
}

export function StopsTimeline({ load }: { load: LoadSummaryDto }) {
  const t = useTime();
  const pickedUp = load.status === "in_transit" || load.status === "at_delivery" || load.status === "delivered";
  const stops = load.intermediateStops.length ? orderedStops(load.pickup, load.intermediateStops, load.delivery).map((s, i) => ({
    s, k: `${i + 1} · ${s.kind === "pickup" ? "Pickup" : "Delivery"}`,
    color: s.kind === "pickup" ? "#15803d" : "#b91c1c",
    note: i < load.stopIndex || load.status === "delivered" ? "Done" : i !== load.stopIndex ? "" :
      load.eta ? `${load.eta.late ? "Late · " : ""}ETA ${stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}` :
      ["at_pickup", "at_delivery"].includes(load.status) ? "At stop" : "Next"
  })) : [
    { k: "Pickup", s: load.pickup, color: "#15803d", note: pickedUp ? "Picked up" : load.status === "at_pickup" ? "At pickup now" : load.eta?.target === "pickup" ? `ETA ${stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}` : "" },
    { k: "Delivery", s: load.delivery, color: "#b91c1c", note: load.status === "at_delivery" ? "At delivery now" : load.eta?.target === "delivery" ? (load.eta.late ? `Late · ETA ${stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}` : `On time · ETA ${stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}`) : "" }
  ];
  const tone = (note: string) => (note.startsWith("Late") ? "bg-danger-soft text-danger" : note.startsWith("Picked") || note.startsWith("On time") ? "bg-success-soft text-success" : "bg-primary-soft text-primary");
  return (
    <ol className="m-0 grid list-none gap-2.5 p-0">
      {stops.map((x, i) => (
        <li key={x.k} className="relative grid grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-2">
          <span aria-hidden="true" className="mt-1 size-3.5 rounded-full border-[3px] bg-background" style={{ borderColor: x.color }} />
          {i < stops.length - 1 && <span aria-hidden="true" className="absolute left-[6.5px] top-5 h-[calc(100%-4px)] border-l border-dashed border-muted-foreground/50" />}
          <span className="min-w-0 leading-snug">
            <span className="block text-2xs font-bold uppercase tracking-wide" style={{ color: ink(x.color) }}>
              {x.k}
            </span>
            <span className="block truncate text-ui font-semibold" title={x.s.name ?? x.s.address}>
              {x.s.name || shortPlace(null, x.s.address)}
            </span>
            <span className="block truncate text-2xs text-muted-foreground" title={x.s.address}>
              {x.s.address}
            </span>
          </span>
          <span className="grid justify-items-end gap-0.5 pt-3.5">
            {x.note && !x.note.startsWith("ETA") && <span className={cn("whitespace-nowrap rounded-full px-1.5 py-px text-2xs font-semibold", tone(x.note))}>{x.note.replace(/ · ETA.*/, "")}</span>}
            {x.s.appointmentAt ? <span className="whitespace-nowrap text-2xs font-semibold text-muted-foreground">Appt {stopTime(x.s, x.s.appointmentAt, t.timeFormat)}</span> : x.note.includes("ETA") ? <span className="whitespace-nowrap text-2xs font-semibold text-muted-foreground">{x.note.slice(x.note.indexOf("ETA"))}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}


export function ProgressLine({ load }: { load: LoadSummaryDto }) {
  const u = useUnits();
  const p = progress(load);
  const pw = load.paperwork;
  return (
    <div className="flex items-center gap-2">
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-[linear-gradient(90deg,#15803d,#1d4ed8)] transition-[width] duration-500" style={{ width: `${p.pct}%` }} />
      </span>
      <span className="shrink-0 text-xs font-semibold tabular-nums">
        {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")}/{u.fmtDist(p.total / 1000, 0)}
      </span>
      {pw && pw.requiredCount > 0 && (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted px-1.5 text-2xs font-semibold tabular-nums">
          <FileText className="size-3" aria-hidden="true" />
          {pw.requiredDone}/{pw.requiredCount}
        </span>
      )}
    </div>
  );
}


// ---------- load quick view (A03B) ----------

export function LoadQuickView({ load, driverName, onClose, onChangeDriver, onShare }: { load: LoadSummaryDto; driverName?: string | null; onClose: () => void; onChangeDriver?: () => void; onShare?: () => void }) {
  const u = useUnits();
  const t = useTime();
  const p = progress(load);
  const pw = load.paperwork;
  const now = load.lastPosition;
  const nowAddr = useAddress(now?.latitude ?? null, now?.longitude ?? null, (now?.speedKph ?? 0) > 8);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-[440px]"
        title={`${load.reference} · ${LOAD_STATUS_META[load.status]?.label ?? load.status}`}
        description={[load.customerName, driverName ?? load.driverName ?? "No driver yet", load.vehicle ? `${load.vehicle.name}${load.trackingMode === "vehicle" ? " tracker" : ""}` : "phone", load.delivery.name].filter(Boolean).join(" · ")}
      >
        <div className="grid gap-3 px-5 py-4">
          <StopsTimeline load={load} />
          <div className="grid gap-1.5 rounded-lg bg-muted/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span>
                <b className="tabular-nums">
                  {u.fmtDist(p.done / 1000, 0).replace(/\s.*/, "")} of {u.fmtDist(p.total / 1000, 0)}
                </b>{" "}
                · {u.fmtDist(p.left / 1000, 0)} left
              </span>
              {load.eta && <b className={load.eta.late ? "text-danger" : "text-success"}>ETA {stopTime(etaStop(load), load.eta.at, t.timeFormat, true)}</b>}
            </div>
            <span className="relative h-2 rounded-full bg-background">
              <span className="block h-full rounded-full bg-status-progress transition-[width] duration-500" style={{ width: `${p.pct}%` }} />
              <span aria-hidden="true" className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-status-progress bg-background" style={{ left: `${p.pct}%` }} />
            </span>
            {now && (
              <span className="truncate text-2xs text-muted-foreground">
                Now: {nowAddr?.label ?? "on the road"}
                {now.speedKph != null && now.speedKph > 8 ? ` · ${u.fmtSpeed(now.speedKph)}` : ""}
              </span>
            )}
          </div>
          {pw && pw.requiredCount > 0 && (
            <p className="m-0 flex items-center gap-2 text-xs">
              <span className="font-bold uppercase tracking-wide text-muted-foreground">
                Paperwork {pw.requiredDone}/{pw.requiredCount}
              </span>
              {pw.missing > 0 ? <span className="rounded-full bg-warning-soft px-2 py-0.5 font-semibold text-warning">{pw.missing} missing</span> : <span className="rounded-full bg-success-soft px-2 py-0.5 font-semibold text-success">All in</span>}
              {pw.docs > 0 && <span className="text-muted-foreground">{pw.docs} file{pw.docs === 1 ? "" : "s"}</span>}
            </p>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Link href={`/loads/${load.id}`} className="inline-flex h-10 items-center justify-center rounded-lg bg-navy text-sm font-semibold text-white no-underline">
              Open load
            </Link>
            {onChangeDriver ? (
              <button type="button" onClick={onChangeDriver} className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-sm font-semibold">
                Change driver
              </button>
            ) : (
              <span />
            )}
            {onShare ? (
              <button type="button" onClick={onShare} className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold">
                <Share2 className="size-4" aria-hidden="true" /> Share link
              </button>
            ) : (
              <Link href={`/loads/${load.id}`} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-sm font-semibold text-foreground no-underline">
                <Share2 className="size-4" aria-hidden="true" /> Share link
              </Link>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}


// ---------- change driver (A09L) ----------

const initialsOf = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/**
 * Pick another of your drivers for a load. Free drivers nearest the pickup come first ("Best
 * match"); low phone battery is flagged. Before pickup the load follows the new driver's truck
 * tracker when they have one, else their phone; under way it keeps how it is followed.
 */
export function ChangeDriverDialog({ load, onClose, onDone }: { load: LoadSummaryDto; onClose: () => void; onDone: () => void }) {
  const u = useUnits();
  const [drivers, setDrivers] = useState<MapDriverDto[] | null>(null);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ drivers: MapDriverDto[] }>("/api/drivers/map")
      .then((r) => setDrivers(r.drivers))
      .catch((e) => {
        toast.error(errorMessage(e));
        setDrivers([]);
      });
  }, []);
  const current = (d: MapDriverDto) => (d.phone && d.phone === load.driverPhone) || (load.trackingMode === "vehicle" && d.vehicle?.id === load.vehicle?.id) || d.name === load.driverName;
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (drivers ?? [])
      .filter((d) => !s || d.name.toLowerCase().includes(s) || (d.vehicle?.name ?? "").toLowerCase().includes(s))
      .map((d) => {
        const pos = d.position;
        const away = pos ? haversineMeters([pos.longitude, pos.latitude], [load.pickup.longitude, load.pickup.latitude]) : null;
        return { d, away, isCurrent: current(d), free: !d.load };
      })
      .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || Number(b.free) - Number(a.free) || (a.away ?? 9e9) - (b.away ?? 9e9));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drivers, q]);
  const best = rows.find((r) => !r.isCurrent && r.free)?.d.id;
  const chosen = rows.find((r) => r.d.id === pick)?.d ?? null;
  const beforePickup = ["invited", "tracking"].includes(load.status);
  const follow: "vehicle" | "phone" = !chosen ? load.trackingMode : beforePickup ? (chosen.vehicle && chosen.source === "tracker" ? "vehicle" : "phone") : load.trackingMode;
  const blocked = chosen ? (follow === "vehicle" && !chosen.vehicle) || (follow === "phone" && !chosen.phone) : false;

  async function save() {
    if (!chosen) return;
    setBusy(true);
    try {
      const json: Record<string, unknown> = { driverName: chosen.name, driverPhone: chosen.phone };
      if (follow !== load.trackingMode) json.trackingMode = follow;
      if (follow === "vehicle" && chosen.vehicle) json.vehicleId = chosen.vehicle.id;
      await api(`/api/loads/${load.id}`, { method: "PATCH", json });
      toast.success(`${load.reference} now with ${chosen.name}`);
      onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={`Change driver · ${load.reference}`} description={`${shortPlace(load.pickup.name, load.pickup.address)} → ${shortPlace(load.delivery.name, load.delivery.address)}`} className="sm:">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search drivers or trucks…" aria-label="Search drivers" className="pl-9" />
        </div>
        <div role="radiogroup" aria-label="Drivers" className="grid max-h-[300px] gap-2 overflow-y-auto pr-1">
          {drivers === null && <p className="m-0 py-6 text-center text-sm text-muted-foreground">Loading drivers…</p>}
          {drivers !== null && rows.length === 0 && <p className="m-0 py-6 text-center text-sm text-muted-foreground">No drivers match.</p>}
          {rows.map(({ d, away, isCurrent, free }) => {
            const low = d.app.batteryPct != null && d.app.batteryPct < 20;
            return (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={pick === d.id}
                disabled={isCurrent}
                onClick={() => setPick(d.id)}
                className={cn("flex items-center gap-3 rounded-xl border bg-background p-2.5 text-left transition-colors enabled:cursor-pointer enabled:hover:border-primary/60 disabled:opacity-80", pick === d.id ? "border-primary ring-2 ring-primary/25" : "border-border")}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-xs font-bold text-white" aria-hidden="true">
                  {initialsOf(d.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {d.name}
                    {isCurrent ? <span className="font-normal text-muted-foreground"> · now</span> : null}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[d.vehicle?.name ?? "Phone only", away !== null ? `${u.fmtDist(away / 1000, 0)} from pickup` : null, d.load ? `on ${d.load.reference}` : "free now"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {isCurrent ? (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Current</span>
                ) : d.id === best ? (
                  <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">Best match</span>
                ) : low ? (
                  <span className="shrink-0 rounded-full bg-warning-soft px-2 py-0.5 text-2xs font-semibold text-warning">Low battery</span>
                ) : !free ? (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Busy</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {chosen && (
          <p className={cn("m-0 flex items-start gap-2 rounded-lg px-3 py-2 text-xs", blocked ? "bg-warning-soft text-warning" : "bg-primary-soft text-primary")}>
            {follow === "vehicle" ? <Cpu className="mt-px size-3.5 shrink-0" aria-hidden="true" /> : <Smartphone className="mt-px size-3.5 shrink-0" aria-hidden="true" />}
            <span>
              {blocked
                ? follow === "vehicle"
                  ? `This load follows a truck's tracker and is under way. Give ${chosen.name} a truck first.`
                  : `Add ${chosen.name}'s mobile number first.`
                : `${load.driverName ? `${load.driverName} is told in the app; ` : ""}${chosen.name} gets the load right away.${follow === "vehicle" ? ` Follows ${chosen.vehicle?.name ?? "the truck"}'s tracker.` : ` Follows ${chosen.name.split(" ")[0]}'s phone.`}`}
            </span>
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!chosen || blocked}>
            <Users aria-hidden="true" /> {chosen ? `Change to ${chosen.name.split(" ")[0]}` : "Change driver"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- paperwork ----------

export function PaperworkDialog({ load, canWrite, onClose }: { load: LoadSummaryDto; canWrite: boolean; onClose: () => void }) {
  const pw = load.paperwork;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Paperwork · ${load.reference}`} description={pw ? `${pw.requiredDone} of ${pw.requiredCount} needed · ${LOAD_STATUS_META[load.status]?.label.toLowerCase() ?? load.status}` : undefined} className="sm:max-w-[900px]">
        <div className="-mx-5 -my-1 max-h-[520px] overflow-y-auto px-5">
          <PaperworkPanel loadId={load.id} canWrite={canWrite} reference={load.reference} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------- share tracking link ----------

/** A live link for the customer: this load only (truck, ETA, stops), no driver phone, no other loads. */
export function ShareLinkDialog({ load, onClose }: { load: LoadSummaryDto; onClose: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [to, setTo] = useState("");
  useEffect(() => {
    api<{ shipperLink: string }>(`/api/loads/${load.id}/shipper-link`, { method: "POST" })
      .then((r) => setLink(r.shipperLink))
      .catch((e) => setError(errorMessage(e)));
  }, [load.id]);
  const message = link ? `Track ${load.reference} live: ${link}` : "";
  const email = to.includes("@");
  const sendHref = !link || !to.trim() ? undefined : email ? `mailto:${to.trim()}?subject=${encodeURIComponent(`Tracking ${load.reference}`)}&body=${encodeURIComponent(message)}` : `sms:${to.replace(/[^+\d]/g, "")}?body=${encodeURIComponent(message)}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={`Share tracking link · ${load.reference}`} description="Your customer follows this load live, no login." className="sm:">
        {error ? (
          <p className="m-0 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        ) : (
          <div className="grid gap-3">
            <div className="flex gap-2">
              <Input readOnly value={link ?? "Making the link…"} aria-label="Tracking link" className="font-mono text-ui" onFocus={(e) => e.currentTarget.select()} />
              <Button
                variant="secondary"
                disabled={!link}
                onClick={() => {
                  void navigator.clipboard.writeText(link!).then(() => toast.success("Link copied"));
                }}
              >
                <Copy aria-hidden="true" /> Copy
              </Button>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="share-to">
                Send to (email or phone)
              </Label>
              <Input id="share-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="ops@customer.com or +1 416 555 0100" />
              <p className="m-0 text-2xs text-muted-foreground">Opens your email or messages app with the link filled in. The link stops working when the load ends.</p>
            </div>
            <p className="m-0 flex items-start gap-2 rounded-lg bg-muted/70 px-3 py-2 text-xs text-muted-foreground">
              <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              They see the truck, ETA and stops for this load only. No driver phone number, no other loads.
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button asChild disabled={!sendHref}>
            <a href={sendHref} aria-disabled={!sendHref} className={cn(!sendHref && "pointer-events-none opacity-50")}>
              {email ? <Mail aria-hidden="true" /> : <MessageSquareText aria-hidden="true" />} Send link
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- cancel ----------

const CANCEL_REASONS = ["Customer cancelled", "Rescheduled", "Truck problem", "Driver not available", "Booked by mistake"];

export function CancelLoadDialog({ load, onClose, onDone }: { load: LoadSummaryDto; onClose: () => void; onDone: () => void }) {
  const t = useTime();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const text = reason === "Other" ? other.trim() : reason;
  async function cancel() {
    setBusy(true);
    try {
      await api(`/api/loads/${load.id}/status`, { method: "POST", json: { action: "cancel", reason: text || null } });
      toast.success(`${load.reference} cancelled. Tracking has stopped.`);
      onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm"
        title={`Cancel load ${load.reference}?`}
        description={`${shortPlace(load.pickup.name, load.pickup.address)} → ${shortPlace(load.delivery.name, load.delivery.address)}${load.pickup.appointmentAt ? ` · ${stopTime(load.pickup, load.pickup.appointmentAt, t.timeFormat)}` : ""}`}
        className="sm:"
      >
        <div className="grid gap-2">
          <span className="text-ui font-semibold">Why? <span className="font-normal text-muted-foreground">(kept in the load history)</span></span>
          <div role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-1.5">
            {[...CANCEL_REASONS, "Other"].map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(reason === r ? "" : r)} className={cn("h-8 cursor-pointer rounded-full border px-3 text-ui font-semibold transition-colors", reason === r ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/50")}>
                {r}
              </button>
            ))}
          </div>
          {reason === "Other" && <Input autoFocus value={other} onChange={(e) => setOther(e.target.value)} maxLength={300} placeholder="What happened" aria-label="Other reason" />}
        </div>
        <p className="m-0 mt-1 rounded-lg bg-muted/60 px-3 py-2 text-ui text-muted-foreground">
          {load.driverName && load.trackingMode === "phone" ? `${load.driverName} is told in the app that ${load.reference} is cancelled. ` : ""}Tracking stops, and paperwork already sent stays in the load history.
        </p>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Keep load
          </Button>
          <Button variant="danger" onClick={cancel} loading={busy}>
            Cancel load
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "New load" without a driver yet (Drivers & loads → Loads): pick who drives it, then the same
 * New load popup opens for that driver. Free drivers first; "More details" keeps the full page.
 */
export function PickDriverDialog({ onClose, onPick }: { onClose: () => void; onPick: (driver: NewLoadDriverPick) => void }) {
  const [drivers, setDrivers] = useState<MapDriverDto[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    api<{ drivers: MapDriverDto[] }>("/api/drivers/map")
      .then((r) => setDrivers(r.drivers))
      .catch((e) => {
        toast.error(errorMessage(e));
        setDrivers([]);
      });
  }, []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (drivers ?? [])
      .filter((d) => !s || d.name.toLowerCase().includes(s) || (d.vehicle?.name ?? "").toLowerCase().includes(s))
      .sort((a, b) => Number(!a.load) === Number(!b.load) ? a.name.localeCompare(b.name) : Number(!b.load) - Number(!a.load));
  }, [drivers, q]);
  const pick = (d: MapDriverDto) =>
    onPick({
      id: d.id,
      name: d.name,
      phone: d.phone,
      vehicle: d.vehicle,
      hasTracker: d.source === "tracker",
      hasApp: d.app.state !== "no_app" && d.app.state !== "signed_out",
      position: d.position ? { latitude: d.position.latitude, longitude: d.position.longitude } : null,
      status: d.load ? undefined : "free now"
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title="New load · who drives it?" description="Pick the driver. Their truck's tracker follows the load when it has one, otherwise their phone." className="sm:">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search drivers or trucks…" aria-label="Search drivers" className="pl-9" />
        </div>
        <ul className="m-0 grid max-h-[320px] list-none gap-2 overflow-y-auto p-0 pr-1">
          {drivers === null && <li className="py-6 text-center text-sm text-muted-foreground">Loading drivers…</li>}
          {drivers !== null && rows.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No drivers match.</li>}
          {rows.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => pick(d)} className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-background p-2.5 text-left transition-colors hover:border-primary/60">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-xs font-bold text-white" aria-hidden="true">
                  {initialsOf(d.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{d.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[d.vehicle?.name ?? "Phone only", d.load ? `on ${d.load.reference}` : "free now"].join(" · ")}</span>
                </span>
                {d.load ? (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Busy</span>
                ) : (
                  <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">Free</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Link href="/loads/new" className="mr-auto self-center text-sm font-semibold text-primary no-underline hover:underline">
            No driver yet · full form
          </Link>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The driver a new load is for (the same shape as the New load popup's driver). */
export interface NewLoadDriverPick {
  id: string;
  name: string;
  phone: string | null;
  vehicle: { id: string; name: string } | null;
  hasTracker: boolean;
  hasApp: boolean;
  position?: { latitude: number; longitude: number } | null;
  status?: string;
}
