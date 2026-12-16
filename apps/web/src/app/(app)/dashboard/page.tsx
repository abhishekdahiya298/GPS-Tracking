import { contextHasPermission, countFleet, units, type TenantContext, type Units } from "@rio-gps/core";
import { AlertTriangle, PieChart, Zap, CheckCircle2, CalendarClock, ArrowRight, Bell, BarChart3, Hexagon, Map as MapIcon, Navigation, Package, Plus, Route, Siren, Truck, Users, WifiOff, Wrench, ZapOff } from "lucide-react";
import Link from "next/link";
import { CHART_RANGES, type ChartRange } from "@/lib/daily-stats";
import { cache, Suspense } from "react";
import { LocalTime } from "@/components/app/local-time";
import { STATUS_THEME } from "@/components/app/status-chip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { alertMeta } from "@/lib/alert-meta";
import { listEvents } from "@/lib/alerts";
import { cn } from "@/lib/cn";
import { offlineThresholdSeconds } from "@/lib/env";
import { FLEET_STATE_META, drivingOnOwnBattery, fleetState, type FleetState } from "@/lib/fleet-status";
import { durationMin, relativeTime } from "@/lib/format";
import { listCurrentLocations, type CurrentDeviceLocation } from "@/lib/locations";
import { dueCounts } from "@/lib/maintenance";
import { renewalCounts } from "@/lib/renewals";
import { buildTripReport } from "@/lib/reports";
import { requireTenantPage, getUnacknowledgedAlertCount } from "@/lib/request-context";
import { FleetGlance } from "./fleet-glance";
import { StarterDashboard } from "./starter-dashboard";
import { DashHeader, greeting, HeaderLink, QuickAction, Tile } from "./parts";
import { AttentionList, StatusDonut, type AttentionItem } from "./dash-cards";
import { BrokerDashboard } from "./broker-dashboard";
import { ColumnChart } from "@/components/app/charts";
import { getFleetCharts } from "@/lib/daily-stats";
import { planAccessFor } from "@/lib/entitlements";
import { dateFormatter } from "@rio-gps/core/timezones";
import type { Feature } from "@rio-gps/core";
import { DeliveriesCard, LoadAttentionCard, LoadTiles, LoadUsageCard, TodayStopsCard } from "./loads-panels";
import { getCarrierStats, getLoadActivity, getLoadDashboard } from "@/lib/load-dashboard";
import { currentUsage } from "@/lib/plans";
import { FleetTrends, TrendsSkeleton } from "./fleet-trends";
import { IconTitle } from "@/components/app/icon-title";
import { deviceDisplayName } from "@/lib/device-name";
import { fleetMovingText, loadsSummaryText, tripsSinceText } from "@/lib/dashboard-model";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · RIO GPS" };

