"use client";
import { csvFile } from "@rio-gps/core/csv";
import { Segmented } from "@/components/ui/segmented";
import { stopTime, etaStop } from "@rio-gps/core/stop-time";
import { DRIVER_FRESH_MS, driverStatus } from "@rio-gps/core/driver-status";
/**
 * Driver profile (A42): who they are and what they're doing now, the load they're on (with a
 * map), 30-day numbers, load history, paperwork they sent and the vehicles they drove. Actions
 * (assign, new load, change driver, share, paperwork) open as popups on this page.
 */
import { BatteryMedium, Clock, Cpu, Download, FileText, History, IdCard, Map as MapIcon, MessageSquare, Navigation, Package, Pencil, Phone, Plus, Route, Share2, Smartphone, Truck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DriverDocsCard } from "./driver-docs-card";
import { useMemo, useState, type ReactNode } from "react";
import { LoadMap } from "@/components/app/load-map";
import { LoadStatusPill } from "@/components/app/load-status-pill";
import { RelativeTime } from "@/components/app/local-time";
import { useNow, useTime } from "@/components/app/time-context";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import type { DriverRecord, DriverRow } from "@/lib/drivers";
import { loadStatusLabel, shortPlace } from "@/lib/load-meta";
import type { LoadSummaryDto } from "@/lib/loads";
import { placeText, useAddressState } from "@/lib/use-address";
import { ChangeDriverDialog, PaperworkDialog, progress, ProgressLine, ShareLinkDialog, StopsTimeline } from "../../loads/load-popups";
import { NewLoadDialog } from "../../loads/new-load-dialog";
import { AssignLoadDialog } from "../assign-load-dialog";
import { APP_STATE } from "../driver-app-bits";
import { DriverFormDialog, type VehicleOption } from "../driver-form-dialog";
import { DriverAvatar } from "../drivers-view";
import { licenseDays } from "../licence-dialog";

type Tab = "overview" | "loads" | "miles" | "paperwork" | "vehicles";
type Range = 30 | 90 | 0;
const ENDED = ["delivered", "cancelled", "declined"];


