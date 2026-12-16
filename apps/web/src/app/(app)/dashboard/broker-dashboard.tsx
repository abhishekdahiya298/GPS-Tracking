import { stopTime, etaStop } from "@rio-gps/core/stop-time";
import { dateFormatter, type TimeFormat } from "@rio-gps/core/timezones";
import {
  AlarmClock,
  Bell,
  Box,
  CheckCircle2,
  Clock,
  FileText,
  Hourglass,
  Map as MapIcon,
  MapPinOff,
  Navigation,
  PackageCheck,
  PauseCircle,
  Phone,
  PieChart,
  Plus,
  Share2,
  Truck,
  Users,
  Zap,
  type LucideIcon
} from "lucide-react";
import Link from "next/link";
import { ColumnChart } from "@/components/app/charts";
import { IconTitle } from "@/components/app/icon-title";
import { LoadStatusPill } from "@/components/app/load-status-pill";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/format";
import type { CarrierStat, LoadActivity, LoadDashboard } from "@/lib/load-dashboard";
import { LOAD_EVENT_LABEL, loadLook, shortPlace } from "@/lib/load-meta";
import { unacceptedLoads } from "@/lib/load-attention-model";
import type { LoadSummaryDto } from "@/lib/loads";
import { AttentionList, StatusDonut, type AttentionItem } from "./dash-cards";
import { LoadsGlance } from "./loads-glance";
import { DashHeader, HeaderLink, QuickAction, Tile } from "./parts";

/**
 * Broker dashboard (A45): loads moved by any carrier. Same building blocks as the carrier
 * dashboard (A01): header, coloured tiles, a live map card, one status ring and a
 * "needs you" list with one action per row; then the week, the latest activity, today's
 * stops and how each carrier is doing.
 */