/** Trip summary covers the vehicles most recently seen, to keep the page fast on big fleets. */
const TRIP_SUMMARY_MAX_DEVICES = 25;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const rangeParam = Number((await searchParams).range);
  const chartDays: ChartRange = (CHART_RANGES as readonly number[]).includes(rangeParam) ? (rangeParam as ChartRange) : 30;
  const rc = await requireTenantPage("/dashboard");
  const { ctx, user, unitSystem } = rc;
  const u = units(unitSystem);
  const now = new Date();
  const can = (p: Parameters<typeof contextHasPermission>[1]) => contextHasPermission(ctx, p);
  // What the plan includes (A33B/C22): a locked feature's card is left out, not shown empty.
  const open = (f: Feature) => !ctx.lockedFeatures?.includes(f);
  const hasGps = can("locations.read") && open("live_map");
  const hasLoads = can("loads.read") && open("loads");
  const plan = await planAccessFor(ctx.organizationId);
  const menu = plan?.menu ?? "full";
  const brokerView = hasLoads && open("broker_dashboard") && (menu === "broker" || !hasGps);

  const [devices, unack, maint, renewals, recentAlerts, loadsDash, usage] = await Promise.all([
    can("locations.read") ? listCurrentLocations(ctx.organizationId, now, offlineThresholdSeconds()) : Promise.resolve([] as CurrentDeviceLocation[]),
    can("alerts.read") ? getUnacknowledgedAlertCount(ctx.organizationId) : Promise.resolve(0),
    can("maintenance.read") ? dueCounts(ctx.organizationId, now) : Promise.resolve(null),
    can("maintenance.read") ? renewalCounts(ctx.organizationId, now) : Promise.resolve(null),
    can("alerts.read") ? listEvents(ctx.organizationId, { limit: 5, unacknowledgedOnly: false }) : Promise.resolve([]),
    hasLoads ? getLoadDashboard(ctx.organizationId, rc.timeZone, now) : Promise.resolve(null),
    hasLoads && can("billing.read") ? currentUsage(ctx.organizationId, now) : Promise.resolve(null)
  ]);
  const [activity, carriers] = brokerView ? await Promise.all([getLoadActivity(ctx.organizationId, 6), getCarrierStats(ctx.organizationId, now)]) : [[], []];
  const loadUsage = usage?.plan?.modules.includes("loads") ? { loadsUsed: usage.loadsUsed, included: usage.plan.includedLoads, extraLoadCents: usage.plan.extraLoadCents } : null;
  const dateLabel = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: rc.timeZone }).format(now);
  const hello = `${greeting(now, rc.timeZone)}${(user.name || "").split(" ")[0] ? `, ${(user.name || "").split(" ")[0]}` : ""}`;
  const loadsSummary = loadsDash ? loadsSummaryText(loadsDash) : "";

  // Broker plan (A45): loads moved by any carrier.
  if (brokerView && loadsDash) {
    return (
      <>
        <BrokerDashboard hello={hello} dateLabel={dateLabel} d={loadsDash} activity={activity} carriers={carriers} canWrite={can("loads.write")} canTeam={can("users.manage")} canMap={open("loads_map")} canShare={open("shipper_links")} timeZone={rc.timeZone} timeFormat={rc.timeFormat} now={now} />
      </>
    );
  }

  // Loads without the broker dashboard in the plan: the simpler loads home.
  if (!hasGps && loadsDash) {
    return (
      <>
        <DashHeader greeting={hello} sub={`${dateLabel} · ${loadsSummary}${unack > 0 ? ` · ${unack} unread alert${unack === 1 ? "" : "s"}` : ""}`} actions={<>{open("loads_map") && <HeaderLink href="/loads/map" icon={MapIcon}>Loads map</HeaderLink>}{can("loads.write") && <HeaderLink href="/loads/new" icon={Plus} primary>New load</HeaderLink>}</>} />
        <div className="mb-5">
          <LoadTiles d={loadsDash} />
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          <div className="grid min-w-0 content-start gap-5 lg:col-span-3">
            <LoadAttentionCard d={loadsDash} canWrite={can("loads.write")} />
            <DeliveriesCard d={loadsDash} timeZone={rc.timeZone} timeFormat={rc.timeFormat} />
            {can("alerts.read") && <RecentAlertsCard alerts={recentAlerts} now={now} timeZone={rc.timeZone} canWrite={can("alerts.write")} emptyHint="Late, no-signal and delivery alerts will appear here." />}
          </div>
          <div className="grid min-w-0 content-start gap-5 lg:col-span-2">
            <TodayStopsCard d={loadsDash} timeZone={rc.timeZone} timeFormat={rc.timeFormat} />
            <LoadUsageCard used={loadUsage} />
            <Card>
              <CardHeader>
                <IconTitle icon={Zap}>Quick actions</IconTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
                {can("loads.write") && <QuickAction href="/loads/new" icon={Plus} label="New load" hint="Send it to the driver's app" tone="green" />}
                <QuickAction href="/loads/map" icon={MapIcon} label="Loads map" hint="Every active load now" tone="navy" />
                <QuickAction href="/loads" icon={Package} label="All loads" hint="Search, filter, share" tone="purple" />
                {can("users.manage") && <QuickAction href="/settings/team" icon={Users} label="Invite your team" hint="Dispatchers and viewers" tone="amber" />}
              </CardContent>
            </Card>
          </div>
        </div>
      </>
    );
  }

  /** GPS + Loads: the loads at a glance, between the fleet overview and the trends. */
  const loadsSection = loadsDash ? (
    <section aria-label="Loads" className="mt-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="m-0 flex items-center gap-2 text-lg font-semibold text-navy dark:text-foreground">
          <Package className="size-5" aria-hidden="true" /> Loads
          <span className="text-sm font-normal text-muted-foreground">{loadsSummary}</span>
        </h2>
        <Link href="/loads" className="text-sm text-primary no-underline hover:underline">
          All loads
        </Link>
      </div>
      <LoadTiles d={loadsDash} />
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <LoadAttentionCard d={loadsDash} limit={4} canWrite={can("loads.write")} />
        <TodayStopsCard d={loadsDash} timeZone={rc.timeZone} timeFormat={rc.timeFormat} />
      </div>
    </section>
  ) : null;

  const fixOpts = { nowMs: now.getTime(), offlineSeconds: offlineThresholdSeconds() };
  // Vehicle tiles count GPS trackers only, like Vehicles and the live map. A driver's phone is
  // a driver (Drivers page rule), never a vehicle with the tracker's "No signal" timing.
  const trackers = devices.filter((d) => d.kind !== "phone");
  const states = trackers.map((d) => ({ d, s: fleetState(d, fixOpts) }));
  const count = (s: FleetState) => states.filter((x) => x.s === s).length;
  // Tiles, donut and the live map chips all count with core countFleet, so they always agree.
  const tally = countFleet(states.map((x) => ({ kind: x.d.kind, state: x.s })));
  const firstName = (user.name || "").split(" ")[0];

  // New companies, and plans without GPS trackers (Free Basic): the same layout with a checklist.
  if (trackers.length === 0 || ctx.lockedFeatures?.includes("gps_trackers")) {
    return (
      <>
        <StarterDashboard ctx={ctx} hello={hello} orgName={rc.orgName} dateLabel={dateLabel} vehiclesOnMap={devices.filter((d) => d.location).length} movingNow={count("moving")} offlineSeconds={offlineThresholdSeconds()} loads={loadsDash} />
        {loadsDash && loadsDash.active > 0 ? loadsSection : null}
      </>
    );
  }

  const offline = states.filter((x) => x.s === "offline" || x.s === "never_seen");
  const attention: AttentionItem[] = [];
  if (open("maintenance") && maint && (maint.overdue > 0 || maint.dueSoon > 0))
    attention.push({ key: "maint", tone: maint.overdue ? "red" : "amber", icon: Wrench, title: maint.overdue ? `${maint.overdue} service item${maint.overdue === 1 ? "" : "s"} overdue` : `${maint.dueSoon} service item${maint.dueSoon === 1 ? "" : "s"} due soon`, word: "Maintenance", sub: maint.overdue && maint.dueSoon ? `${maint.dueSoon} more due soon` : "", href: "/maintenance", action: { label: "Plan service", href: "/maintenance" } });
  if (open("maintenance") && renewals && (renewals.overdue > 0 || renewals.dueSoon > 0))
    attention.push({ key: "renew", tone: renewals.overdue ? "red" : "amber", icon: CalendarClock, title: renewals.overdue ? `${renewals.overdue} renewal${renewals.overdue === 1 ? "" : "s"} expired` : `${renewals.dueSoon} renewal${renewals.dueSoon === 1 ? "" : "s"} due soon`, word: "Renewals", sub: "Plates, insurance, licences", href: "/maintenance/renewals", action: { label: "Update", href: "/maintenance/renewals" } });
  // Driving, but the tracker gets no truck power: its wire or fuse is off and it dies within hours.
  for (const { d } of states.filter((x) => x.s === "moving" && drivingOnOwnBattery(x.d, fixOpts)))
    attention.push({ key: `own-${d.deviceId}`, tone: "red", icon: ZapOff, title: d.vehicle?.name ?? deviceDisplayName(d.name, d.model), word: "No truck power", sub: "Driving on the tracker's own battery: check its power wire and fuse", href: `/map?focus=${d.deviceId}`, action: { label: "View", href: `/map?focus=${d.deviceId}` } });
  // Trucks whose own power to the tracker is gone: someone has to check the battery or the wire.
  const powerCut = states.filter((x) => x.s === "power_cut");
  for (const { d } of powerCut.slice(0, 2))
    attention.push({ key: `pwr-${d.deviceId}`, tone: "amber", icon: ZapOff, title: d.vehicle?.name ?? deviceDisplayName(d.name, d.model), word: "Power cut", sub: "Truck battery flat or switched off", href: `/map?focus=${d.deviceId}`, action: { label: "View", href: `/map?focus=${d.deviceId}` } });
  if (powerCut.length > 2) attention.push({ key: "pwr-more", tone: "amber", icon: ZapOff, title: `${powerCut.length - 2} more with power cut`, word: "Power cut", sub: "", href: "/vehicles?state=power_cut", action: { label: "List", href: "/vehicles?state=power_cut" } });
  for (const { d } of offline.slice(0, 2))
    attention.push({ key: `off-${d.deviceId}`, tone: "gray", icon: WifiOff, title: d.vehicle?.name ?? deviceDisplayName(d.name, d.model), word: "No signal", sub: d.lastSeenAt ? `last seen ${relativeTime(d.lastSeenAt, now.getTime(), rc.timeZone)}` : "never reported", href: `/map?focus=${d.deviceId}`, action: { label: "View", href: `/map?focus=${d.deviceId}` } });
  if (offline.length > 2) attention.push({ key: "off-more", tone: "gray", icon: WifiOff, title: `${offline.length - 2} more without signal`, word: "No signal", sub: "", href: "/vehicles?state=offline", action: { label: "List", href: "/vehicles?state=offline" } });
  if (loadsDash && loadsDash.counts.attention > 0)
    attention.push({ key: "loads", tone: "purple", icon: Siren, title: `${loadsDash.counts.attention} load${loadsDash.counts.attention === 1 ? "" : "s"} need${loadsDash.counts.attention === 1 ? "s" : ""} a look`, word: "Loads", sub: "Late, silent or paused", href: "/loads", action: { label: "Open", href: "/loads" } });

  return (
    <>
      <DashHeader
        greeting={`${greeting(now, rc.timeZone)}${firstName ? `, ${firstName}` : ""}`}
        sub={`${dateLabel} · ${fleetMovingText(tally.moving, tally.all)}${loadsDash ? ` · ${loadsSummary}` : ""}${unack > 0 ? ` · ${unack} unread alert${unack === 1 ? "" : "s"}` : ""}`}
        actions={
          <>
            {can("history.read") && open("reports") && (
              <HeaderLink href="/reports" icon={BarChart3}>
                Reports
              </HeaderLink>
            )}
            {menu === "full" && hasLoads && open("loads_map") && (
              <HeaderLink href="/loads/map" icon={Package}>
                Live loads map
              </HeaderLink>
            )}
            <HeaderLink href="/map" icon={MapIcon} primary>
              Open live map
            </HeaderLink>
          </>
        }
      />

      <section aria-label="Fleet summary" className={cn("stagger-in mb-4 grid grid-cols-2 gap-3 md:grid-cols-3", tally.power_cut > 0 ? "xl:grid-cols-6" : "xl:grid-cols-5")}>
        <Tile label="Total vehicles" value={tally.all} icon={Truck} look="total" badge="All live" hint={unack > 0 ? `${unack} unread alert${unack === 1 ? "" : "s"}` : "All tracked"} href="/vehicles" className="col-span-2 md:col-span-1" />
        <Tile label="Moving" value={tally.moving} total={tally.all} icon={Navigation} look="moving" href="/vehicles?state=moving" />
        <Tile label="Idling" value={tally.idle} total={tally.all} icon={STATUS_THEME.idle.icon} look="idle" hint="engine on" href="/vehicles?state=idle" />
        <Tile label="Stopped" value={tally.stopped} total={tally.all} icon={STATUS_THEME.stopped.icon} look="stopped" href="/vehicles?state=stopped" />
        {/* Every vehicle is in exactly one tile (core countFleet), so the tiles add up to the total. */}
        {tally.power_cut > 0 && <Tile label="Power cut" value={tally.power_cut} total={tally.all} icon={STATUS_THEME.power_cut.icon} look="power_cut" hint="truck power off" href="/vehicles?state=power_cut" />}
        <Tile label="No signal" value={tally.offline} total={tally.all} icon={STATUS_THEME.offline.icon} look="offline" href="/vehicles?state=offline" />
      </section>

      {/* A01: the live map is the big tile; status and alerts beside it; actions, distance and attention below. */}
      <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <FleetGlance
          initial={devices}
          offlineSeconds={offlineThresholdSeconds()}
          className="flex min-w-0 flex-col overflow-hidden md:col-span-2 xl:row-span-2"
          mapClassName="h-[320px] xl:h-auto xl:min-h-[400px] xl:flex-1"
        />
        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={PieChart}>Fleet status</IconTitle>
            <Link href="/vehicles" className="text-sm text-primary no-underline hover:underline">
              All
            </Link>
          </CardHeader>
          <StatusDonut
            total={tally.all}
            noun={["vehicle", "vehicles"]}
            parts={(tally.power_cut > 0 ? (["moving", "idle", "stopped", "power_cut", "offline"] as const) : (["moving", "idle", "stopped", "offline"] as const)).map((k) => ({
              key: k,
              label: k === "offline" ? "No signal" : FLEET_STATE_META[k].label,
              color: STATUS_THEME[k].color,
              href: `/vehicles?state=${k}`,
              value: tally[k]
            }))}
          />
        </Card>
        {can("alerts.read") && open("alerts") ? (
          <div className="min-w-0 [&>*]:h-full">
            <RecentAlertsCard alerts={recentAlerts.slice(0, 5)} now={now} timeZone={rc.timeZone} canWrite={can("alerts.write")} emptyHint={loadsDash ? "Speeding, zone, offline and load alerts will appear here." : "Speeding, zone and offline alerts will appear here."} />
          </div>
        ) : null}
        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={Zap} tone="amber">Quick actions</IconTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2.5">
            <QuickAction href="/map" icon={MapIcon} label="Live map" hint="Every vehicle now" tone="navy" />
            {can("vehicles.create") && open("vehicles") && <QuickAction href="/vehicles" icon={Plus} label="Add vehicle" hint="Vehicle, trailer or asset" tone="green" />}
            {can("vehicles.read") && open("drivers") && <QuickAction href="/drivers" icon={Users} label="Drivers" hint="Who drives what" tone="purple" />}
            {can("history.read") && open("reports") && <QuickAction href="/reports" icon={Route} label="Reports" hint="Trips, stops, miles" tone="amber" />}
            {can("geofences.write") && open("zones") && <QuickAction href="/geofences" icon={Hexagon} label="Zones" hint="Yards and sites" tone="purple" />}
            {hasLoads && can("loads.write") ? <QuickAction href="/loads/new" icon={Package} label="New load" hint="Track a shipment" tone="red" /> : can("alerts.write") && open("alerts") ? <QuickAction href="/alerts" icon={Bell} label="Alert rules" hint="Speed, zones, offline" tone="red" /> : null}
          </CardContent>
        </Card>
        {can("history.read") && open("trip_history") && (
          <Suspense fallback={<TripsSkeleton />}>
            <DistanceWeek organizationId={ctx.organizationId} timeZone={rc.timeZone} timeFormat={rc.timeFormat} u={u} now={now} />
          </Suspense>
        )}
        <Card className="min-w-0">
          <CardHeader>
            <IconTitle icon={AlertTriangle} tone="red">
              Needs attention
              {attention.length > 0 && <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 align-middle text-xs font-semibold text-danger">{attention.length}</span>}
            </IconTitle>
          </CardHeader>
          <AttentionList
            items={attention.slice(0, 4)}
            empty={
              <p className="m-0 flex items-center gap-3 text-sm">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-success-soft text-success">
                  <CheckCircle2 className="size-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-semibold text-navy dark:text-foreground">Nothing needs you</span>
                  <span className="text-muted-foreground">Service, renewals and silent trackers show up here.</span>
                </span>
              </p>
            }
          />
        </Card>
      </div>

      {can("history.read") && open("trip_history") && (
        <div className="mb-4">
          <Suspense fallback={<TripsSkeleton />}>
            <RecentTrips ctx={ctx} devices={devices} now={now} u={u} timeZone={rc.timeZone} timeFormat={rc.timeFormat} />
          </Suspense>
        </div>
      )}

      {loadsSection}

      {can("history.read") && open("reports") && (
        <Suspense fallback={<TrendsSkeleton />}>
          <FleetTrends organizationId={ctx.organizationId} u={u} canSeeAlerts={can("alerts.read")} now={now} days={chartDays} />
        </Suspense>
      )}
    </>
  );
}