export function DriverProfile({
  driver: d,
  record,
  miles,
  vehicleModel,
  paperworkLabels,
  vehicles,
  can,
  initialTab
}: {
  driver: DriverRow;
  record: DriverRecord;
  /** Loaded and empty miles, last 30 days (map distance; null when loads are not in the plan). */
  miles?: { loadedM: number; emptyM: number; estimated: boolean } | null;
  vehicleModel: string | null;
  paperworkLabels: Record<string, string>;
  vehicles: VehicleOption[];
  can: { update: boolean; loads: boolean; seeLoads: boolean; map: boolean; docs: boolean };
  /** "loads": open on the load history (the map's "Load history" link). */
  initialTab?: string;
}) {
  const router = useRouter();
  const t = useTime();
  const clock = useNow();
  const u = useUnits();
  const [tab, setTab] = useState<Tab>((initialTab === "loads" || initialTab === "miles") && can.seeLoads ? initialTab : "overview");
  const [range, setRange] = useState<Range>(30);
  const [popup, setPopup] = useState<null | { kind: "assign" | "new" | "edit" } | { kind: "driver" | "share" | "paperwork"; load: LoadSummaryDto }>(null);
  const refresh = () => router.refresh();
  const first = d.name.split(" ")[0] ?? d.name;
  const now = record.loads.find((l) => !ENDED.includes(l.status)) ?? null;
  const where = useAddressState(d.where?.latitude ?? null, d.where?.longitude ?? null, Boolean(d.vehicle?.moving));
  // One status with the Drivers list and the map (core driverStatus): the truck's tracker while it
  // reports, else the phone, whose speed counts only from a fresh fix (DRIVER_FRESH_MS). A 27-minute-
  // old "59 mph" is not "Driving" (bugs-matrix W-9).
  const st = driverStatus({ appState: d.app.state, lastReportAt: d.app.lastReportAt, position: d.where?.source === "phone" ? { at: d.where.at, speedKph: d.app.speedKph } : null, truck: d.vehicle?.live ?? null }, clock);
  const driving = st.key === "driving";
  const speed = st.source === "tracker" ? (d.vehicle?.speedKph ?? 0) : (d.app.speedKph ?? 0);
  const whereFresh = d.where ? clock - Date.parse(d.where.at) < DRIVER_FRESH_MS : false;
  const app = APP_STATE[d.app.state];

  // 30-day numbers from the load history.
  const since = (days: number) => clock - days * 86_400_000;
  const in30 = record.loads.filter((l) => Date.parse(l.createdAt) >= since(30) && l.status !== "cancelled");
  const delivered30 = in30.filter((l) => l.status === "delivered");
  const withAppt = delivered30.filter((l) => l.delivery.appointmentAt);
  const onTime = withAppt.filter((l) => !(l.delivered?.late ?? false)).length;
  const loadedMi = delivered30.reduce((a, l) => a + progress(l).total, 0);
  const missing = record.loads.filter((l) => l.status === "delivered" && (l.paperwork?.missing ?? 0) > 0);
  const history = useMemo(() => record.loads.filter((l) => range === 0 || Date.parse(l.createdAt) >= since(range)), [record.loads, range]); // eslint-disable-line react-hooks/exhaustive-deps
  const licDays = licenseDays(d.licenseExpiresOn, t.dayKey(clock));

  function exportCsv() {
    // Date in the company's zone, distance in the company's unit (progress() is in metres).
    const rows = history.map((l) => [l.reference, t.dayKey(l.createdAt), l.pickup.address, l.delivery.address, loadStatusLabel(l), Math.round(u.dist(progress(l).total / 1000)), l.paperwork ? `${l.paperwork.requiredDone} of ${l.paperwork.requiredCount}` : ""]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csvFile(["Load", "Date", "Pickup", "Delivery", "Status", u.distance === "mi" ? "Miles" : "Kilometres", "Docs"], rows)], { type: "text/csv;charset=utf-8" }));
    a.download = `${d.name.replace(/\W+/g, "-")}-loads.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <>
      {/* Header card */}
      <Card className="mb-4 flex flex-wrap items-center gap-4 p-5">
        <span className="relative">
          <DriverAvatar name={d.name} photo={{ id: d.id, version: d.photoVersion }} className="size-16 text-xl" />
          <span className="absolute bottom-0.5 right-0.5 size-4 rounded-full border-[3px] border-background" style={{ background: driving ? "#15803d" : app.color }} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="m-0 text-xs text-muted-foreground">
            <Link href="/drivers" className="text-primary no-underline hover:underline">
              Drivers
            </Link>{" "}
            / {d.name}
            {d.phone ? ` · ${d.phone}` : ""}
          </p>
          <h1 className="m-0 text-[28px] font-bold leading-9 tracking-tight text-navy dark:text-foreground">{d.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {d.status === "inactive" && <Pill tone="gray">Inactive</Pill>}
            {driving ? (
              <Pill tone="green" icon={Navigation}>
                Driving · {u.fmtSpeed(speed)}
              </Pill>
            ) : d.where && st.key === "stopped" ? (
              <Pill tone="purple">Stopped</Pill>
            ) : null}
            <Pill tone={d.app.state === "sharing" ? "blue" : d.app.state === "location_off" ? "red" : "gray"} icon={Smartphone}>
              {d.app.state === "sharing" ? "App on" : app.label}
            </Pill>
            {d.app.batteryPct != null && (
              <Pill tone={d.app.batteryPct < 20 ? "red" : "gray"} icon={BatteryMedium}>
                {d.app.batteryPct}%
              </Pill>
            )}
            {d.where?.source === "tracker" && d.vehicle && (
              <Pill tone="teal" icon={Cpu}>
                Followed by {d.vehicle.name} tracker
              </Pill>
            )}
            {d.where && (
              <Pill tone="gray" icon={Clock}>
                {whereFresh ? "Location" : "Last seen"} <RelativeTime iso={d.where.at} />
              </Pill>
            )}
          </div>
        </div>
        <div className="grid justify-items-end gap-2">
          <div className="flex flex-wrap justify-end gap-2">
            {d.phone && (
              <Button asChild variant="secondary" size="sm">
                <a href={`tel:${d.phone}`}>
                  <Phone /> Call
                </a>
              </Button>
            )}
            {d.phone && (
              <Button asChild variant="secondary" size="sm">
                <a href={`sms:${d.phone}`}>
                  <MessageSquare /> Message
                </a>
              </Button>
            )}
            {can.update && (
              <Button variant="secondary" size="sm" onClick={() => setPopup({ kind: "edit" })}>
                <Pencil /> Edit
              </Button>
            )}
          </div>
          {can.loads && d.status === "active" && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setPopup({ kind: "assign" })}>
                <Package /> Assign load
              </Button>
              <Button onClick={() => setPopup({ kind: "new" })}>
                <Plus /> New load
              </Button>
            </div>
          )}
        </div>
      </Card>

      {/* Facts */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Fact icon={Truck} tone="teal" label="Vehicle now" title={d.vehicle?.name ?? "No vehicle"} sub={d.vehicle ? [vehicleModel, d.assignedAt ? `since ${t.date(d.assignedAt)}` : null].filter(Boolean).join(" · ") : "Phone only"} />
        <Fact
          icon={IdCard}
          tone="amber"
          label="Licence"
          title={d.licenseNumber ?? "Not added"}
          sub={d.licenseExpiresOn ? `Valid to ${t.date(`${d.licenseExpiresOn}T12:00:00Z`)}` : "Add the expiry to get a reminder"}
          badge={licDays === null ? null : licDays < 0 ? { text: "Expired", tone: "red" } : licDays <= 30 ? { text: `${licDays} days`, tone: "amber" } : { text: "OK", tone: "green" }}
        />
        <Fact icon={Smartphone} tone="blue" label="Driver app" title={d.app.state === "sharing" ? "Sharing location" : app.label} sub={d.app.lastReportAt ? `Last report ${t.date(d.app.lastReportAt)} ${t.time(d.app.lastReportAt)}` : app.hint} />
        <Fact icon={Route} tone="purple" label="Last 7 days" title={u.fmtDist(record.week.distanceM / 1000, 0)} sub={`${Math.floor(record.week.drivingS / 3600)} h ${Math.round((record.week.drivingS % 3600) / 60)} min driving · ${record.week.trips} trips${record.week.speeding ? ` · ${record.week.speeding} speeding` : ""}`} />
      </div>

      {/* Tabs */}
      {/* Phones: the tabs scroll sideways and the two links wrap to their own line. */}
      <div className="mb-4 flex flex-wrap items-end gap-x-2 border-b border-border">
        <div role="tablist" aria-label="Driver" className="flex min-w-0 max-w-full gap-1 overflow-x-auto">
        {(
          [
            ["overview", "Overview", null],
            ...(can.seeLoads ? ([["loads", "Loads", record.loads.length], ["miles", "Miles", null]] as const) : []),
            ["paperwork", "Paperwork", record.documents.length],
            ["vehicles", "Vehicles driven", new Set(record.history.map((h) => h.vehicle.id)).size]
          ] as const
        ).map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k as Tab)} className={cn("shrink-0 cursor-pointer whitespace-nowrap border-0 border-b-2 bg-transparent px-3.5 py-2.5 text-[15px] font-semibold", tab === k ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {label}
            {n !== null && <span className="ml-1.5 tabular-nums text-muted-foreground">{n}</span>}
          </button>
        ))}
        </div>
        <span className="ml-auto flex items-center gap-1 self-center py-1">
          {(d.vehicle?.deviceId ?? d.app.phoneDeviceId) && (
            <Link href={`/trips?driver=${d.id}`} className="inline-flex items-center gap-1.5 px-2 text-sm font-semibold text-primary no-underline hover:underline">
              <History className="size-4" aria-hidden="true" /> Trip history
            </Link>
          )}
          {can.map && d.where && (
            <Link href={`/map?view=drivers`} className="inline-flex items-center gap-1.5 px-2 text-sm font-semibold text-primary no-underline hover:underline">
              <MapIcon className="size-4" aria-hidden="true" /> Live map
            </Link>
          )}
        </span>
      </div>

      {tab === "overview" && (
        <div className="grid gap-4">
          {can.seeLoads &&
            (now ? (
              <Card className="overflow-hidden">
                <div className="flex flex-wrap items-center gap-2.5 border-b border-border px-5 py-3.5">
                  <span className="grid size-9 place-items-center rounded-lg bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white">
                    <Package className="size-4" aria-hidden="true" />
                  </span>
                  <h2 className="m-0 text-base font-semibold">
                    Now on load{" "}
                    <Link href={`/loads/${now.id}`} className="text-primary no-underline hover:underline">
                      {now.reference}
                    </Link>
                  </h2>
                  <LoadStatusPill load={now} canWrite={can.loads} size="md" onChanged={refresh} />
                  {now.eta && <span className={cn("ml-auto text-base font-bold", now.eta.late ? "text-danger" : "text-success")}>ETA {stopTime(etaStop(now), now.eta.at, t.timeFormat, true)}{now.eta.late && now.eta.lateByMinutes ? ` · ${now.eta.lateByMinutes} min late` : ""}</span>}
                </div>
                <div className="grid gap-5 p-5 lg:grid-cols-2">
                  <div className="grid content-start gap-3">
                    <StopsTimeline load={now} />
                    <ProgressLine load={now} />
                    {now.lastPosition && <p className="m-0 -mt-1 text-xs text-muted-foreground">{placeText(where, now.lastPosition.latitude, now.lastPosition.longitude)}</p>}
                    <div className="flex flex-wrap gap-2">
                      <Button asChild>
                        <Link href={`/loads/${now.id}`}>
                          <Package /> Open load
                        </Link>
                      </Button>
                      <Button variant="secondary" onClick={() => setPopup({ kind: "share", load: now })}>
                        <Share2 /> Shipper link
                      </Button>
                      <Button variant="secondary" onClick={() => setPopup({ kind: "paperwork", load: now })}>
                        <FileText /> Paperwork
                      </Button>
                      {can.loads && (
                        <Button variant="secondary" onClick={() => setPopup({ kind: "driver", load: now })}>
                          Change driver
                        </Button>
                      )}
                    </div>
                  </div>
                  <LoadMap pickup={now.pickup} delivery={now.delivery} position={now.lastPosition ?? (d.where ? { latitude: d.where.latitude, longitude: d.where.longitude } : null)} className="h-[280px] overflow-hidden rounded-xl border border-border" label={`${now.reference} map`} />
                </div>
              </Card>
            ) : (
              <Card className="flex flex-wrap items-center gap-3 p-5">
                <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                  <Package className="size-5" aria-hidden="true" />
                </span>
                <p className="m-0 flex-1 text-sm">
                  <b>{first} has no load right now.</b> <span className="text-muted-foreground">{d.where ? `Last seen ${placeText(where, d.where.latitude, d.where.longitude)}.` : ""}</span>
                </p>
                {can.loads && d.status === "active" && (
                  <>
                    <Button variant="secondary" onClick={() => setPopup({ kind: "assign" })}>
                      <Package /> Assign load
                    </Button>
                    <Button onClick={() => setPopup({ kind: "new" })}>
                      <Plus /> New load
                    </Button>
                  </>
                )}
              </Card>
            ))}

          {can.seeLoads && (
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Stat icon={Package} tone="blue" value={String(in30.length)} label="Loads" sub="30 days" />
              <Stat icon={Clock} tone="green" value={withAppt.length ? `${Math.round((onTime / withAppt.length) * 100)}%` : "—"} label="On time" sub={withAppt.length ? `${onTime} of ${withAppt.length}` : "No appointments"} />
              {miles ? (
                <Link href="/drivers/miles" className="text-foreground no-underline" title="Every driver's miles, any period">
                  <Stat icon={Truck} tone="teal" value={u.fmtDist(miles.loadedM / 1000, 0)} label="Loaded" sub={`+ ${u.fmtDist(miles.emptyM / 1000, 0)} empty`} />
                </Link>
              ) : (
                <Stat icon={Truck} tone="teal" value={u.fmtDist(loadedMi / 1000, 0)} label="Loaded" sub="30 days, about" />
              )}
              <Stat icon={FileText} tone={missing.length ? "red" : "green"} value={missing.length ? `${missing.length} missing` : "All in"} label="Paperwork" sub={missing[0] ? `on ${missing[0].reference}` : "Delivered loads"} />
            </div>
          )}

          {can.seeLoads && <LoadHistory loads={history.slice(0, 5)} total={history.length} range={range} setRange={setRange} onExport={exportCsv} onAll={() => setTab("loads")} onPaperwork={(l) => setPopup({ kind: "paperwork", load: l })} />}
          {can.docs && <DriverDocsCard driverId={d.id} driverName={d.name} canWrite={can.update} />}
          <Documents docs={record.documents.slice(0, 6)} labels={paperworkLabels} total={record.documents.length} onAll={() => setTab("paperwork")} licence={{ number: d.licenseNumber, until: d.licenseExpiresOn, days: licDays }} />
        </div>
      )}
      {tab === "loads" && <LoadHistory loads={history} total={history.length} range={range} setRange={setRange} onExport={exportCsv} onPaperwork={(l) => setPopup({ kind: "paperwork", load: l })} />}
      {tab === "miles" && can.seeLoads && (
        // This driver's miles (owner, 2026-12-19): 30-day loaded/empty split, then the full statement with any period.
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat icon={Truck} tone="teal" value={u.fmtDist((miles?.loadedM ?? loadedMi) / 1000, 0)} label="Loaded" sub={miles ? "30 days" : "30 days, about"} />
            <Stat icon={Route} tone="amber" value={miles ? u.fmtDist(miles.emptyM / 1000, 0) : "—"} label="Empty" sub={miles ? "30 days" : "Not available"} />
            <Stat icon={Package} tone="blue" value={String(in30.length)} label="Loads" sub="30 days" />
            <Stat icon={Clock} tone="green" value={withAppt.length ? `${Math.round((onTime / withAppt.length) * 100)}%` : "—"} label="On time" sub={withAppt.length ? `${onTime} of ${withAppt.length}` : "No appointments"} />
          </div>
          <Card className="flex flex-wrap items-center gap-3 p-4">
            <span className="min-w-0 flex-1 text-sm text-muted-foreground">
              See every loaded and empty leg day by day, pick any week or month, fix a leg and download it.
            </span>
            <Button asChild>
              <Link href={`/drivers/miles/${d.id}`} className="no-underline">
                <Route /> Open miles statement
              </Link>
            </Button>
          </Card>
          <LoadHistory loads={history} total={history.length} range={range} setRange={setRange} onExport={exportCsv} onPaperwork={(l) => setPopup({ kind: "paperwork", load: l })} />
        </div>
      )}
      {tab === "paperwork" && (
        <div className="grid gap-4">
          {can.docs && <DriverDocsCard driverId={d.id} driverName={d.name} canWrite={can.update} />}
          <Documents docs={record.documents} labels={paperworkLabels} total={record.documents.length} licence={{ number: d.licenseNumber, until: d.licenseExpiresOn, days: licDays }} />
        </div>
      )}
      {tab === "vehicles" && (
        <Card className="overflow-hidden">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border bg-canvas/60 text-left text-2xs font-bold uppercase tracking-wide text-muted-foreground">
                <th className="px-5 py-2.5">Vehicle</th>
                <th className="px-2 py-2.5">From</th>
                <th className="px-2 py-2.5">To</th>
                <th className="px-5 py-2.5 text-right">Distance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {record.history.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-6 text-center text-muted-foreground">
                    No vehicles yet.
                  </td>
                </tr>
              )}
              {record.history.map((h) => (
                <tr key={h.id}>
                  <td className="px-5 py-2.5">
                    <Link href={`/vehicles/${h.vehicle.id}`} className="font-semibold text-primary no-underline hover:underline">
                      {h.vehicle.name}
                    </Link>
                  </td>
                  <td className="px-2 py-2.5">{t.date(h.assignedAt)}</td>
                  <td className="px-2 py-2.5">{h.unassignedAt ? t.date(h.unassignedAt) : <span className="font-semibold text-success">Now</span>}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{u.fmtDist(h.distanceM / 1000, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {popup?.kind === "assign" && (
        <AssignLoadDialog driver={{ id: d.id, name: d.name, phone: d.phone, vehicle: d.vehicle, hasTracker: Boolean(d.vehicle?.deviceId), position: d.where }} onClose={() => setPopup(null)} onDone={refresh} />
      )}
      {popup?.kind === "new" && (
        <NewLoadDialog
          driver={{ id: d.id, name: d.name, phone: d.phone, vehicle: d.vehicle ? { id: d.vehicle.id, name: d.vehicle.name } : null, hasTracker: Boolean(d.vehicle?.deviceId), hasApp: d.app.state !== "no_app" && d.app.state !== "signed_out", position: d.where, status: driving ? "driving" : "free now" }}
          onClose={() => setPopup(null)}
          onCreated={refresh}
        />
      )}
      {popup?.kind === "edit" && <DriverFormDialog open onOpenChange={(o) => !o && setPopup(null)} driver={d} vehicles={vehicles} onSaved={refresh} />}
      {popup?.kind === "driver" && <ChangeDriverDialog load={popup.load} onClose={() => setPopup(null)} onDone={refresh} />}
      {popup?.kind === "share" && <ShareLinkDialog load={popup.load} onClose={() => setPopup(null)} />}
      {popup?.kind === "paperwork" && <PaperworkDialog load={popup.load} canWrite={can.loads} onClose={() => setPopup(null)} />}
    </>
  );
}

const TONE = {
  green: "bg-success-soft text-success",
  blue: "bg-primary-soft text-primary",
  red: "bg-danger-soft text-danger",
  amber: "bg-warning-soft text-warning",
  gray: "bg-muted text-muted-foreground",
  purple: "bg-[#ede5fd] text-accent-purple dark:bg-white/10 dark:text-foreground",
  teal: "bg-[#dff3f0] text-[#0f766e] dark:bg-white/10 dark:text-foreground"
} as const;

function Pill({ tone, icon: Icon, children }: { tone: keyof typeof TONE; icon?: typeof Phone; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-semibold", TONE[tone])}>
      {Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}

function Fact({ icon: Icon, tone, label, title, sub, badge }: { icon: typeof Phone; tone: keyof typeof TONE; label: string; title: string; sub: string; badge?: { text: string; tone: keyof typeof TONE } | null }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg", TONE[tone])}>
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-2xs font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
        <span className="line-clamp-2 block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{title}</span>
        <span className="line-clamp-2 block text-xs text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>
      </span>
      {badge && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold", TONE[badge.tone])}>{badge.text}</span>}
    </Card>
  );
}

function Stat({ icon: Icon, tone, value, label, sub }: { icon: typeof Phone; tone: keyof typeof TONE; value: string; label: string; sub: string }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg", TONE[tone])}>
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="block text-2xl font-bold leading-7 tabular-nums text-navy dark:text-foreground">{value}</span>
        <span className="block truncate text-xs">
          <b>{label}</b> <span className="text-muted-foreground">· {sub}</span>
        </span>
      </span>
    </Card>
  );
}

function LoadHistory({ loads, total, range, setRange, onExport, onAll, onPaperwork }: { loads: LoadSummaryDto[]; total: number; range: Range; setRange: (r: Range) => void; onExport: () => void; onAll?: () => void; onPaperwork: (l: LoadSummaryDto) => void }) {
  const t = useTime();
  const u = useUnits();
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
        <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary">
          <History className="size-4" aria-hidden="true" />
        </span>
        <h2 className="m-0 text-base font-semibold">Load history</h2>
        <Segmented
          label="Range"
          className="ml-auto"
          value={range}
          onChange={setRange}
          options={[
            { value: 30, label: "30 days" },
            { value: 90, label: "90 days" },
            { value: 0, label: "All" }
          ]}
        />
        <Button size="sm" variant="secondary" onClick={onExport}>
          <Download /> Export CSV
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm [&_td]:[overflow-wrap:anywhere]">
          <thead>
            <tr className="border-b border-border bg-canvas/60 text-left text-2xs font-bold uppercase tracking-wide text-muted-foreground">
              <th className="px-5 py-2.5">Load · date</th>
              <th className="px-2 py-2.5">Pickup → delivery</th>
              <th className="px-2 py-2.5">Status</th>
              <th className="px-2 py-2.5">On time</th>
              <th className="px-2 py-2.5">Distance</th>
              <th className="px-2 py-2.5">Docs</th>
              <th className="px-5 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loads.length === 0 && (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-center text-muted-foreground">
                  No loads in this range.
                </td>
              </tr>
            )}
            {loads.map((l) => {
              const pw = l.paperwork;
              const delivered = l.status === "delivered";
              const noPod = delivered && pw && pw.missing > 0;
              return (
                <tr key={l.id} className="hover:bg-primary-soft/20">
                  <td className="px-5 py-2.5">
                    <b className="block text-navy dark:text-foreground">{l.reference}</b>
                    <span className="text-xs text-muted-foreground">
                      {t.date(l.createdAt)}
                      {l.carrierName ? ` · ${l.carrierName}` : ""}
                    </span>
                  </td>
                  <td className="max-w-[320px] px-2 py-2.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-ui">
                      <i className="size-2 shrink-0 rounded-full bg-status-moving" aria-hidden="true" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{shortPlace(l.pickup.name, l.pickup.address)}</span>
                      <span className="text-muted-foreground">→</span>
                      <i className="size-2 shrink-0 rounded-full bg-status-stopped" aria-hidden="true" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{shortPlace(l.delivery.name, l.delivery.address)}</span>
                    </span>
                  </td>
                  <td className="px-2 py-2.5">
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", delivered ? "bg-success-soft text-success" : ENDED.includes(l.status) ? "bg-muted text-muted-foreground" : "bg-primary-soft text-primary")}>{loadStatusLabel(l)}</span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-ui font-semibold">
                    {!ENDED.includes(l.status) && l.eta ? (
                      <span className={l.eta.late ? "text-danger" : "text-success"}>ETA {stopTime(etaStop(l), l.eta.at, t.timeFormat, true)}</span>
                    ) : delivered && l.delivered ? (
                      l.delivered.late ? (
                        <span className="text-danger">Late</span>
                      ) : (
                        <span className="text-success">On time</span>
                      )
                    ) : (
                      <span className="font-normal text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 tabular-nums">{u.fmtDist(progress(l).total / 1000, 0)}</td>
                  <td className="px-2 py-2.5">
                    {pw && pw.requiredCount > 0 ? (
                      <button type="button" onClick={() => onPaperwork(l)} className={cn("inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-xs font-semibold", noPod ? "bg-danger-soft text-danger" : pw.missing ? "bg-muted text-muted-foreground" : "bg-success-soft text-success")}>
                        <FileText className="size-3" aria-hidden="true" />
                        {noPod ? "Missing" : `${pw.requiredDone}/${pw.requiredCount}`}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-5 py-2.5 text-right">
                    <Link href={`/loads/${l.id}`} className="text-sm font-semibold text-primary no-underline hover:underline">
                      Open
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between border-t border-border px-5 py-2.5 text-xs text-muted-foreground">
        <span>
          {loads.length} of {total}
        </span>
        {onAll && total > loads.length && (
          <button type="button" onClick={onAll} className="cursor-pointer border-0 bg-transparent text-sm font-semibold text-primary hover:underline">
            See all loads →
          </button>
        )}
      </div>
    </Card>
  );
}

function Documents({ docs, labels, total, onAll, licence }: { docs: DriverRecord["documents"]; labels: Record<string, string>; total: number; onAll?: () => void; licence: { number: string | null; until: string | null; days: number | null } }) {
  const t = useTime();
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-5 py-3">
        <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary">
          <FileText className="size-4" aria-hidden="true" />
        </span>
        <h2 className="m-0 text-base font-semibold">Load paperwork from the app</h2>
        {onAll && total > docs.length && (
          <button type="button" onClick={onAll} className="ml-auto cursor-pointer border-0 bg-transparent text-sm font-semibold text-primary hover:underline">
            All {total}
          </button>
        )}
      </div>
      <div className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        {docs.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">Photos and documents the driver sends from the app show here.</p>
        ) : (
          <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 xl:grid-cols-6">
            {docs.map((doc) => {
              const img = doc.contentType.startsWith("image/");
              const src = `/api/loads/${doc.loadId}/documents/${doc.id}`;
              return (
                <li key={doc.id}>
                  <a href={src} target="_blank" rel="noreferrer" className="block text-foreground no-underline">
                    <span className="block h-20 overflow-hidden rounded-lg border border-border bg-muted">
                      {img ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span className="grid h-full place-items-center text-muted-foreground">
                          <FileText className="size-6" aria-hidden="true" />
                        </span>
                      )}
                    </span>
                    <span className="mt-1.5 block truncate text-ui font-semibold">{labels[doc.itemKey] ?? doc.fileName ?? "Document"}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {doc.reference} · {t.date(doc.at)}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
        <div className="rounded-xl bg-canvas/70 p-3.5">
          <p className="m-0 mb-2 text-ui font-semibold">Driver&apos;s own documents</p>
          <p className="m-0 flex items-center gap-2 text-ui">
            <IdCard className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1">Licence{licence.number ? ` ${licence.number}` : ""}</span>
            <span className="text-xs text-muted-foreground">{licence.until ? `to ${t.date(`${licence.until}T12:00:00Z`)}` : "no expiry"}</span>
            {licence.days !== null && <span className={cn("rounded-full px-2 py-0.5 text-2xs font-semibold", licence.days < 0 ? TONE.red : licence.days <= 30 ? TONE.amber : TONE.green)}>{licence.days < 0 ? "Expired" : licence.days <= 30 ? "Soon" : "OK"}</span>}
          </p>
        </div>
      </div>
    </Card>
  );
}
