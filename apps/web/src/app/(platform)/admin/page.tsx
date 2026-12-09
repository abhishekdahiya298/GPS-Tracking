import { ink } from "@/lib/ink";
import { Activity, AlertTriangle, BarChart3, Boxes, Building2, CheckCircle2, CircleOff, Cpu, Database, Layers, Plus, Radio, ReceiptText, Server, ShieldCheck, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { IconTitle } from "@/components/app/icon-title";
import { LocalDate, RelativeTime } from "@/components/app/local-time";
import { StatusBadge } from "@/components/app/status-badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { hideDemoAccounts } from "@/lib/demo-pref";
import { getServerEnv, offlineThresholdSeconds } from "@/lib/env";
import { HideDemoToggle } from "./_shared/hide-demo-toggle";
import { ingestSnapshot } from "@/lib/ingest-stats";
import { getLiveHub } from "@/lib/live-hub";
import { Tile } from "@/app/(app)/dashboard/parts";
import { money } from "@/lib/plan-format";
import { periodOf, usageStatement } from "@/lib/plans";
import { getPlatformOverview, listActivity, type AttentionItem } from "@/lib/platform";
import { getPlatformPlanStats, type PlatformPlanStats } from "@/lib/platform-plans";
import { actionLabel } from "@/lib/platform-labels";
import { getReadyRedisPublisher } from "@/lib/redis";
import { getRequestContext } from "@/lib/request-context";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform · RIO GPS" };

async function timed<T>(fn: () => Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([fn(), new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);
}

export default async function PlatformOverviewPage() {
  const rc = await getRequestContext();
  if (rc.status === "unauthenticated") redirect("/login?next=/admin");
  if (!rc.user.isSuperAdmin) redirect("/dashboard");
  const env = getServerEnv();
  const now = new Date();
  const hideDemo = await hideDemoAccounts();

  const [o, activity, redisOk, lastPosition, revenue, plans] = await Promise.all([
    getPlatformOverview(offlineThresholdSeconds(env), now, hideDemo),
    listActivity({ page: 1, pageSize: 25, search: "", kind: "all", who: "platform" }),
    timed(async () => (await (await getReadyRedisPublisher()).ping()) === "PONG", 2000),
    timed(async () => {
      const [r] = await getDb().execute<{ at: Date | null }>(sql`select max(received_at) as at from location_history where received_at > now() - interval '1 day'`);
      return r?.at ? new Date(r.at).toISOString() : null;
    }, 3000),
    usageStatement(periodOf(now, "UTC"), undefined, now).catch(() => []),
    getPlatformPlanStats(offlineThresholdSeconds(env), now, hideDemo)
  ]);
  // Sign-ins are noise here; they stay in the activity log.
  const recentActivity = activity.items.filter((a) => !a.action.startsWith("auth.")).slice(0, 8);
  const ingest = ingestSnapshot();
  const live = getLiveHub().stats();
  const firstName = (rc.user.name || "").split(" ")[0];
  const onlinePct = o.trackers.total ? Math.round((o.trackers.online / o.trackers.total) * 100) : 0;
  const silent = o.trackers.silent24h + o.trackers.never;
  const simIssues = o.inventory.simsActiveUnused + o.inventory.simsDeployedNotActive;
  const revenueCents = revenue.filter((l) => l.billed).reduce((t, l) => t + l.amounts.totalCents, 0);
  const positionsFresh = lastPosition ? now.getTime() - new Date(lastPosition).getTime() < 15 * 60_000 : false;

  return (
    <>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[linear-gradient(150deg,#2456d6,#0a2463)] text-white shadow-card">
            <ShieldCheck className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="m-0 text-2xl font-semibold tracking-tight text-navy dark:text-foreground">{firstName ? `Hello, ${firstName}` : "Platform overview"}</h1>
            <p className="m-0 mt-0.5 text-sm text-muted-foreground">
              {o.customers.active} active customer{o.customers.active === 1 ? "" : "s"} · {o.trackers.online} of {o.trackers.total} trackers online
              {o.attention.length > 0 ? ` · ${o.attention.length} need${o.attention.length === 1 ? "s" : ""} a look` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HideDemoToggle hidden={hideDemo} />
          <Link href="/admin/customers?new=1" className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground no-underline shadow-card hover:bg-primary/90">
            <Plus className="size-4" aria-hidden="true" /> New customer
          </Link>
        </div>
      </header>

      <section aria-label="Platform summary" className="stagger-in mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile href="/admin/customers" icon={Building2} look="total" label="Customers" value={o.customers.active} hint={`${o.customers.newLast30} new in 30 days${o.customers.suspended ? ` · ${o.customers.suspended} suspended` : ""}`} />
        <Tile href="/admin/trackers?state=online" icon={Radio} look="moving" label="Trackers online" value={o.trackers.online} total={o.trackers.total} totalNoun="trackers" />
        <Tile href="/admin/trackers?state=silent" icon={CircleOff} look={silent > 0 ? "idle" : "offline"} label="Silent 24 h+" value={silent} hint={o.trackers.never ? `${o.trackers.never} never reported` : silent ? "Not heard from" : "All reporting"} />
        <Tile href="/admin/customers?sort=members&direction=desc" icon={Users} look="teal" label="Customer users" value={o.users.total} hint={`${o.users.signedInLast7} signed in this week`} />
        <Tile href="/admin/billing" icon={ReceiptText} look="purple" label="This month (est.)" value={money(revenueCents)} hint="Usage & billing" className="col-span-2 md:col-span-1" />
      </section>

      <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <IconTitle icon={AlertTriangle}>Needs attention</IconTitle>
            <Link href="/admin/customers" className="text-sm font-medium text-primary no-underline hover:underline">
              All customers
            </Link>
          </CardHeader>
          {o.attention.length === 0 ? (
            <CardContent className="flex flex-col items-center py-10 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-success-soft text-success">
                <CheckCircle2 className="size-6" aria-hidden="true" />
              </span>
              <p className="m-0 mt-3 font-semibold text-navy dark:text-foreground">Every customer looks healthy</p>
              <p className="m-0 mt-1 max-w-xs text-sm text-muted-foreground">Silent trackers, customers without trackers and customers nobody uses show up here.</p>
            </CardContent>
          ) : (
            <ul className="m-0 grid list-none gap-2 p-3 pt-0">
              {o.attention.slice(0, 6).map((a) => {
                const look = ATTENTION[a.issue];
                return (
                  <li key={a.id} className="relative flex min-h-[60px] items-center gap-3 overflow-hidden rounded-xl border py-2.5 pl-4 pr-3" style={{ borderColor: `${look.color}30`, background: `linear-gradient(110deg, transparent 38%, ${look.color}12)` }}>
                    <span aria-hidden="true" className="absolute inset-y-2.5 left-0 w-1 rounded-r" style={{ background: look.color }} />
                    <span className="grid size-9 shrink-0 place-items-center rounded-[11px] text-white" style={{ background: `linear-gradient(150deg, ${look.color}cc, ${look.color})` }}>
                      <look.Icon className="size-4" aria-hidden="true" />
                    </span>
                    <Link href={`/admin/customers/${a.id}`} className="min-w-0 flex-1 text-foreground no-underline hover:underline">
                      <span className="block truncate text-ui font-semibold">{a.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        <b style={{ color: ink(look.color) }}>{look.tag}</b> · {a.detail}
                      </span>
                    </Link>
                    <Link href={`/admin/customers/${a.id}${look.hash}`} className="inline-flex h-8 shrink-0 items-center rounded-md border border-border bg-background px-3 text-ui font-semibold text-foreground no-underline hover:border-primary/40">
                      {look.action}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <IconTitle icon={Server}>System health</IconTitle>
          </CardHeader>
          <CardContent className="grid gap-2 pt-0">
            <Health label="Database" ok value="Connected" icon={Database} />
            <Health label="Live updates" ok={redisOk === true} value={redisOk ? "Connected" : "Not reachable"} icon={Activity} />
            <Health label="GPS server" ok={positionsFresh} warn={!positionsFresh} value={lastPosition ? <>Last position <RelativeTime iso={lastPosition} /></> : "None in 24 h"} icon={Radio} />
            <Health label="Live map viewers" ok value={`${live.listeners} open now`} icon={Users} />
            {Object.keys(ingest.totals).length > 0 && (
              <p className="m-0 mt-1 text-xs text-muted-foreground">
                Since this server started (<RelativeTime iso={ingest.since} />): {ingest.totals.stored ?? 0} positions stored
                {ingest.totals.unknown_device ? `, ${ingest.totals.unknown_device} from unregistered trackers` : ""}
                {ingest.totals.store_failed ? `, ${ingest.totals.store_failed} failed` : ""}.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <IconTitle icon={Boxes}>Inventory</IconTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2.5 pt-0">
            <MiniStat href="/admin/trackers?state=stock" label="Trackers in stock" value={o.inventory.inStock} color="#0369a1" />
            <MiniStat
              href={simIssues > 0 ? "/admin/sims?view=attention" : "/admin/trackers?state=nosim"}
              label={simIssues > 0 ? "SIMs to fix" : "Without SIM"}
              value={simIssues > 0 ? simIssues : o.inventory.deployedNoSim}
              color="#b91c1c"
            />
            <MiniStat href="/admin/leads" label="New leads" value={o.newLeads} color="#6d28d9" />
            <MiniStat label="Loads in progress" value={o.loadsActive} color="#15803d" />
          </CardContent>
        </Card>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <PlansCard plans={plans} />
        <SignupsCard plans={plans} now={now} />
        <TrackerDaysCard days={plans.trackerDays} total={o.trackers.total} />
      </div>

      <CustomersCard customers={plans.customers} />

      <div className="grid grid-cols-1 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <IconTitle icon={Activity}>Recent platform activity</IconTitle>
            <Link href="/admin/activity" className="text-sm font-medium text-primary no-underline hover:underline">
              Activity log
            </Link>
          </CardHeader>
          {recentActivity.length === 0 ? (
            <CardContent className="text-sm text-muted-foreground">Nothing yet. Customer, tracker and access changes made by platform admins appear here.</CardContent>
          ) : (
            <ul className="m-0 list-none divide-y divide-border p-0">
              {recentActivity.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-2.5 text-sm sm:px-5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        <strong className="font-medium">{actionLabel(a.action)}</strong>
                        {a.customerName && (
                          <>
                            {" · "}
                            {a.customerId ? (
                              <Link href={`/admin/customers/${a.customerId}`} className="text-foreground no-underline hover:underline">
                                {a.customerName}
                              </Link>
                            ) : (
                              a.customerName
                            )}
                          </>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{a.actorName ?? "System"}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      <RelativeTime iso={a.at} />
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

const ATTENTION: Record<AttentionItem["issue"], { color: string; tag: string; action: string; hash: string; Icon: typeof Cpu }> = {
  no_trackers: { color: "#1d4ed8", tag: "Setup", action: "Add tracker", hash: "#trackers", Icon: Cpu },
  all_silent: { color: "#c2410c", tag: "Trackers", action: "Review", hash: "#trackers", Icon: CircleOff },
  some_silent: { color: "#c2410c", tag: "Trackers", action: "Review", hash: "#trackers", Icon: CircleOff },
  never_signed_in: { color: "#7c3aed", tag: "Users", action: "Resend invite", hash: "#users", Icon: Users },
  inactive_users: { color: "#7c3aed", tag: "Users", action: "Review", hash: "#users", Icon: Users },
  suspended: { color: "#b91c1c", tag: "Account", action: "Review", hash: "", Icon: AlertTriangle }
};

function MiniStat({ href, label, value, color }: { href?: string; label: string; value: number; color: string }) {
  const body = (
    <>
      <span className="block text-xs font-medium leading-4 text-muted-foreground">{label}</span>
      <span className="mt-1 block text-2xl font-bold tabular-nums" style={{ color: ink(color) }}>
        {value}
      </span>
    </>
  );
  const cls = "block rounded-xl border border-border bg-background p-3 text-foreground no-underline";
  return href ? (
    <Link href={href} className={cn(cls, "hover:border-primary/40")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Health({ label, ok, warn, value, icon: Icon }: { label: string; ok: boolean; warn?: boolean; value: ReactNode; icon: typeof Cpu }) {
  const color = ok ? "#15803d" : warn ? "#b45309" : "#b91c1c";
  return (
    <div className="relative flex items-center gap-3 overflow-hidden rounded-xl border py-2 pl-4 pr-3" style={{ borderColor: `${color}30`, background: `linear-gradient(110deg, transparent 38%, ${color}12)` }}>
      <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r" style={{ background: color }} />
      <span className="grid size-9 shrink-0 place-items-center rounded-[11px] text-white" style={{ background: color }}>
        {ok ? <CheckCircle2 className="size-4" aria-hidden="true" /> : <Icon className="size-4" aria-hidden="true" />}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-ui font-semibold">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{value}</span>
      </span>
    </div>
  );
}

const MENU_COLOR: Record<string, string> = { carrier: "#0f766e", broker: "#6d28d9", full: "#15803d" };
const SLICE_COLORS = ["#1d4ed8", "#0f766e", "#6d28d9", "#15803d", "#d97706", "#94a3b8", "#be185d"];

function PlansCard({ plans }: { plans: PlatformPlanStats }) {
  const total = plans.byPlan.reduce((t, p) => t + p.customers, 0);
  let acc = 0;
  const stops = plans.byPlan.map((p, i) => {
    const c = SLICE_COLORS[i % SLICE_COLORS.length];
    const from = total ? (acc / total) * 100 : 0;
    acc += p.customers;
    return `${c} ${from}% ${total ? (acc / total) * 100 : 0}%`;
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <IconTitle icon={Layers}>Customers by plan</IconTitle>
        <Link href="/admin/plans" className="text-sm font-medium text-primary no-underline hover:underline">
          Plans
        </Link>
      </CardHeader>
      <CardContent className="flex items-center gap-5 pt-0">
        <div className="grid size-28 shrink-0 place-items-center rounded-full" style={{ background: total ? `conic-gradient(${stops.join(",")})` : "var(--color-muted)" }}>
          <div className="grid size-[76px] place-items-center rounded-full bg-card text-center">
            <div>
              <b className="block text-2xl text-navy dark:text-foreground">{total}</b>
              <span className="text-2xs text-muted-foreground">customers</span>
            </div>
          </div>
        </div>
        <ul className="m-0 grid min-w-0 flex-1 list-none gap-2 p-0 text-sm">
          {plans.byPlan.map((p, i) => (
            <li key={p.planName} className="flex items-center gap-2">
              <i aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: SLICE_COLORS[i % SLICE_COLORS.length] }} />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.planName}</span>
              <b className="tabular-nums">{p.customers}</b>
            </li>
          ))}
          {plans.byPlan.length === 0 && <li className="text-muted-foreground">No customers yet.</li>}
        </ul>
      </CardContent>
    </Card>
  );
}

function SignupsCard({ plans, now }: { plans: PlatformPlanStats; now: Date }) {
  const days = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 86_400_000));
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <IconTitle icon={UserPlus}>Sign-ups &amp; trials</IconTitle>
        <Link href="/admin/signup" className="text-sm font-medium text-primary no-underline hover:underline">
          Sign-up settings
        </Link>
      </CardHeader>
      <CardContent className="grid gap-3 pt-0">
        <div className="grid grid-cols-2 gap-2">
          <span className="grid rounded-xl bg-primary-soft px-3 py-2">
            <b className="text-xl text-primary">{plans.signups7d}</b>
            <span className="text-xs font-semibold text-primary">New this week</span>
          </span>
          <span className="grid rounded-xl bg-warning-soft px-3 py-2">
            <b className="text-xl text-warning">{plans.onTrial}</b>
            <span className="text-xs font-semibold text-warning">On trial</span>
          </span>
        </div>
        {plans.trials.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">No trials running. Give one from a customer&apos;s page.</p>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {plans.trials.slice(0, 4).map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2">
                <Link href={`/admin/customers/${t.id}`} className="min-w-0 flex-1 text-foreground no-underline hover:underline">
                  <span className="block truncate text-ui font-semibold">{t.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{t.planName} trial</span>
                </Link>
                <StatusBadge tone={days(t.endsAt) <= 7 ? "warning" : "neutral"} label={`Ends in ${days(t.endsAt)} d`} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function TrackerDaysCard({ days, total }: { days: { day: string; reporting: number }[]; total: number }) {
  const max = Math.max(1, ...days.map((d) => d.reporting));
  const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <IconTitle icon={BarChart3}>Trackers moving, 14 days</IconTitle>
        <span className="text-xs text-muted-foreground">of {total} installed</span>
      </CardHeader>
      <CardContent className="pt-0">
        <div className="flex h-36 items-end gap-1.5" role="img" aria-label={`Trackers that moved each day, last 14 days: ${days.map((d) => d.reporting).join(", ")}`}>
          {days.map((d, i) => (
            <div key={d.day} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${short(d.day)}: ${d.reporting}`}>
              <span className="text-2xs font-semibold tabular-nums text-muted-foreground">{d.reporting}</span>
              <div className={cn("w-full rounded-t-md", i === days.length - 1 ? "bg-[linear-gradient(180deg,#22c55e,#15803d)]" : "bg-[linear-gradient(180deg,#3b6fe0,#12357f)]")} style={{ height: `${Math.max(4, (d.reporting / max) * 100)}px` }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{days[0] ? short(days[0].day) : ""}</span>
          <span>Today</span>
        </div>
      </CardContent>
    </Card>
  );
}

function CustomersCard({ customers }: { customers: PlatformPlanStats["customers"] }) {
  const status = (c: PlatformPlanStats["customers"][number]) => {
    if (c.status === "suspended") return { tone: "danger" as const, label: "Suspended" };
    if (c.members > 0 && !c.lastActiveAt) return { tone: "danger" as const, label: "No sign-in" };
    if (c.trackers > 0 && c.trackersOnline === 0) return { tone: "warning" as const, label: "Trackers silent" };
    if (c.onTrial) return { tone: "warning" as const, label: "Trial" };
    return { tone: "success" as const, label: "Good" };
  };
  return (
    <Card className="mb-4 overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <IconTitle icon={Building2}>Customers</IconTitle>
        <span className="flex items-center gap-3">
          <span className="hidden text-xs text-muted-foreground sm:inline">most active first</span>
          <Link href="/admin/customers" className="text-sm font-medium text-primary no-underline hover:underline">
            All customers
          </Link>
        </span>
      </CardHeader>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm [&_td]:[overflow-wrap:anywhere]">
          <thead>
            <tr className="border-y border-border bg-muted/50 text-left text-2xs font-bold uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2">Customer</th>
              <th className="px-3 py-2">Plan</th>
              <th className="px-3 py-2">Trackers</th>
              <th className="px-3 py-2">Drivers</th>
              <th className="px-3 py-2">Users</th>
              <th className="px-3 py-2">Last active</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {customers.slice(0, 8).map((c) => {
              const st = status(c);
              return (
                <tr key={c.id} className="border-b border-border last:border-0 hover:bg-primary-soft/30">
                  <td className="px-4 py-2.5">
                    <Link href={`/admin/customers/${c.id}`} className="font-semibold text-foreground no-underline hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5">
                    {c.planName ? (
                      <span className="inline-flex h-6 items-center rounded-full px-2.5 text-xs font-bold" style={{ color: ink(MENU_COLOR[c.menu]), background: `${MENU_COLOR[c.menu]}14`, boxShadow: `inset 0 0 0 1px ${MENU_COLOR[c.menu]}40` }}>
                        {c.planName}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">No plan</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{c.trackers ? <><b>{c.trackersOnline}</b><span className="text-muted-foreground"> / {c.trackers} online</span></> : <span className="text-muted-foreground">No trackers</span>}</td>
                  <td className="px-3 py-2.5 tabular-nums">{c.drivers}</td>
                  <td className="px-3 py-2.5 tabular-nums">{c.members}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{c.lastActiveAt ? <RelativeTime iso={c.lastActiveAt} /> : "never"}</td>
                  <td className="px-3 py-2.5">
                    <StatusBadge tone={st.tone} label={st.label} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
