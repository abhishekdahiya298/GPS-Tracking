"use client";
import { CancelLoadDialog } from "../load-popups";
import { isLoadEnded } from "@rio-gps/core/loads";
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Link2, MapPin, MoreHorizontal, Pencil, Phone, Route, Send, Share2, Trash2, Truck, XCircle } from "lucide-react";
import Link from "next/link";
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
import { PaperworkPanel } from "./paperwork-panel";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { fmtDistanceM, LOAD_EVENT_LABEL, shortPlace } from "@/lib/load-meta";
import type { DriverShare, LoadDetailDto, LoadStopDto } from "@/lib/loads";
import type { SmsResult } from "@/lib/sms";
import { CopyLink, ShareDriverLink, SmsOutcome } from "../load-form";
import { LoadStatusCell } from "../loads-view";

const REFRESH_MS = 20_000;
type DetailTab = "overview" | "paperwork" | "timeline";

function StopCard({ title, color, stop, arrivedAt, departedAt }: { title: string; color: string; stop: LoadStopDto; arrivedAt?: string; departedAt?: string }) {
  const t = useTime();
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span aria-hidden="true" className="inline-block size-2.5 rounded-full" style={{ background: color }} />
        {title}
      </div>
      <p className="m-0 font-medium">{shortPlace(stop.name, stop.address)}</p>
      {shortPlace(stop.name, stop.address) !== stop.address && <p className="m-0 text-sm text-muted-foreground">{stop.address}</p>}
      <p className="m-0 text-sm">
        {stop.appointmentAt ? (
          <>
            Appointment <span className="tabular-nums">{t.dateTime(stop.appointmentAt)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">No appointment</span>
        )}
      </p>
      {(arrivedAt || departedAt) && (
        <p className="m-0 text-sm text-muted-foreground">
          {arrivedAt && <>Arrived {t.dateTime(arrivedAt)}</>}
          {arrivedAt && departedAt && " · "}
          {departedAt && <>Left {t.dateTime(departedAt)}</>}
        </p>
      )}
    </div>
  );
}

type LinkDialog = { kind: "driver"; link: string; sms: SmsResult | null; share: DriverShare } | { kind: "shipper"; link: string } | null;