/** A01 "Distance, last 7 days": miles (or km) per day from the daily summaries. */
async function DistanceWeek({ organizationId, timeZone, timeFormat, u, now }: { organizationId: string; timeZone: string; timeFormat: import("@rio-gps/core/timezones").TimeFormat; u: Units; now: Date }) {
  const charts = await getFleetCharts(organizationId, timeZone, now, 7);
  const f = dateFormatter(timeZone, timeFormat);
  const total = charts.mileage.reduce((a, x) => a + x.distanceKm, 0);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <IconTitle icon={BarChart3} tone="green" sub={u.fmtDist(total)}>
          Distance, last 7 days
        </IconTitle>
        <Link href="/reports" className="text-sm text-primary no-underline hover:underline">
          Reports
        </Link>
      </CardHeader>
      <CardContent>
        <ColumnChart
          ariaLabel="Distance driven per day, last 7 days"
          tableHeads={["Day", "Distance"]}
          labelEvery={1}
          data={charts.mileage.map((x) => ({ key: x.day, label: f.day(x.day).slice(0, 3), longLabel: f.day(x.day), value: u.dist(x.distanceKm), valueLabel: u.fmtDist(x.distanceKm) }))}
        />
      </CardContent>
    </Card>
  );
}

/** Latest alerts (fleet and load alerts alike), shared by every dashboard. */
function RecentAlertsCard({ alerts, now, timeZone, canWrite, emptyHint }: { alerts: Awaited<ReturnType<typeof listEvents>>; now: Date; timeZone: string; canWrite: boolean; emptyHint: string }) {
  return (
    <Card>
              <CardHeader>
                <IconTitle icon={Bell} tone="red">Recent alerts</IconTitle>
                <Link href="/alerts" className="text-sm text-primary no-underline hover:underline">
                  View all
                </Link>
              </CardHeader>
              {alerts.length === 0 ? (
                <CardContent className="flex flex-col items-center px-6 py-7 text-center">
                  <span className="relative grid size-14 place-items-center rounded-full bg-success-soft text-success">
                    <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-success/15 [animation-duration:2.6s] motion-reduce:hidden" />
                    <CheckCircle2 className="relative size-7" aria-hidden="true" />
                  </span>
                  <p className="m-0 mt-3 text-base font-semibold text-navy dark:text-foreground">You&apos;re all caught up</p>
                  <p className="m-0 mt-1 max-w-xs text-sm text-muted-foreground">No new alerts. {emptyHint}</p>
                  {canWrite && (
                    <Link href="/alerts" className="mt-3 text-sm font-medium text-primary no-underline hover:underline">
                      Manage alert rules
                    </Link>
                  )}
                </CardContent>
              ) : (
                <ul className="m-0 list-none divide-y divide-border p-0">
                  {alerts.map((a) => {
                    const m = alertMeta(a.type);
                    return (
                      <li key={a.id}>
                        <Link
                          href="/alerts"
                          className={cn(
                            "relative flex items-start gap-3 py-2.5 pl-5 pr-4 text-foreground no-underline transition-colors hover:bg-primary-soft/40 sm:pr-5",
                            "before:absolute before:inset-y-2 before:left-2 before:w-[3px] before:rounded-full",
                            m.severity === "high" ? "before:bg-danger" : m.severity === "medium" ? "before:bg-warning" : "before:bg-info"
                          )}
                        >
                          <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg", m.severity === "high" ? "bg-danger-soft text-danger" : m.severity === "medium" ? "bg-warning-soft text-warning" : "bg-info-soft text-info")}>
                            <AlertTriangle className="size-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1 text-sm">
                            <p className="m-0 line-clamp-2 leading-snug">
                              <strong className="font-semibold">{a.vehicleName ?? (a.ruleName.startsWith("Load ") ? a.ruleName : "A device")}</strong> {m.short}
                            </p>
                            <p className="m-0 mt-0.5 truncate text-xs text-muted-foreground" title={a.ruleName}>
                              {a.ruleName}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground">
                            <span className="whitespace-nowrap">{relativeTime(a.occurredAt, now.getTime(), timeZone)}</span>
                            {!a.acknowledgedAt && (
                              <span className="inline-flex items-center gap-1 font-medium text-danger">
                                <span className="size-1.5 rounded-full bg-danger" aria-hidden="true" />
                                New
                              </span>
                            )}
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
  );
}


/** Trips in the last 24 h for the most recently seen devices (bounded work). */
// cache(): the stat card and the list share one computation per request.
const tripsLast24h = cache(async (ctx: TenantContext, devices: CurrentDeviceLocation[], now: Date) => {
  const from = new Date(now.getTime() - 24 * 3600_000);
  const recent = devices
    .filter((d) => d.lastSeenAt && Date.parse(d.lastSeenAt) >= from.getTime())
    .sort((a, b) => Date.parse(b.lastSeenAt!) - Date.parse(a.lastSeenAt!))
    .slice(0, TRIP_SUMMARY_MAX_DEVICES);
  const reports = await Promise.all(recent.map((d) => buildTripReport(ctx.organizationId, d.deviceId, from, now, "UTC").then((r) => ({ d, r }))));
  const trips = reports.flatMap(({ d, r }) => r.trips.map((t) => ({ ...t, vehicle: d.vehicle?.name ?? deviceDisplayName(d.name, d.model), deviceId: d.deviceId })));
  return { trips: trips.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt)), partial: devices.length > TRIP_SUMMARY_MAX_DEVICES, from };
});

async function RecentTrips({ ctx, devices, now, u, timeZone, timeFormat }: { ctx: TenantContext; devices: CurrentDeviceLocation[]; now: Date; u: Units; timeZone: string; timeFormat: import("@rio-gps/core/timezones").TimeFormat }) {
  const { trips, partial, from } = await tripsLast24h(ctx, devices, now);
  const km = trips.reduce((a, t) => a + t.distanceKm, 0);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <IconTitle
          icon={Route}
          tone="green"
          sub={
            <>
              Last 24 hours · {trips.length} trip{trips.length === 1 ? "" : "s"} · {u.fmtDist(km)}
              {partial ? ` · ${TRIP_SUMMARY_MAX_DEVICES} most recently active vehicles` : ""}
            </>
          }
        >
          Recent trips
        </IconTitle>
        <Link href="/reports" className="text-sm text-primary no-underline hover:underline">
          Trip reports
        </Link>
      </CardHeader>
      {trips.length === 0 ? (
        <CardContent className="text-sm text-muted-foreground">No trips in the last 24 hours.</CardContent>
      ) : (
        <ul className="m-0 grid list-none p-0 [&>li]:border-b [&>li]:border-border [&>li:last-child]:border-b-0">
          {trips.slice(0, 6).map((t) => (
            <li key={`${t.deviceId}-${t.startAt}`}>
              <Link
                href={`/trips?device=${t.deviceId}&from=${encodeURIComponent(t.startAt)}&to=${encodeURIComponent(new Date(Date.parse(t.endAt) + 60_000).toISOString())}`}
                className="group flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm text-foreground no-underline transition-colors hover:bg-primary-soft/40 sm:px-5"
              >
                <span className="flex min-w-40 flex-1 items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-success-soft text-success">
                    <Route className="size-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{t.vehicle}</span>
                    <LocalTime iso={t.startAt} className="block text-xs text-muted-foreground" />
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs font-medium tabular-nums">
                  <span className="rounded-full bg-primary-soft px-2.5 py-1 text-primary">{u.fmtDist(t.distanceKm)}</span>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-foreground">{durationMin(t.durationMin)}</span>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-foreground">max {u.fmtSpeed(t.maxSpeedKph)}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <span className="sr-only">{tripsSinceText(from, timeZone, timeFormat)}</span>
    </Card>
  );
}

function TripsSkeleton() {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <CardTitle>Recent trips</CardTitle>
      </CardHeader>
      <div className="grid gap-3 p-5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-5 w-full" />
        ))}
      </div>
    </Card>
  );
}
