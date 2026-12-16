"use client";
import { ink } from "@/lib/ink";
import { stopTime, etaStop, viewerTime } from "@rio-gps/core/stop-time";
import { StopWhen } from "@/components/app/stop-when";
import { stopAtIndex } from "@rio-gps/core/appointments";
import type { TimeFormat } from "@rio-gps/core/timezones";
import { CancelLoadDialog } from "../load-popups";
import { NewLoadDialog } from "../new-load-dialog";
import { formatLoadDistance, isLoadEnded } from "@rio-gps/core/loads";
import { Milestone, AlertTriangle, Archive, ArchiveRestore, CalendarClock, CheckCircle2, Clock, Hash, Link2, MapPin, MoreHorizontal, Pencil, Phone, Route, Send, Share2, Trash2, XCircle } from "lucide-react";
import { LOAD_MANUAL_STAGE_LABEL, manualStagesFor, type LoadManualStage } from "@rio-gps/core/loads";
import { EndedLoadDialog } from "./ended-load-dialog";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { LoadMap } from "@/components/app/load-map";
import { RelativeTime } from "@/components/app/local-time";
import { PageHeader } from "@/components/app/page-header";
import { useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { LoadInvoiceSlot } from "./load-invoice-slot";
import { PaperworkPanel } from "./paperwork-panel";
import { TruckRoutePanel } from "./truck-route-panel";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { fmtDistanceM, loadEventText, shortPlace } from "@/lib/load-meta";
import type { DriverShare, LoadDetailDto, LoadStopDto } from "@/lib/loads";
import type { SmsResult } from "@/lib/sms";
import { CopyLink, ShareDriverLink, SmsOutcome } from "../load-form";
import { LoadStatusCell } from "../loads-view";

const REFRESH_MS = 20_000;
type DetailTab = "overview" | "paperwork" | "timeline";

function StopCard({ title, color, stop, arrivedAt, departedAt, number, numberLabel = "Pickup #" }: { title: string; color: string; stop: LoadStopDto; arrivedAt?: string; departedAt?: string; /** Pickup number for this stop. */ number?: string | null; numberLabel?: string }) {
  const t = useTime();
  const name = shortPlace(stop.name, stop.address);
  // The stop's own zone always; the viewer's clock only as a small second line (2026-12-10).
  const yours = stop.appointmentAt ? viewerTime(stop, stop.appointmentAt, t.timeZone, t.timeFormat) : null;
  const when = [number ? `${numberLabel} ${number}` : null, stop.appointmentAt ? `Appt ${stopTime(stop, stop.appointmentAt, t.timeFormat)}` : "No appointment", arrivedAt ? `Arrived ${stopTime(stop, arrivedAt, t.timeFormat, true)}` : null, departedAt ? `Left ${stopTime(stop, departedAt, t.timeFormat, true)}` : null].filter(Boolean).join(" · ");
  return (
    <div className="grid grid-cols-[14px_minmax(0,1fr)] gap-x-2 leading-snug">
      <span aria-hidden="true" className="mt-1 size-3 rounded-full border-[3px] bg-background" style={{ borderColor: color }} />
      <div className="min-w-0">
        <span className="text-2xs font-bold uppercase tracking-wide" style={{ color: ink(color) }}>
          {title}
        </span>
        <p className="m-0 truncate text-ui font-semibold" title={stop.address}>
          {name}
        </p>
        {name !== stop.address && (
          <p className="m-0 truncate text-[12px] text-muted-foreground" title={stop.address}>
            {stop.address}
          </p>
        )}
        <p className={cn("m-0 truncate text-[12px] tabular-nums", arrivedAt ? "text-success" : "text-foreground/80")} suppressHydrationWarning>{when}</p>
        {yours && !arrivedAt && <p className="m-0 truncate text-2xs text-muted-foreground" suppressHydrationWarning>{`Appt ${yours}`}</p>}
      </div>
    </div>
  );
}

/** Arrived / left / delivered: in that stop's own zone ("Today · 10:42 AM EST"); null for other events. */
function eventWhen(load: LoadDetailDto, e: LoadDetailDto["events"][number], format: TimeFormat): string | null {
  const m = /^(arrived|departed)_(pickup|delivery)$|^delivered$/.exec(e.type);
  if (!m) return null;
  const extra = load.intermediateStops.length;
  const index = typeof e.stopIndex === "number" ? e.stopIndex : m[2] === "pickup" ? 0 : extra + 1;
  const stop = stopAtIndex(load, e.type === "delivered" ? extra + 1 : index)?.stop ?? (m[2] === "pickup" ? load.pickup : load.delivery);
  return stopTime(stop, e.at, format);
}

type LinkDialog = { kind: "driver"; link: string; sms: SmsResult | null; share: DriverShare } | { kind: "shipper"; link: string } | null;

export function LoadDetail({ initial, canWrite, truckRouting = false }: { initial: LoadDetailDto; canWrite: boolean; /** Truck-safe routes are on for this company. */ truckRouting?: boolean }) {
  const t = useTime();
  const u = useUnits();
  const [load, setLoad] = useState(initial);
  const [confirm, setConfirm] = useState<"delivered" | "cancel" | "delete" | "driver-link" | null>(null);
  const [editingEnded, setEditingEnded] = useState(false);
  const [dialog, setDialog] = useState<LinkDialog>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<DetailTab>("overview");
  const [editing, setEditing] = useState(false);
  const [shipperBusy, setShipperBusy] = useState(false);
  const [routeLine, setRouteLine] = useState<[number, number][] | null>(null);
  const ended = isLoadEnded(load.status);

  const refresh = useCallback(async () => {
    try {
      setLoad(await api<LoadDetailDto>(`/api/loads/${initial.id}`));
    } catch {
      // keep the last view; the next refresh retries
    }
  }, [initial.id]);

  useEffect(() => {
    if (ended) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [ended, refresh]);

  const firstAt = (type: string, index: number) => load.events.find((e) => e.type === type && (e.stopIndex == null || e.stopIndex === index))?.at;

  async function outcome(action: "delivered" | "cancel") {
    try {
      setLoad(await api<LoadDetailDto>(`/api/loads/${load.id}/status`, { method: "POST", json: { action } }));
      toast.success(action === "delivered" ? "Marked delivered. Tracking has stopped." : "Load cancelled. Tracking has stopped.");
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function setStage(stage: LoadManualStage) {
    try {
      setLoad(await api<LoadDetailDto>(`/api/loads/${load.id}/status`, { method: "POST", json: { action: "stage", stage } }));
      toast.success(`Status set to ${LOAD_MANUAL_STAGE_LABEL[stage]}. Tracking carries on from here.`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function newDriverLink(send: boolean) {
    setBusy(true);
    try {
      const r = await api<{ driverLink: string; sms: SmsResult | null; share: DriverShare }>(`/api/loads/${load.id}/driver-link`, { method: "POST", json: { send } });
      setDialog({ kind: "driver", link: r.driverLink, sms: r.sms, share: r.share });
      void refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function shipperLink() {
    setShipperBusy(true);
    try {
      const r = await api<{ shipperLink: string }>(`/api/loads/${load.id}/shipper-link`, { method: "POST" });
      setDialog({ kind: "shipper", link: r.shipperLink });
      void refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setShipperBusy(false);
    }
  }

  async function revokeShipper() {
    try {
      await api(`/api/loads/${load.id}/shipper-link`, { method: "DELETE" });
      toast.success("Shipper link turned off.");
      void refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function archive(on: boolean) {
    try {
      await api(`/api/loads/${load.id}/status`, { method: "POST", json: { action: on ? "archive" : "restore" } });
      toast.success(on ? `Load ${load.reference} archived. It's under Archived on the Loads list; its paperwork is kept.` : `Load ${load.reference} is back on the Loads list.`);
      void refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const actions = canWrite && (
    <>
      {!ended && (
        <Button onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" /> Edit load
        </Button>
      )}
      {/* A finished load: its details can still be corrected; the trip stays as it happened. */}
      {ended && (
        <Button variant="secondary" onClick={() => setEditingEnded(true)}>
          <Pencil aria-hidden="true" /> Edit details
        </Button>
      )}
      {!ended && load.trackingMode === "phone" && (
        <Button variant="secondary" onClick={() => setConfirm("driver-link")} >
          <Send aria-hidden="true" /> Send to driver
        </Button>
      )}
      {load.status !== "cancelled" && load.status !== "declined" && (
        <Button variant="secondary" onClick={() => void shipperLink()} loading={shipperBusy}>
          <Share2 aria-hidden="true" /> Shipper link
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="icon" aria-label="More actions">
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {!ended && (
            <>
              {/* When the tracker or phone missed a stop: the dispatcher says where the load really is. */}
              {manualStagesFor(load.status).map((stage) => (
                <DropdownMenuItem key={stage} onSelect={() => void setStage(stage)}>
                  <Milestone className="size-4" aria-hidden="true" /> Set status: {LOAD_MANUAL_STAGE_LABEL[stage]}
                </DropdownMenuItem>
              ))}
              {manualStagesFor(load.status).length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => setConfirm("delivered")}>
                <CheckCircle2 className="size-4" aria-hidden="true" /> Mark delivered
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setConfirm("cancel")}>
                <XCircle className="size-4" aria-hidden="true" /> Cancel load
              </DropdownMenuItem>
            </>
          )}
          {load.hasShipperLink && (
            <DropdownMenuItem onSelect={() => void revokeShipper()}>
              <Link2 className="size-4" aria-hidden="true" /> Turn off shipper link
            </DropdownMenuItem>
          )}
          {ended && (
            <DropdownMenuItem onSelect={() => void archive(!load.archivedAt)}>
              {load.archivedAt ? <ArchiveRestore className="size-4" aria-hidden="true" /> : <Archive className="size-4" aria-hidden="true" />} {load.archivedAt ? "Bring back to the list" : "Archive"}
            </DropdownMenuItem>
          )}
          {/* Only a load that never started can be removed for good; one that ran is archived (it stays in the plan's count). */}
          {load.canDelete !== false && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setConfirm("delete")}>
                <Trash2 className="size-4" aria-hidden="true" /> Delete load
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  // Company clock, named: "Dec 10, 6:52 AM PST" (never an unlabelled time).
  const sent = load.inviteSentAt ? `Sent to their app ${t.dateTime(load.inviteSentAt)} ${t.abbr(load.inviteSentAt)}.` : null;
  const notice = load.startsLater
    ? { tone: "info" as const, title: "Starts later.", text: `${load.driverName?.split(" ")[0] ?? "The driver"} is on another load now; tracking starts when this one is next. ${sent ?? ""}`.trim() }
    : load.status === "invited"
    ? { tone: "info" as const, title: "Waiting for the driver to accept.", text: sent ?? "If they don't have the app yet, send them the app link." }
    : load.sharingStopped
      ? { tone: "warning" as const, title: "The driver paused location sharing.", text: "Call them; tracking continues when they tap Resume." }
        : null;

  return (
    <>
      <PageHeader
        title={`Load ${load.reference}`}
        description={`${shortPlace(load.pickup.name, load.pickup.address)} → ${shortPlace(load.delivery.name, load.delivery.address)}`}
        breadcrumbs={[{ label: "Loads", href: "/loads" }, { label: load.reference }]}
        actions={actions}
      />

      {/* One screen (no page scroll on a laptop): the map on the left, everything else in tabs on the right. */}
      <div className="grid gap-4 lg:h-[calc(100dvh-176px)] lg:min-h-[500px] lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="h-[360px] overflow-hidden p-0 lg:h-full">
          <LoadMap middle={load.intermediateStops} pickup={load.pickup} delivery={load.delivery} trail={load.trail} position={ended ? null : load.lastPosition} label={`Map of load ${load.reference}`} className="rounded-none" route={routeLine} near={load.near} />
        </Card>

        <Card className="flex min-h-0 flex-col overflow-hidden p-0">
          <div role="tablist" aria-label="Load details" className="flex shrink-0 gap-0.5 border-b border-border px-2 pt-2">
            {(
              [
                ["overview", "Overview"],
                ["paperwork", "Paperwork"],
                ["timeline", `Timeline · ${load.events.length}`]
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn("relative h-9 cursor-pointer rounded-t-lg border-0 bg-transparent px-3 text-sm font-semibold", tab === k ? "text-navy dark:text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {label}
                {tab === k && <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-[3px] rounded-t bg-navy-2 dark:bg-primary" />}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === "overview" && (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <LoadStatusCell load={load} />
                </div>
                {notice && (
                  <p role="status" title={notice.text} className={cn("m-0 flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-ui leading-snug", notice.tone === "info" ? "bg-info-soft text-info" : "bg-warning-soft text-warning")}>
                    <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      <b className="font-semibold">{notice.title}</b> <span className="text-foreground/75">{notice.text}</span>
                    </span>
                  </p>
                )}
                <dl className="m-0 grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ["Remaining", load.eta ? fmtDistanceM(load.eta.distanceM, u.system === "imperial") : ended ? (load.status === "delivered" ? "Delivered" : load.status === "cancelled" ? "Cancelled" : "Ended") : load.lastPosition ? "No fresh ping" : "—", Route],
                      [load.eta?.target === "pickup" ? "ETA to pickup" : "ETA", load.eta ? stopTime(etaStop(load), load.eta.at, t.timeFormat, true) : "—", Clock],
                      ["Deliver by", load.delivery.appointmentAt ? <StopWhen key="dw" place={load.delivery} at={load.delivery.appointmentAt} /> : "No appointment", CalendarClock],
                      ["Last location", load.lastPosition ? <RelativeTime key="rt" iso={load.lastPosition.at} /> : "None yet", MapPin],
                      ["Distance", formatLoadDistance(load.distance, u.system) ?? "—", Route],
                      ["Pickup #", load.pickupNumber ?? "—", Hash]
                    ] as const
                  ).map(([label, value, Icon]) => (
                    <div key={label} className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5" title={label.startsWith("ETA") && load.eta ? "An estimate from distance and average truck speed." : undefined}>
                      <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0">
                        {/* Wraps instead of cutting off ("Dec 12, 4:22 PM EST" in a half-width tile at 1366). */}
                        <dd className={cn("m-0 text-ui font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]", label.startsWith("ETA") && load.eta?.late && "text-danger")}>
                          {value}
                        </dd>
                        <dt className="truncate text-2xs text-muted-foreground">{label}</dt>
                      </span>
                    </div>
                  ))}
                </dl>
                <div className="grid gap-2.5 rounded-xl border border-border p-2.5">
                  <StopCard title={load.intermediateStops.length ? "1 · Pickup" : "Pickup"} number={load.pickupNumber} color="#0e7c66" stop={load.pickup} arrivedAt={firstAt("arrived_pickup", 0)} departedAt={firstAt("departed_pickup", 0)} />
                  {load.intermediateStops.map((s, i) => (
                    <StopCard key={i} title={`${i + 2} · ${s.kind === "pickup" ? "Pickup" : "Delivery"}${load.stopIndex === i + 1 && !ended ? " · Current" : ""}`}
                      color={s.kind === "pickup" ? "#0e7c66" : "#d81e2c"} stop={s} number={s.number} numberLabel={s.kind === "pickup" ? "Pickup #" : "Delivery #"}
                      arrivedAt={firstAt("arrived_" + s.kind, i + 1)} departedAt={firstAt("departed_" + s.kind, i + 1)} />
                  ))}
                  <StopCard title="Final delivery" color="#d81e2c" stop={load.delivery} number={load.deliveryNumber} numberLabel="Delivery #" arrivedAt={firstAt("arrived_delivery", load.intermediateStops.length + 1)} departedAt={firstAt("departed_delivery", load.intermediateStops.length + 1)} />
                </div>
                {truckRouting && !load.intermediateStops.length && <TruckRoutePanel loadId={load.id} canWrite={canWrite} ended={ended} onRoute={setRouteLine} />}
                <div className="flex min-w-0 items-center gap-2.5 rounded-xl bg-muted/50 px-2.5 py-2 text-ui">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#c2410c,#9a3412)] text-2xs font-bold text-white" aria-hidden="true">
                    {(load.driverName ?? "D")
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase())
                      .join("")}
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <b className="block truncate text-ui">{load.driverName ?? "Driver"}</b>
                    <span className="block truncate text-muted-foreground">{[load.vehicle ? `${load.vehicle.name} tracker` : load.trackingMode === "phone" ? "Driver's phone" : null, load.carrierName, load.customerName ? `For ${load.customerName}` : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  {load.driverPhone && (
                    <a href={`tel:${load.driverPhone}`} aria-label={`Call ${load.driverPhone}`} title={load.driverPhone} className="grid size-8 shrink-0 place-items-center rounded-lg bg-background text-primary ring-1 ring-inset ring-border hover:bg-primary-soft">
                      <Phone className="size-4" aria-hidden="true" />
                    </a>
                  )}
                </div>
                <LoadInvoiceSlot load={load} canWrite={canWrite} />
                {/* Delivered: in the delivery's own zone, like "Arrived …" above; otherwise the company clock, named (bugs-matrix W-4). */}
                {load.endedAt && <p className="m-0 text-xs text-muted-foreground" suppressHydrationWarning>Ended {load.status === "delivered" ? stopTime(load.delivery, load.endedAt, t.timeFormat) : `${t.dateTime(load.endedAt)} ${t.abbr(load.endedAt)}`}</p>}
                {load.status === "cancelled" && load.cancelReason && <p className="m-0 rounded-lg bg-muted px-2.5 py-1.5 text-ui">Cancelled: {load.cancelReason}</p>}
                {load.notes && (
                  <p className="m-0 line-clamp-3 whitespace-pre-wrap text-ui text-muted-foreground" title={load.notes}>
                    Note: {load.notes}
                  </p>
                )}
              </div>
            )}
            {tab === "paperwork" && <PaperworkPanel loadId={load.id} reference={load.reference} canWrite={canWrite} compact />}
            {tab === "timeline" && (
              <ol className="m-0 grid list-none gap-3 p-0">
                {[...load.events].reverse().map((e, i) => (
                  <li key={`${e.type}-${e.at}-${i}`} className="grid gap-0.5 border-l-2 border-border pl-3 text-sm">
                    <span className="font-medium">
                      {loadEventText(e).label}
                      {e.actorName && <span className="font-normal text-muted-foreground"> · {e.actorName}</span>}
                      {loadEventText(e).setBy && <span className="font-normal text-muted-foreground"> · {loadEventText(e).setBy}</span>}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground" suppressHydrationWarning>{eventWhen(load, e, t.timeFormat) ?? `${t.dateTime(e.at)} ${t.abbr(e.at)}`}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Card>
      </div>

      {editing && (
        <NewLoadDialog
          edit={load}
          onClose={() => setEditing(false)}
          onCreated={() => {
            setEditing(false);
            void refresh();
          }}
        />
      )}

      {editingEnded && (
        <EndedLoadDialog
          load={load}
          broker={Boolean(load.carrierName) || !load.vehicle}
          onClose={() => setEditingEnded(false)}
          onSaved={() => {
            setEditingEnded(false);
            void refresh();
          }}
        />
      )}

      <Dialog open={confirm === "driver-link"} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent title="Send to the driver" description="Drivers with the RIO GPS app get a notification. Everyone else gets a link to install the app, where the load is waiting.">
          <p className="m-0 text-sm">To {load.driverName ?? "the driver"} at {load.driverPhone}.</p>
          <DialogFooter>
            {load.smsAvailable && (
              <Button variant="secondary" onClick={() => void newDriverLink(true)} loading={busy}>
                <Send aria-hidden="true" /> Text it automatically
              </Button>
            )}
            <Button onClick={() => void newDriverLink(false)} loading={busy}>
              Notify and get the app link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog && (
          <DialogContent
            title={dialog.kind === "driver" ? "App link for the driver" : "Shipper tracking link"}
            description={dialog.kind === "driver" ? "Send it by WhatsApp or text. It opens the RIO GPS app, where the load is waiting." : "Read-only: status, ETA and the truck's position. It never shows the driver's name or phone. Making a new one turns this one off."}
          >
            <div className="grid gap-3">
              {dialog.kind === "driver" && <SmsOutcome sms={dialog.sms} smsAvailable={load.smsAvailable} />}
              {dialog.kind === "driver" ? <ShareDriverLink link={dialog.link} share={dialog.share} /> : <CopyLink link={dialog.link} label="Shipper link" />}
            </div>
            <DialogFooter>
              <Button onClick={() => setDialog(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <ConfirmDialog
        open={confirm === "delivered"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Mark this load delivered?"
        description="Tracking stops and the driver's app stops sending locations for this load. This can't be undone."
        confirmLabel="Mark delivered"
        onConfirm={() => outcome("delivered")}
      />
      {confirm === "cancel" && <CancelLoadDialog load={load} onClose={() => setConfirm(null)} onDone={() => void refresh()} />}
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete load ${load.reference}?`}
        description="Its locations and timeline are deleted too, and all its links stop working. This can't be undone."
        confirmLabel="Delete load"
        destructive
        onConfirm={async () => {
          try {
            await api(`/api/loads/${load.id}`, { method: "DELETE" });
            toast.success(`Load ${load.reference} deleted.`);
            // A full load of the list: the client cache would still show the deleted load.
            window.location.assign("/loads");
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
    </>
  );
}