export function LoadDetail({ initial, canWrite }: { initial: LoadDetailDto; canWrite: boolean }) {
  const t = useTime();
  const u = useUnits();
  const [load, setLoad] = useState(initial);
  const [confirm, setConfirm] = useState<"delivered" | "cancel" | "delete" | "driver-link" | null>(null);
  const [dialog, setDialog] = useState<LinkDialog>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<DetailTab>("overview");
  const [shipperBusy, setShipperBusy] = useState(false);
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

  const firstAt = (type: string) => load.events.find((e) => e.type === type)?.at;

  async function outcome(action: "delivered" | "cancel") {
    try {
      setLoad(await api<LoadDetailDto>(`/api/loads/${load.id}/status`, { method: "POST", json: { action } }));
      toast.success(action === "delivered" ? "Marked delivered. Tracking has stopped." : "Load cancelled. Tracking has stopped.");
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

  const actions = canWrite && (
    <>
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
              <DropdownMenuItem asChild>
                <Link href={`/loads/${load.id}/edit`}>
                  <Pencil className="size-4" aria-hidden="true" /> Edit load
                </Link>
              </DropdownMenuItem>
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
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => setConfirm("delete")}>
            <Trash2 className="size-4" aria-hidden="true" /> Delete load
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  const notice = load.status === "invited"
    ? { tone: "info" as const, title: "Waiting for the driver to accept.", text: load.inviteSentAt ? `Sent to their app ${t.dateTime(load.inviteSentAt)}.` : "If they don't have the app yet, send them the app link." }
    : load.sharingStopped
      ? { tone: "warning" as const, title: "The driver paused location sharing.", text: "Call them; tracking continues when they tap Resume." }
      : load.stale
        ? { tone: "warning" as const, title: "No location in 30 minutes.", text: load.trackingMode === "vehicle" ? "The tracker may be parked with the engine off, or out of coverage." : "Their phone may be offline; positions arrive when it reconnects." }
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
          <LoadMap pickup={load.pickup} delivery={load.delivery} trail={load.trail} position={ended ? null : load.lastPosition} label={`Map of load ${load.reference}`} className="rounded-none" />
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
                className={cn("relative h-9 cursor-pointer rounded-t-lg border-0 bg-transparent px-3 text-sm font-semibold", tab === k ? "text-[#0a2463] dark:text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {label}
                {tab === k && <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-[3px] rounded-t bg-[#12357f] dark:bg-primary" />}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === "overview" && (
              <div className="grid gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <LoadStatusCell load={load} />
                </div>
                {notice && (
                  <p role="status" className={cn("m-0 flex items-start gap-2 rounded-lg px-3 py-2 text-[13px]", notice.tone === "info" ? "bg-info-soft text-info" : "bg-warning-soft text-warning")}>
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <b className="font-semibold">{notice.title}</b> <span className="text-foreground/80">{notice.text}</span>
                    </span>
                  </p>
                )}
                <dl className="m-0 grid grid-cols-2 gap-2">
                  {(
                    [
                      ["Remaining", load.eta ? fmtDistanceM(load.eta.distanceM, u.system === "imperial") : ended ? (load.status === "delivered" ? "Delivered" : load.status === "cancelled" ? "Cancelled" : "Ended") : "—", Route],
                      [load.eta?.target === "pickup" ? "ETA to pickup" : "ETA", load.eta ? t.time(load.eta.at) : "—", Clock],
                      ["Deliver by", load.delivery.appointmentAt ? t.dateTime(load.delivery.appointmentAt) : "No appointment", CalendarClock],
                      ["Last location", load.lastPosition ? <RelativeTime key="rt" iso={load.lastPosition.at} /> : "None yet", MapPin]
                    ] as const
                  ).map(([label, value, Icon]) => (
                    <div key={label} className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2">
                      <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0">
                        <dd className="m-0 truncate text-[13.5px] font-semibold tabular-nums" style={label.startsWith("ETA") && load.eta?.late ? { color: "#b91c1c" } : undefined}>
                          {value}
                        </dd>
                        <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
                      </span>
                    </div>
                  ))}
                </dl>
                {load.endedAt && <p className="m-0 text-xs text-muted-foreground">Ended {t.dateTime(load.endedAt)}</p>}
                <div className="grid gap-3 rounded-xl border border-border p-3">
                  <StopCard title="Pickup" color="#0e7c66" stop={load.pickup} arrivedAt={firstAt("arrived_pickup")} departedAt={firstAt("departed_pickup")} />
                  <StopCard title="Delivery" color="#d81e2c" stop={load.delivery} arrivedAt={firstAt("arrived_delivery")} departedAt={firstAt("departed_delivery")} />
                </div>
                <div className="grid gap-1 text-sm">
                  {load.vehicle && (
                    <p className="m-0 flex items-center gap-1.5">
                      <Truck className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span>
                        Tracked by <span className="font-medium">{load.vehicle.name}</span>&apos;s RIO tracker
                      </span>
                    </p>
                  )}
                  <p className="m-0 font-medium">{load.driverName ?? "Driver"}</p>
                  {load.driverPhone && (
                    <a href={`tel:${load.driverPhone}`} className="inline-flex w-fit items-center gap-1.5 text-primary no-underline hover:underline">
                      <Phone className="size-3.5" aria-hidden="true" /> {load.driverPhone}
                    </a>
                  )}
                  {load.carrierName && <p className="m-0 text-muted-foreground">{load.carrierName}</p>}
                  {load.customerName && <p className="m-0 text-muted-foreground">For {load.customerName}</p>}
                  {load.status === "cancelled" && load.cancelReason && <p className="m-0 mt-1 rounded-lg bg-muted px-2.5 py-1.5">Cancelled: {load.cancelReason}</p>}
                  {load.notes && <p className="m-0 mt-1 whitespace-pre-wrap border-t border-border pt-2 text-muted-foreground">{load.notes}</p>}
                </div>
                {load.eta && <p className="m-0 text-[11.5px] text-muted-foreground">ETA is an estimate from distance and average truck speed.</p>}
              </div>
            )}
            {tab === "paperwork" && <PaperworkPanel loadId={load.id} reference={load.reference} canWrite={canWrite} compact />}
            {tab === "timeline" && (
              <ol className="m-0 grid list-none gap-3 p-0">
                {[...load.events].reverse().map((e, i) => (
                  <li key={`${e.type}-${e.at}-${i}`} className="grid gap-0.5 border-l-2 border-border pl-3 text-sm">
                    <span className="font-medium">
                      {LOAD_EVENT_LABEL[e.type] ?? e.type}
                      {e.actorName && <span className="font-normal text-muted-foreground"> · {e.actorName}</span>}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">{t.dateTime(e.at)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Card>
      </div>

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
