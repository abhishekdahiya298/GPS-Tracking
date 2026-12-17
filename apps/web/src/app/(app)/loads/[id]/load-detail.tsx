"use client";
import { isLoadEnded } from "@rio-gps/core/loads";
import { AlertTriangle, Archive, ArchiveRestore, ArrowRight, Copy, Link2, MoreHorizontal, PackageCheck, PauseCircle, Pencil, Send, Share2, Trash2, Users, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { LoadMap } from "@/components/app/load-map";
import { LoadStatusPill } from "@/components/app/load-status-pill";
import { Breadcrumbs } from "@/components/app/page-header";
import { AppointmentBadge } from "@/components/app/stop-when";
import { useTime } from "@/components/app/time-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { isLoadLate, shortPlace } from "@/lib/load-meta";
import type { DriverShare, LoadDetailDto } from "@/lib/loads";
import type { SmsResult } from "@/lib/sms";
import { CopyLink, ShareDriverLink, SmsOutcome } from "../load-form";
import { CancelLoadDialog, ChangeDriverDialog } from "../load-popups";
import { fmtMinutes } from "../loads-view";
import { NewLoadDialog } from "../new-load-dialog";
import { EndedLoadDialog } from "./ended-load-dialog";
import { LoadInvoiceSlot } from "./load-invoice-slot";
import { LoadDetailsCard, LoadDriverCard, LoadStopsCard, LoadSummaryStrip, LoadTimelineCard, StopKindTag } from "./load-sections";
import { PaperworkPanel } from "./paperwork-panel";
import { TruckRoutePanel } from "./truck-route-panel";

const REFRESH_MS = 20_000;

type LinkDialog = { kind: "driver"; link: string; sms: SmsResult | null; share: DriverShare } | { kind: "shipper"; link: string } | null;

/**
 * One load on one page (A03). Top to bottom: the header (load number, the status as a control,
 * late or on time, route, actions), a summary strip, the map beside the stops and the driver, then
 * full-width Paperwork, and the Timeline beside Details (with the Invoice slot under Details).
 */
export function LoadDetail({ initial, canWrite, truckRouting = false, ownDrivers = false }: { initial: LoadDetailDto; canWrite: boolean; /** Truck-safe routes are on for this company. */ truckRouting?: boolean; /** A carrier whose own drivers haul its loads: "Change driver" is offered. */ ownDrivers?: boolean }) {
  const t = useTime();
  const [load, setLoad] = useState(initial);
  const [confirm, setConfirm] = useState<"delivered" | "cancel" | "delete" | "driver-link" | null>(null);
  const [editingEnded, setEditingEnded] = useState(false);
  const [dialog, setDialog] = useState<LinkDialog>(null);
  const [busy, setBusy] = useState(false);
  const [changingDriver, setChangingDriver] = useState(false);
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

  async function archive(on: boolean) {
    try {
      await api(`/api/loads/${load.id}/status`, { method: "POST", json: { action: on ? "archive" : "restore" } });
      toast.success(on ? `Load ${load.reference} archived. It's under Archived on the Loads list; its paperwork is kept.` : `Load ${load.reference} is back on the Loads list.`);
      void refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const canChangeDriver = canWrite && ownDrivers && !ended;
  const late = isLoadLate(load) && load.status !== "at_pickup" && load.status !== "at_delivery";
  const pw = load.paperwork;
  // Header buttons with words (⋯ apart): three of them make two rows on a phone, the first one full width.
  const mainActions = 1 + Number(!ended && load.trackingMode === "phone") + Number(load.status !== "cancelled" && load.status !== "declined");

  // Company clock, named: "Dec 10, 6:52 AM PST" (never an unlabelled time).
  const sent = load.inviteSentAt ? `Sent to their app ${t.dateTime(load.inviteSentAt)} ${t.abbr(load.inviteSentAt)}.` : null;
  const notice = load.startsLater
    ? { tone: "info" as const, title: "Starts later.", text: `${load.driverName?.split(" ")[0] ?? "The driver"} is on another load now; tracking starts when this one is next. ${sent ?? ""}`.trim() }
    : load.status === "invited"
      ? { tone: "info" as const, title: "Waiting for the driver to accept.", text: sent ?? "If they don't have the app yet, send them the app link." }
      : load.sharingStopped
        ? { tone: "warning" as const, title: "The driver paused location sharing.", text: "Call them; tracking continues when they tap Resume." }
        : null;

  const sections = [
    ["stops", "Stops"],
    ["driver", "Driver & carrier"],
    ["paperwork", pw && pw.requiredCount > 0 ? `Paperwork · ${pw.requiredDone}/${pw.requiredCount}` : "Paperwork"],
    ["timeline", `Timeline · ${load.events.length}`],
    ["details", "Details"]
  ] as const;

  return (
    <>
      {/* Header: what load, where it stands (the status is the control), and the main actions. */}
      <header className="mb-4 flex flex-wrap items-start gap-x-3 gap-y-3">
        <div className="min-w-0 flex-1 basis-0">
          <Breadcrumbs items={[{ label: "Loads", href: "/loads" }, { label: load.reference }]} />
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="m-0 min-w-0 text-2xl font-bold leading-8 tracking-tight text-navy [overflow-wrap:anywhere] dark:text-foreground">Load {load.reference}</h1>
            <LoadStatusPill load={load} canWrite={canWrite} size="lg" onChanged={() => void refresh()} />
            {late && <Badge tone="danger">Late</Badge>}
            {!late && !ended && load.eta && load.eta.lateByMinutes !== null && <Badge tone="success">On time</Badge>}
            {load.status === "delivered" && load.delivered && <Badge tone={load.delivered.late ? "danger" : "success"}>{load.delivered.late ? `${fmtMinutes(load.delivered.lateByMinutes)} late` : "On time"}</Badge>}
          </div>
          <p className="m-0 mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <StopKindTag kind="pickup" />
              <b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{shortPlace(load.pickup.name, load.pickup.address)}</b>
            </span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-label="to" />
            {load.intermediateStops.length > 0 && (
              <>
                <span className="rounded-full bg-muted px-2 py-px text-xs font-semibold text-muted-foreground">
                  {load.intermediateStops.length} more stop{load.intermediateStops.length === 1 ? "" : "s"}
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-label="to" />
              </>
            )}
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <StopKindTag kind="delivery" />
              <b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{shortPlace(load.delivery.name, load.delivery.address)}</b>
            </span>
            {load.customerName && <span className="text-muted-foreground">· for {load.customerName}</span>}
          </p>
          {/* What needs attention right now, in words. */}
          {(late || load.sharingStopped || load.stale) && !ended && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <AppointmentBadge load={load} />
              {load.sharingStopped && (
                <Badge tone="warning">
                  <PauseCircle className="size-3" aria-hidden="true" /> Driver paused
                </Badge>
              )}
              {load.stale && (
                <Badge tone="warning">
                  <AlertTriangle className="size-3" aria-hidden="true" /> No recent location
                </Badge>
              )}
            </div>
          )}
        </div>

        {canWrite && (
          <>
            {/* Phones: the buttons sit in one tidy row under the title; ⋯ stays beside the title. */}
            <div className={cn("order-3 grid w-full gap-2 sm:order-2 sm:flex sm:w-auto sm:shrink-0 sm:items-center sm:pt-5", mainActions === 3 ? "grid-cols-2 max-sm:[&>*:first-child]:col-span-2" : "auto-cols-fr grid-flow-col")}>
              {!ended && (
                <Button onClick={() => setEditing(true)} className="px-3 sm:px-4">
                  <Pencil aria-hidden="true" /> Edit load
                </Button>
              )}
              {/* A finished load: its details can still be corrected; the trip stays as it happened. */}
              {ended && (
                <Button variant="secondary" onClick={() => setEditingEnded(true)} className="px-3 sm:px-4">
                  <Pencil aria-hidden="true" /> Edit details
                </Button>
              )}
              {!ended && load.trackingMode === "phone" && (
                <Button variant="secondary" onClick={() => setConfirm("driver-link")} className="px-3 sm:px-4">
                  <Send aria-hidden="true" /> Send to driver
                </Button>
              )}
              {load.status !== "cancelled" && load.status !== "declined" && (
                <Button variant="secondary" onClick={() => void shipperLink()} loading={shipperBusy} className="px-3 sm:px-4">
                  <Share2 aria-hidden="true" /> Shipper link
                </Button>
              )}
            </div>
            <div className="order-2 shrink-0 pt-5 sm:order-3">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="icon" aria-label="More actions">
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-[230px]">
                  {canChangeDriver && (
                    <DropdownMenuItem onSelect={() => setChangingDriver(true)}>
                      <Users aria-hidden="true" /> Change driver
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(load.reference).then(() => toast.success("Load number copied."))}>
                    <Copy aria-hidden="true" /> Copy load number
                  </DropdownMenuItem>
                  {!ended && (
                    <>
                      <DropdownMenuSeparator />
                      {/* The stage itself is set from the status pill beside the title. */}
                      <DropdownMenuItem onSelect={() => setConfirm("delivered")}>
                        <PackageCheck aria-hidden="true" /> Mark as delivered
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setConfirm("cancel")}>
                        <XCircle aria-hidden="true" /> Cancel load
                      </DropdownMenuItem>
                    </>
                  )}
                  {load.hasShipperLink && (
                    <DropdownMenuItem onSelect={() => void revokeShipper()}>
                      <Link2 aria-hidden="true" /> Turn off shipper link
                    </DropdownMenuItem>
                  )}
                  {ended && (
                    <DropdownMenuItem onSelect={() => void archive(!load.archivedAt)}>
                      {load.archivedAt ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />} {load.archivedAt ? "Bring back to the list" : "Archive"}
                    </DropdownMenuItem>
                  )}
                  {/* Only a load that never started can be removed for good; one that ran is archived (it stays in the plan's count). */}
                  {load.canDelete !== false && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setConfirm("delete")}>
                        <Trash2 aria-hidden="true" /> Delete load
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </>
        )}
      </header>

      {notice && (
        <p role="status" className={cn("m-0 mb-4 flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm leading-snug", notice.tone === "info" ? "bg-info-soft text-info" : "bg-warning-soft text-warning")}>
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <b className="font-semibold">{notice.title}</b> <span className="text-foreground/80">{notice.text}</span>
          </span>
        </p>
      )}

      <LoadSummaryStrip load={load} />

      <nav aria-label="Sections of this load" className="mb-4 flex gap-1.5 overflow-x-auto pb-0.5">
        {sections.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="inline-flex h-8 shrink-0 items-center rounded-full border border-border bg-background px-3 text-ui font-semibold text-foreground no-underline shadow-card hover:bg-muted">
            {label}
          </a>
        ))}
      </nav>

      {/* Where it is: the map with the stops beside it (under it on a narrow screen). */}
      <div className="mb-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] 2xl:grid-cols-[minmax(0,1fr)_440px]">
        <Card className="h-[340px] overflow-hidden p-0 sm:h-[420px] lg:sticky lg:top-4 lg:h-[min(640px,calc(100dvh-120px))] lg:min-h-[440px]">
          <LoadMap middle={load.intermediateStops} pickup={load.pickup} delivery={load.delivery} trail={load.trail} position={ended ? null : load.lastPosition} label={`Map of load ${load.reference}`} className="rounded-none" route={routeLine} near={load.near} />
        </Card>
        <div className="grid min-w-0 gap-4">
          <LoadStopsCard load={load} />
          {truckRouting && !load.intermediateStops.length && <TruckRoutePanel loadId={load.id} canWrite={canWrite} ended={ended} onRoute={setRouteLine} />}
          <LoadDriverCard load={load} onChangeDriver={canChangeDriver ? () => setChangingDriver(true) : undefined} />
          {/* The load's invoice, near the people it is about (nothing when the plan or role has no invoicing). */}
          <LoadInvoiceSlot load={load} canWrite={canWrite} />
        </div>
      </div>

      <section id="paperwork" aria-label="Paperwork" className="mb-4 scroll-mt-4">
        <PaperworkPanel loadId={load.id} reference={load.reference} canWrite={canWrite} onTimelineChange={() => void refresh()} />
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] 2xl:grid-cols-[minmax(0,1fr)_440px]">
        <LoadTimelineCard load={load} />
        <div className="grid min-w-0 gap-4">
          <LoadDetailsCard load={load} />
        </div>
      </div>

      {changingDriver && <ChangeDriverDialog load={load} onClose={() => setChangingDriver(false)} onDone={() => void refresh()} />}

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