const lateBy = (m: number | null | undefined) => (!m || m <= 0 ? "Running late" : `Late ${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`}`);
const who = (l: LoadSummaryDto) => [l.carrierName, l.driverName].filter(Boolean).join(" · ");
const telHref = (phone: string | null, kind: "tel" | "sms", fallback: string) => (phone ? `${kind}:${phone.replace(/[^+\d]/g, "")}` : fallback);

function needsYou(d: LoadDashboard, now: number, canWrite: boolean): AttentionItem[] {
  const items: AttentionItem[] = d.attention.map(({ load: l, reason }) => {
    const open = `/loads/${l.id}`;
    // The load's status under its words; for people who can change loads it is the status menu.
    const extra = <LoadStatusPill load={l} canWrite={canWrite} />;
    if (reason === "late")
      return { key: l.id, tone: "red", icon: AlarmClock, title: `${l.reference} running late`, word: lateBy(l.eta?.lateByMinutes), sub: who(l), href: open, extra, action: { label: l.driverPhone ? "Call driver" : "Open", href: telHref(l.driverPhone, "tel", open) } };
    if (reason === "paused")
      return { key: l.id, tone: "orange", icon: PauseCircle, title: `${l.reference} sharing paused`, word: "Paused", sub: who(l), href: open, extra, action: { label: l.driverPhone ? "Text driver" : "Open", href: telHref(l.driverPhone, "sms", open) } };
    return { key: l.id, tone: "orange", icon: MapPinOff, title: `${l.reference} location off`, word: "Location", sub: who(l), href: open, extra, action: { label: l.driverPhone ? "Text driver" : "Open", href: telHref(l.driverPhone, "sms", open) } };
  });
  // One row per load: an unaccepted load that is already listed as late is not listed again.
  for (const l of unacceptedLoads(d.loads, new Set(items.map((i) => i.key)), now)) {
    items.push({ key: l.id, tone: "gray", icon: Clock, title: `${l.reference} not accepted`, word: "Waiting", sub: `${who(l) || "Driver"} · pickup ${shortPlace(l.pickup.name, l.pickup.address)}`, href: `/loads/${l.id}`, action: { label: "Resend", href: `/loads/${l.id}` } });
  }
  return items;
}

const EVENT_ICON: Record<string, { icon: LucideIcon; cls: string }> = {
  created: { icon: Plus, cls: "bg-primary-soft text-primary" },
  invite_sent: { icon: Phone, cls: "bg-primary-soft text-primary" },
  accepted: { icon: CheckCircle2, cls: "bg-success-soft text-success" },
  declined: { icon: AlarmClock, cls: "bg-danger-soft text-danger" },
  sharing_stopped: { icon: MapPinOff, cls: "bg-[#fff1e6] text-status-idle dark:bg-status-idle/15" },
  sharing_resumed: { icon: Navigation, cls: "bg-success-soft text-success" },
  delivered: { icon: PackageCheck, cls: "bg-success-soft text-success" },
  cancelled: { icon: AlarmClock, cls: "bg-muted text-muted-foreground" },
  paperwork_added: { icon: FileText, cls: "bg-success-soft text-success" },
  paperwork_reminder: { icon: Bell, cls: "bg-warning-soft text-warning" },
  packet_sent: { icon: Share2, cls: "bg-primary-soft text-primary" }
};

export function BrokerDashboard({
  hello,
  dateLabel,
  d,
  activity,
  carriers,
  canWrite,
  canTeam,
  canMap = true,
  canShare = true,
  timeZone,
  timeFormat,
  now
}: {
  hello: string;
  dateLabel: string;
  d: LoadDashboard;
  activity: LoadActivity[];
  carriers: CarrierStat[];
  canWrite: boolean;
  canTeam: boolean;
  /** The plan includes the live loads map / shipper links (a locked one is left out, not shown to hit a lock). */
  canMap?: boolean;
  canShare?: boolean;
  timeZone: string;
  timeFormat: TimeFormat;
  now: Date;
}) {
  const nowMs = now.getTime();
  const looks = d.loads.map((l) => ({ l, look: loadLook(l) }));
  const late = looks.filter((x) => x.look === "late").length;
  const off = looks.filter((x) => x.look === "off").length;
  const waiting = looks.filter((x) => x.look === "waiting").length;
  const fine = looks.filter((x) => x.look === "on_time").map((x) => x.l);
  const moving = d.counts.inTransit;
  const carriersNow = new Set(d.loads.map((l) => l.carrierName).filter(Boolean)).size;
  const deliveredToday = d.delivered.at(-1)?.count ?? 0;
  const items = needsYou(d, nowMs, canWrite);
  const f = dateFormatter(timeZone, timeFormat);
  const week = d.delivered.slice(-7);
  const weekTotal = week.reduce((a, x) => a + x.count, 0);
  const onTimePct = d.month.withAppointment > 0 ? Math.round((d.month.onTime / d.month.withAppointment) * 100) : null;

  // Where "Late" and "View all" lead: the live map, or the Late list when the plan has no map.
  const problems = canMap ? "/loads/map" : "/loads?chip=late";

  const sub = [dateLabel, `${moving} load${moving === 1 ? "" : "s"} moving${carriersNow ? ` with ${carriersNow} carrier${carriersNow === 1 ? "" : "s"}` : ""}`, items.length ? `${items.length} need${items.length === 1 ? "s" : ""} you` : "nothing needs you"].join(" · ");

  return (
    <>
      <DashHeader
        greeting={hello}
        sub={sub}
        actions={
          <>
            {canMap && (
              <HeaderLink href="/loads/map" icon={MapIcon}>
                Live loads map
              </HeaderLink>
            )}
            {canWrite && (
              <HeaderLink href="/loads/new" icon={Plus} primary>
                New load
              </HeaderLink>
            )}
          </>
        }
      />

      <section aria-label="Loads summary" className="stagger-in mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Active loads" value={d.active} icon={Box} look="blue" badge="All" href="/loads" />
        <Tile label="In transit" value={moving} total={d.active} totalNoun="active loads" icon={Truck} look="moving" href="/loads?chip=transit" />
        <Tile label="Late" value={late} total={d.active} totalNoun="active loads" icon={AlarmClock} look={late ? "alert" : "stopped"} href={problems} />
        <Tile label="Location off" value={off} total={d.active} totalNoun="active loads" icon={MapPinOff} look="orange" href={canMap ? "/loads/map" : "/loads"} />
        <Tile label="Waiting" value={waiting} total={d.active} totalNoun="active loads" icon={Hourglass} look="offline" hint="Driver has not accepted yet" href="/loads" />
        <Tile label="Delivered" value={deliveredToday} icon={PackageCheck} look="teal" badge="Today" href="/loads?chip=delivered&when=today" />
      </section>

      <div className={cn("mb-4 grid grid-cols-1 gap-4", canMap ? "xl:grid-cols-3" : "md:grid-cols-2")}>
        {canMap && <LoadsGlance initial={d.loads} className="xl:col-span-2 xl:row-span-2" />}
        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={PieChart}>Load status</IconTitle>
            <Link href="/loads" className="text-sm text-primary no-underline hover:underline">
              All
            </Link>
          </CardHeader>
          {d.active === 0 ? (
            <CardContent className="text-sm text-muted-foreground">No active loads right now.</CardContent>
          ) : (
            <StatusDonut
              total={d.active}
              noun={["load", "loads"]}
              parts={[
                { key: "transit", label: "In transit", color: "#15803d", value: fine.filter((l) => l.status === "in_transit").length, href: "/loads?chip=transit" },
                { key: "pickup", label: "To pickup", color: "#1d4ed8", value: fine.filter((l) => l.status === "tracking" || l.status === "at_pickup").length, href: "/loads" },
                { key: "delivery", label: "At delivery", color: "#6d28d9", value: fine.filter((l) => l.status === "at_delivery").length, href: "/loads?chip=atdelivery" },
                { key: "late", label: "Late", color: "#c81e2b", value: late, href: problems },
                { key: "off", label: "Location off", color: "#ea580c", value: off, href: canMap ? "/loads/map" : "/loads" },
                { key: "waiting", label: "Waiting", color: "#64748b", value: waiting, href: "/loads" }
              ].filter((p) => p.value > 0)}
            />
          )}
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={AlarmClock} tone="red">
              Needs you now
              {items.length > 0 && <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 align-middle text-xs font-semibold text-danger">{items.length}</span>}
            </IconTitle>
            <Link href={problems} className="text-sm text-primary no-underline hover:underline">
              View all
            </Link>
          </CardHeader>
          <AttentionList
            items={items.slice(0, 5)}
            empty={
              <p className="m-0 flex items-center gap-3 text-sm">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-success-soft text-success">
                  <CheckCircle2 className="size-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-semibold text-navy dark:text-foreground">Every load is on track</span>
                  <span className="text-muted-foreground">Late, silent and unaccepted loads show up here first.</span>
                </span>
              </p>
            }
          />
        </Card>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={Zap} tone="amber">
              Quick actions
            </IconTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2.5">
            {canWrite && <QuickAction href="/loads/new" icon={Plus} label="New load" hint="Pickup, delivery, driver" tone="navy" />}
            {canWrite && <QuickAction href="/loads/new" icon={Phone} label="Find a driver" hint="Look up a driver by phone" tone="green" />}
            {canShare && <QuickAction href="/loads" icon={Share2} label="Shipper link" hint="Send the shipper a live link" tone="purple" />}
            {canMap && <QuickAction href="/loads/map" icon={MapIcon} label="Loads map" hint="Every active load now" tone="navy" />}
            <QuickAction href="/loads?chip=delivered&when=any" icon={PackageCheck} label="Completed" hint="Delivered loads and packets" tone="amber" />
            {canTeam ? <QuickAction href="/settings/organization" icon={FileText} label="Paperwork" hint="What drivers must send" tone="red" /> : <QuickAction href="/loads" icon={Users} label="All loads" hint="Search and filter" tone="red" />}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={CheckCircle2} tone="green" sub={`${weekTotal} load${weekTotal === 1 ? "" : "s"}${onTimePct !== null ? ` · ${onTimePct}% on time this month` : ""}`}>
              Delivered, last 7 days
            </IconTitle>
          </CardHeader>
          <CardContent>
            <ColumnChart
              ariaLabel="Loads delivered per day, last 7 days"
              tableHeads={["Day", "Delivered"]}
              labelEvery={1}
              data={week.map((x) => ({ key: x.day, label: f.day(x.day).slice(0, 3), longLabel: f.day(x.day), value: x.count, valueLabel: `${x.count} load${x.count === 1 ? "" : "s"}` }))}
            />
          </CardContent>
        </Card>

        <Card className="min-w-0 md:col-span-2 xl:col-span-1">
          <CardHeader>
            <IconTitle icon={Bell} tone="amber">
              Latest activity
            </IconTitle>
          </CardHeader>
          {activity.length === 0 ? (
            <CardContent className="text-sm text-muted-foreground">Driver updates, paperwork and deliveries show up here.</CardContent>
          ) : (
            <ul className="m-0 list-none divide-y divide-border p-0">
              {activity.map((a) => {
                const ic = EVENT_ICON[a.type] ?? { icon: Navigation, cls: "bg-primary-soft text-primary" };
                const by = a.actorName ?? a.driverName;
                return (
                  <li key={a.id}>
                    <Link href={`/loads/${a.loadId}`} className="flex items-start gap-3 px-4 py-2.5 text-sm text-foreground no-underline hover:bg-primary-soft/40 sm:px-5">
                      <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg", ic.cls)}>
                        <ic.icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block leading-snug">
                          <strong className="font-semibold">{a.reference}</strong> {(LOAD_EVENT_LABEL[a.type] ?? a.type).replace(/^./, (c) => c.toLowerCase())}
                          {by ? <span className="text-muted-foreground"> · {by}</span> : null}
                        </span>
                        <span className="block text-xs text-muted-foreground">{relativeTime(a.at, nowMs, timeZone)}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TodayCard d={d} f={f} nowMs={nowMs} />
        <CarriersCard carriers={carriers} />
      </div>
    </>
  );
}

function stopPill(l: LoadSummaryDto, stop: "pickup" | "delivery", f: ReturnType<typeof dateFormatter>): { text: string; cls: string } | null {
  const ok = "bg-success-soft text-success";
  if (l.status === "invited") return { text: "Driver not accepted", cls: "bg-danger-soft text-danger" };
  if (!l.intermediateStops.length && stop === "pickup" && (l.status === "in_transit" || l.status === "at_delivery")) return { text: "Done", cls: ok };
  if ((stop === "pickup" && l.status === "at_pickup") || (stop === "delivery" && l.status === "at_delivery")) return { text: "At stop", cls: ok };
  if (l.eta && l.eta.target === stop) return { text: `ETA ${stopTime(etaStop(l), l.eta.at, f.timeFormat, true)}`, cls: l.eta.late ? "bg-danger-soft text-danger" : "bg-info-soft text-info" };
  return null;
}

function TodayCard({ d, f, nowMs }: { d: LoadDashboard; f: ReturnType<typeof dateFormatter>; nowMs: number }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <IconTitle icon={Clock} tone="blue" sub={d.today.length ? `${d.today.length} appointment${d.today.length === 1 ? "" : "s"} today` : undefined}>
          Today&apos;s pickups &amp; deliveries
        </IconTitle>
      </CardHeader>
      {d.today.length === 0 ? (
        <CardContent className="text-sm text-muted-foreground">No pickup or delivery appointments today.</CardContent>
      ) : (
        <ol className="m-0 list-none divide-y divide-border p-0">
          {d.today.slice(0, 8).map(({ load: l, stop, at, middleIndex }) => {
            const s = middleIndex == null ? l[stop] : l.intermediateStops[middleIndex]!;
            const index = middleIndex == null ? (stop === "pickup" ? 0 : l.intermediateStops.length + 1) : middleIndex + 1;
            const pill = !l.intermediateStops.length || l.stopIndex === index ? stopPill(l, stop, f) : null;
            return (
              <li key={`${l.id}-${middleIndex ?? stop}`}>
                <Link href={`/loads/${l.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm text-foreground no-underline hover:bg-primary-soft/40 sm:px-5">
                  <span className={cn("w-[7.5rem] shrink-0 whitespace-nowrap font-semibold tabular-nums", Date.parse(at) < nowMs ? "text-muted-foreground" : "text-navy dark:text-foreground")}>{stopTime(s, at, f.timeFormat, true)}</span>
                  <span className={cn("size-3.5 shrink-0 rounded-full border-[3px]", stop === "pickup" ? "border-stop-pickup" : "border-stop-delivery")} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <strong className="font-semibold">{l.reference}</strong> · {stop === "pickup" ? "Pickup" : "Delivery"} · {shortPlace(s.name, s.address)}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{who(l) || "No driver yet"}</span>
                  </span>
                  {pill && <span className={cn("shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", pill.cls)}>{pill.text}</span>}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

function CarriersCard({ carriers }: { carriers: CarrierStat[] }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <IconTitle icon={Users} tone="purple">
          Carriers · last 30 days
        </IconTitle>
        <Link href="/loads" className="text-sm text-primary no-underline hover:underline">
          All loads
        </Link>
      </CardHeader>
      {carriers.length === 0 ? (
        <CardContent className="text-sm text-muted-foreground">Add the carrier on a load to see how each one is doing.</CardContent>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm [&_td]:[overflow-wrap:anywhere]">
            <thead>
              <tr className="border-y border-border bg-canvas/60 text-left text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-5 py-2 font-semibold">Carrier</th>
                <th className="px-2 py-2 font-semibold">Loads</th>
                <th className="px-2 py-2 font-semibold">On time</th>
                <th className="px-2 py-2 font-semibold">Tracking</th>
                <th className="px-5 py-2 text-right font-semibold">PODs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {carriers.map((c) => {
                const pct = c.withAppointment > 0 ? Math.round((c.onTime / c.withAppointment) * 100) : null;
                const bar = pct === null ? "" : pct >= 90 ? "bg-status-moving" : pct >= 75 ? "bg-[#d97706]" : "bg-[#c81e2b]";
                const tracker = c.byTracker * 2 >= c.loads;
                const podsOk = c.delivered === 0 || c.pods >= c.delivered;
                return (
                  <tr key={c.carrier}>
                    <td className="max-w-[180px] truncate px-5 py-2.5 font-semibold text-navy dark:text-foreground">{c.carrier}</td>
                    <td className="px-2 py-2.5 tabular-nums">{c.loads}</td>
                    <td className="px-2 py-2.5">
                      {pct === null ? (
                        <span className="text-xs text-muted-foreground">No appointments</span>
                      ) : (
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                            <span className={cn("block h-full rounded-full", bar)} style={{ width: `${pct}%` }} />
                          </span>
                          <span className="text-xs font-semibold tabular-nums">{pct}%</span>
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", tracker ? "bg-success-soft text-success" : "bg-info-soft text-info")}>{tracker ? "Tracker" : "Driver app"}</span>
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums", podsOk ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
                        {c.pods}/{c.delivered}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
