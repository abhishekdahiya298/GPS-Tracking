import { cleanFeatures, cleanLimits, cleanMenuLayout, FEATURES, LIMITS, MENU_ITEMS, MENU_PLACES, menuLayoutOf, MODULES, PLAN_MENUS, planMenuOf, type Feature, type MenuLayout, type Module, type PlanLimits, type PlanMenu } from "@rio-gps/core";
import { CSV_BOM } from "@rio-gps/core/csv";
import { getDb, schema } from "@rio-gps/db";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { addonCharges, mapAccess, orgMapSettingsOf } from "@rio-gps/core/map-packages";
import { isMapItem, isMapProvider, type MapItem, type MapProvider } from "@rio-gps/core/map-usage";
import { addonKeys, getMapsSettings } from "./maps-settings";
import { monthRange } from "./map-usage";
import { logger } from "./logger";

/**
 * Plans, customer terms and usage. Billing is by manual invoice for now: RIO keeps exact,
 * tamper-proof counts and a monthly statement; payment collection can be added later on top.
 *
 * How usage is counted (also shown to customers on their Plan page, word for word):
 * - A load counts once, in the month it starts tracking (driver accepts the link, or a
 *   vehicle-tracked load is created). Loads cancelled before tracking starts are free.
 *   Deleting or cancelling a load later doesn't remove it from that month.
 * - A tracker counts once for each month it is with the customer (any day of the month).
 * - Months are calendar months in the customer's time zone.
 * - Loads over the monthly allowance never stop: they're billed at the extra-load price.
 */

export const LONG_LOAD_DAYS = 14;
const NEAR_LIMIT = 0.8;

type Meta = { ipAddress: string | null; userAgent: string | null };
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const cents = z.coerce.number().min(0).max(100_000).transform((v) => Math.round(v * 100));
const moduleList = z.array(z.enum(MODULES)).min(1, "Pick at least one module").transform((v) => [...new Set(v)].sort() as Module[]);

/** An empty box (or null) means no limit. */
const limitValue = z.preprocess((v) => (v === "" || v === null || v === undefined ? undefined : v), z.coerce.number().int("Use a whole number").min(0, "Use 0 or more").max(1_000_000).optional());
export const LimitsSchema = z.object(Object.fromEntries(LIMITS.map((k) => [k, limitValue])) as Record<(typeof LIMITS)[number], typeof limitValue>).transform((v) => cleanLimits(v));
const featureList = z.array(z.enum(FEATURES)).transform((v) => cleanFeatures(v));

/** Prices are entered in dollars and stored in cents. */
export const PlanTermsSchema = z.object({
  modules: moduleList,
  includedLoads: z.coerce.number().int().min(0).max(1_000_000),
  extraLoad: cents,
  monthlyFee: cents,
  perTracker: cents,
  /** Features NOT included. */
  lockedFeatures: featureList.default([]),
  limits: LimitsSchema.default({})
});

export const PLAN_VISIBILITY = ["public", "offered", "hidden"] as const;
export type PlanVisibility = (typeof PLAN_VISIBILITY)[number];

export const PlanInputSchema = PlanTermsSchema.extend({
  /** Catalog prices; left out = keep the current values (the matrix saves without them). */
  perTrailer: cents.optional(),
  perDriver: cents.optional(),
  /** false = Loads lives under Drivers (Drivers | Loads), not in the side menu (RIO Fleet). Older switch; menu wins. */
  loadsInMenu: z.boolean().optional(),
  /** Which side menu customers on this plan get. Left out = keep the current one. */
  menu: z.enum(PLAN_MENUS).optional(),
  /** Top / More / Off per side-menu item (C23). Left out = keep the current layout. */
  menuLayout: z.record(z.enum(MENU_ITEMS), z.enum(MENU_PLACES)).optional(),
  /** Customers see the monthly price in "Choose your plan" (A47); off = "Ask for price". Left out = keep. */
  showPrice: z.boolean().optional(),
  /** Also give companies already on this plan its new features, limits and prices (Plans & trial). */
  applyToCustomers: z.boolean().optional(),
  name: z.string().trim().min(2).max(60),
  active: z.boolean().default(true),
  visibility: z.enum(PLAN_VISIBILITY).default("offered"),
  priceNote: z.string().trim().max(40).optional()
});

export const SetPlanSchema = PlanTermsSchema.extend({
  planId: z.string().uuid(),
  note: z.string().trim().max(500).optional(),
  /** Leave out to copy the plan's features and limits. */
  lockedFeatures: featureList.optional(),
  limits: LimitsSchema.optional(),
  /** A trial: after this many days the customer goes back to their current plan by itself. */
  trialDays: z.coerce.number().int().min(1, "At least 1 day").max(90, "At most 90 days").optional()
});

export interface PlanTerms {
  modules: Module[];
  includedLoads: number;
  extraLoadCents: number;
  monthlyFeeCents: number;
  perTrackerCents: number;
  lockedFeatures: Feature[];
  limits: PlanLimits;
}
export interface PlanDto extends PlanTerms {
  id: string;
  perTrailerCents: number;
  perDriverCents: number;
  loadsInMenu: boolean;
  menu: PlanMenu;
  /** Where each side-menu item goes for customers on this plan. */
  menuLayout: MenuLayout;
  /** The monthly price is shown to customers (A47). */
  showPrice: boolean;
  name: string;
  active: boolean;
  visibility: PlanVisibility;
  priceNote: string | null;
  customers: number;
}
export interface SubscriptionDto extends PlanTerms {
  id: string;
  planId: string | null;
  planName: string;
  startedAt: string;
  endedAt: string | null;
  changedByName: string | null;
  note: string | null;
  trialEndsAt: string | null;
}

const terms = (r: { modules: string[]; includedLoads: number; extraLoadCents: number; monthlyFeeCents: number; perTrackerCents: number; lockedFeatures?: string[] | null; limits?: unknown }): PlanTerms => ({
  modules: r.modules as Module[],
  includedLoads: r.includedLoads,
  extraLoadCents: r.extraLoadCents,
  monthlyFeeCents: r.monthlyFeeCents,
  perTrackerCents: r.perTrackerCents,
  lockedFeatures: cleanFeatures(r.lockedFeatures),
  limits: cleanLimits(r.limits)
});

const asVisibility = (v: string): PlanVisibility => ((PLAN_VISIBILITY as readonly string[]).includes(v) ? (v as PlanVisibility) : "offered");

const isUnique = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};

// ---------- catalog ----------

export async function listPlans(): Promise<PlanDto[]> {
  const p = schema.plans;
  const rows = await getDb()
    .select({
      id: p.id,
      name: p.name,
      active: p.active,
      modules: p.modules,
      includedLoads: p.includedLoads,
      extraLoadCents: p.extraLoadCents,
      monthlyFeeCents: p.monthlyFeeCents,
      perTrackerCents: p.perTrackerCents,
      lockedFeatures: p.lockedFeatures,
      limits: p.limits,
      visibility: p.visibility,
      priceNote: p.priceNote,
      perTrailerCents: p.perTrailerCents,
      perDriverCents: p.perDriverCents,
      options: p.options,
      customers: sql<number>`(select count(*)::int from subscriptions s where s.plan_id = "plans"."id" and s.ended_at is null)`
    })
    .from(p)
    .orderBy(desc(p.active), asc(p.sortOrder), asc(p.name));
  return rows.map((r) => ({ id: r.id, name: r.name, active: r.active, visibility: asVisibility(r.visibility), priceNote: r.priceNote, customers: r.customers, perTrailerCents: r.perTrailerCents, perDriverCents: r.perDriverCents, loadsInMenu: planMenuOf(r.options) !== "carrier", menu: planMenuOf(r.options), menuLayout: menuLayoutOf(r.options), showPrice: showPriceOf(r.options), ...terms(r) }));
}

function planValues(input: z.infer<typeof PlanInputSchema>) {
  return {
    name: input.name,
    active: input.active,
    modules: input.modules,
    includedLoads: input.modules.includes("loads") ? input.includedLoads : 0,
    extraLoadCents: input.modules.includes("loads") ? input.extraLoad : 0,
    monthlyFeeCents: input.monthlyFee,
    perTrackerCents: input.modules.includes("gps") ? input.perTracker : 0,
    lockedFeatures: input.lockedFeatures,
    limits: input.limits,
    visibility: input.visibility,
    priceNote: input.priceNote || null,
    ...(input.perTrailer !== undefined ? { perTrailerCents: input.perTrailer } : {}),
    ...(input.perDriver !== undefined ? { perDriverCents: input.perDriver } : {}),
    ...optionsOf(input)
  };
}

function optionsOf(input: z.infer<typeof PlanInputSchema>): { options?: Record<string, unknown> } {
  const menu =
    input.menu !== undefined
      ? { menu: input.menu, loadsInMenu: input.menu !== "carrier", ...(input.menuLayout ? { menuLayout: cleanMenuLayout(input.menuLayout) } : {}) }
      : input.loadsInMenu !== undefined
        ? { loadsInMenu: input.loadsInMenu, menu: (input.loadsInMenu ? "full" : "carrier") as PlanMenu }
        : {};
  const options = { ...menu, ...(input.showPrice !== undefined ? { showPrice: input.showPrice } : {}) };
  return Object.keys(options).length ? { options } : {};
}

export function showPriceOf(options: unknown): boolean {
  return !!options && typeof options === "object" && (options as { showPrice?: unknown }).showPrice === true;
}

export async function createPlan(actorUserId: string, input: z.infer<typeof PlanInputSchema>, meta: Meta): Promise<{ id: string }> {
  try {
    const [max] = await getDb().select({ n: sql<number>`coalesce(max(${schema.plans.sortOrder}), 0)::int` }).from(schema.plans);
    const [row] = await getDb()
      .insert(schema.plans)
      .values({ ...planValues(input), sortOrder: (max?.n ?? 0) + 1 })
      .returning({ id: schema.plans.id });
    await writeAudit({ action: "plan.created", actorUserId, targetType: "plan", targetId: row!.id, metadata: { name: input.name }, ...meta });
    return row!;
  } catch (err) {
    if (isUnique(err)) throw new ConflictError("A plan with that name already exists");
    throw err;
  }
}

/** Changes the catalog only: customers already on this plan keep the terms they agreed to. */
function withMergedOptions(v: ReturnType<typeof planValues>) {
  if (!("options" in v) || !v.options) return v;
  return { ...v, options: sql`coalesce(${schema.plans.options}, '{}'::jsonb) || ${JSON.stringify(v.options)}::jsonb` };
}

export async function updatePlan(actorUserId: string, id: string, input: z.infer<typeof PlanInputSchema>, meta: Meta): Promise<void> {
  let updated;
  try {
    [updated] = await getDb()
      .update(schema.plans)
      // Options are merged, so a save without a menu layout keeps the plan's current one.
      .set({ ...withMergedOptions(planValues(input)), updatedAt: new Date() })
      .where(eq(schema.plans.id, id))
      .returning({ id: schema.plans.id });
  } catch (err) {
    if (isUnique(err)) throw new ConflictError("A plan with that name already exists");
    throw err;
  }
  if (!updated) throw new NotFoundError("Plan not found");
  let applied = 0;
  if (input.applyToCustomers) {
    const v = planValues(input);
    const rows = await getDb()
      .update(schema.subscriptions)
      .set({ planName: input.name, modules: v.modules, includedLoads: v.includedLoads, extraLoadCents: v.extraLoadCents, monthlyFeeCents: v.monthlyFeeCents, perTrackerCents: v.perTrackerCents, lockedFeatures: cleanFeatures(v.lockedFeatures), limits: cleanLimits(v.limits) })
      .where(and(eq(schema.subscriptions.planId, id), isNull(schema.subscriptions.endedAt)))
      .returning({ id: schema.subscriptions.id });
    applied = rows.length;
  }
  await writeAudit({ action: "plan.updated", actorUserId, targetType: "plan", targetId: id, metadata: { name: input.name, active: input.active, appliedToCustomers: applied }, ...meta });
}

// ---------- customer terms ----------

export interface PlanAccess {
  planName: string;
  /** false: the plan keeps Loads under Drivers, not in the side menu. */
  loadsInMenu: boolean;
  /** Which side menu the customer gets. */
  menu: PlanMenu;
  /** Top / More / Off per side-menu item. */
  menuLayout: MenuLayout;
  modules: Module[];
  lockedFeatures: Feature[];
  limits: PlanLimits;
  includedLoads: number;
  trialEndsAt: Date | null;
}

/**
 * What a customer's plan allows right now. `undefined` only for an organization with no plan
 * recorded at all (never the case for customers created in the console; listed on the platform
 * overview so it can be fixed), which is treated as unrestricted.
 *
 * A trial that has ended is closed here, on the first request after it ends: the customer goes
 * back to the plan they were on (its current catalog terms). Nothing they added is removed.
 */
export async function organizationPlanAccess(organizationId: string, now = new Date()): Promise<PlanAccess | undefined> {
  const s = schema.subscriptions;
  const [row] = await getDb()
    .select({ planName: s.planName, modules: s.modules, lockedFeatures: s.lockedFeatures, limits: s.limits, includedLoads: s.includedLoads, trialEndsAt: s.trialEndsAt, options: schema.plans.options })
    .from(s)
    .leftJoin(schema.plans, eq(schema.plans.id, s.planId))
    .where(and(eq(s.organizationId, organizationId), isNull(s.endedAt)))
    .limit(1);
  if (!row) return undefined;
  if (row.trialEndsAt && row.trialEndsAt <= now) {
    await endTrial(organizationId, now);
    return organizationPlanAccess(organizationId, new Date(0));
  }
  return { planName: row.planName, loadsInMenu: planMenuOf(row.options) !== "carrier", menu: planMenuOf(row.options), menuLayout: menuLayoutOf(row.options), modules: row.modules as Module[], lockedFeatures: cleanFeatures(row.lockedFeatures), limits: cleanLimits(row.limits), includedLoads: row.includedLoads, trialEndsAt: row.trialEndsAt };
}

/**
 * Background senders (alert, maintenance, renewal and report emails, phone pushes) have no
 * session, so they ask here: false when the company's plan locks this feature. No plan recorded
 * means unrestricted, as for signed-in requests.
 */
export async function planAllows(organizationId: string, feature: Feature, now = new Date()): Promise<boolean> {
  const access = await organizationPlanAccess(organizationId, now);
  return !access || !access.lockedFeatures.includes(feature);
}

/** Kept for callers that only need modules. */
export async function organizationModules(organizationId: string): Promise<Module[] | undefined> {
  return (await organizationPlanAccess(organizationId))?.modules;
}

/** Closes an ended trial (safe to call twice: only an open, ended trial is changed). */
export async function endTrial(organizationId: string, now = new Date()): Promise<boolean> {
  const ended = await getDb().transaction(async (tx) => {
    const s = schema.subscriptions;
    const [open] = await tx
      .select({ id: s.id, trialEndsAt: s.trialEndsAt, returnPlanId: s.trialReturnPlanId, planName: s.planName })
      .from(s)
      .where(and(eq(s.organizationId, organizationId), isNull(s.endedAt)))
      .for("update");
    if (!open?.trialEndsAt || open.trialEndsAt > now) return null;
    const [plan] = open.returnPlanId
      ? await tx.select().from(schema.plans).where(eq(schema.plans.id, open.returnPlanId))
      : await tx.select().from(schema.plans).where(eq(schema.plans.visibility, "public")).orderBy(asc(schema.plans.sortOrder)).limit(1);
    await tx.update(s).set({ endedAt: open.trialEndsAt }).where(eq(s.id, open.id));
    if (!plan) {
      // Nothing to go back to: keep the trial terms, just without an end date.
      const [cur] = await tx.select().from(s).where(eq(s.id, open.id));
      await tx.insert(s).values({ ...cur!, id: undefined, startedAt: open.trialEndsAt, endedAt: null, trialEndsAt: null, trialReturnPlanId: null, changedBy: null, note: "Trial ended" });
      return { from: open.planName, to: cur!.planName };
    }
    await tx.insert(s).values({
      organizationId,
      planId: plan.id,
      planName: plan.name,
      modules: plan.modules,
      includedLoads: plan.includedLoads,
      extraLoadCents: plan.extraLoadCents,
      monthlyFeeCents: plan.monthlyFeeCents,
      perTrackerCents: plan.perTrackerCents,
      lockedFeatures: plan.lockedFeatures,
      limits: plan.limits,
      startedAt: open.trialEndsAt,
      changedBy: null,
      note: "Trial ended"
    });
    return { from: open.planName, to: plan.name };
  });
  if (!ended) return false;
  await writeAudit({ action: "customer.trial_ended", actorUserId: null, organizationId, targetType: "organization", targetId: organizationId, metadata: ended, ipAddress: null, userAgent: null });
  return true;
}

export async function customerPlanHistory(organizationId: string): Promise<SubscriptionDto[]> {
  const s = schema.subscriptions;
  const rows = await getDb()
    .select({
      id: s.id,
      planId: s.planId,
      planName: s.planName,
      modules: s.modules,
      includedLoads: s.includedLoads,
      extraLoadCents: s.extraLoadCents,
      monthlyFeeCents: s.monthlyFeeCents,
      perTrackerCents: s.perTrackerCents,
      lockedFeatures: s.lockedFeatures,
      limits: s.limits,
      trialEndsAt: s.trialEndsAt,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      note: s.note,
      changedByName: schema.users.name
    })
    .from(s)
    .leftJoin(schema.users, eq(schema.users.id, s.changedBy))
    .where(eq(s.organizationId, organizationId))
    .orderBy(desc(s.startedAt));
  return rows.map((r) => ({
    id: r.id,
    planId: r.planId,
    planName: r.planName,
    startedAt: r.startedAt.toISOString(),
    endedAt: r.endedAt?.toISOString() ?? null,
    note: r.note,
    trialEndsAt: r.trialEndsAt?.toISOString() ?? null,
    changedByName: r.changedByName ?? null,
    ...terms(r)
  }));
}

/** Starts new terms for a customer (the previous ones end now; history is kept). */
export async function setCustomerPlan(
  actorUserId: string,
  organizationId: string,
  input: z.infer<typeof SetPlanSchema>,
  meta: Meta,
  opts: { tx?: Tx; now?: Date } = {}
): Promise<void> {
  const now = opts.now ?? new Date();
  const run = async (tx: Tx) => {
    const [org] = await tx.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, organizationId)).for("update");
    if (!org) throw new NotFoundError("Customer not found");
    const [plan] = await tx
      .select({ id: schema.plans.id, name: schema.plans.name, lockedFeatures: schema.plans.lockedFeatures, limits: schema.plans.limits })
      .from(schema.plans)
      .where(eq(schema.plans.id, input.planId));
    if (!plan) throw new ValidationError("Choose a plan");
    const [current] = await tx
      .select({ planId: schema.subscriptions.planId, trialReturnPlanId: schema.subscriptions.trialReturnPlanId })
      .from(schema.subscriptions)
      .where(and(eq(schema.subscriptions.organizationId, organizationId), isNull(schema.subscriptions.endedAt)));
    await tx
      .update(schema.subscriptions)
      .set({ endedAt: now })
      .where(and(eq(schema.subscriptions.organizationId, organizationId), isNull(schema.subscriptions.endedAt)));
    await tx.insert(schema.subscriptions).values({
      organizationId,
      planId: plan.id,
      planName: plan.name,
      modules: input.modules,
      includedLoads: input.modules.includes("loads") ? input.includedLoads : 0,
      extraLoadCents: input.modules.includes("loads") ? input.extraLoad : 0,
      monthlyFeeCents: input.monthlyFee,
      perTrackerCents: input.modules.includes("gps") ? input.perTracker : 0,
      lockedFeatures: input.lockedFeatures ?? cleanFeatures(plan.lockedFeatures),
      limits: input.limits ?? cleanLimits(plan.limits),
      // A trial returns to the plan before it (a trial started during a trial keeps the first plan).
      trialEndsAt: input.trialDays ? new Date(now.getTime() + input.trialDays * 86_400_000) : null,
      trialReturnPlanId: input.trialDays ? (current?.trialReturnPlanId ?? current?.planId ?? null) : null,
      startedAt: now,
      changedBy: actorUserId,
      note: input.note || (input.trialDays ? `${input.trialDays}-day trial` : null)
    });
    return plan.name;
  };
  const planName = opts.tx ? await run(opts.tx) : await getDb().transaction(run);
  await writeAudit({
    action: "customer.plan_changed",
    actorUserId,
    organizationId,
    targetType: "organization",
    targetId: organizationId,
    metadata: { plan: planName, modules: input.modules, includedLoads: input.includedLoads, trialDays: input.trialDays ?? null },
    ...meta
  });
}

// ---------- usage ledger ----------

/** "YYYY-MM" of an instant in a time zone. */
export function periodOf(at: Date, timeZone: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(at);
  return `${p.find((x) => x.type === "year")!.value}-${p.find((x) => x.type === "month")!.value}`;
}

export const PeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must look like 2026-11");

/**
 * Records that a load started tracking (idempotent: a load counts once, ever). Called in the
 * same place the load's tracking starts, so the count can't drift from what really happened.
 */
export async function recordBillableLoad(db: Db | Tx, load: { organizationId: string; id: string; reference: string }, at: Date): Promise<void> {
  await db.execute(sql`
    insert into billable_loads (organization_id, load_id, reference, period, counted_at)
    select o.id, ${load.id}::uuid, ${load.reference}, to_char(${at.toISOString()}::timestamptz at time zone o.time_zone, 'YYYY-MM'), ${at.toISOString()}::timestamptz
    from organizations o where o.id = ${load.organizationId}::uuid
    on conflict (load_id) do nothing`);
}

/** Marks every tracker currently with an active customer as used this month (idempotent). */
export async function recordTrackerMonths(now = new Date()): Promise<number> {
  const rows = await getDb().execute<{ device_id: string }>(sql`
    insert into billable_trackers (organization_id, device_id, imei, period, first_seen_at)
    select d.organization_id, d.id, d.imei, to_char(${now.toISOString()}::timestamptz at time zone o.time_zone, 'YYYY-MM'), ${now.toISOString()}::timestamptz
    from gps_devices d join organizations o on o.id = d.organization_id
    where d.status <> 'retired' and d.kind = 'tracker' and o.status = 'active'
    on conflict do nothing
    returning device_id`);
  return rows.length;
}

/** One tracker, right away (when it's handed to a customer). */
export async function recordTrackerMonth(deviceId: string, now = new Date()): Promise<void> {
  await getDb().execute(sql`
    insert into billable_trackers (organization_id, device_id, imei, period, first_seen_at)
    select d.organization_id, d.id, d.imei, to_char(${now.toISOString()}::timestamptz at time zone o.time_zone, 'YYYY-MM'), ${now.toISOString()}::timestamptz
    from gps_devices d join organizations o on o.id = d.organization_id
    where d.id = ${deviceId}::uuid and d.status <> 'retired' and d.kind = 'tracker' and o.status = 'active'
    on conflict do nothing`);
}

// ---------- statements ----------

export interface UsageLine {
  organizationId: string;
  customerName: string;
  customerStatus: string;
  period: string;
  /** Terms in effect at the end of the month (or now, for the current month). */
  plan: (Omit<PlanTerms, "lockedFeatures" | "limits"> & { planName: string }) | null;
  loadsUsed: number;
  extraLoads: number;
  trackers: number;
  /** Loads tracked longer than LONG_LOAD_DAYS (worth a look before invoicing). */
  longLoads: number;
  /** False for a customer archived before the month ended: nothing is charged for that month or later. */
  billed: boolean;
  /** Map add-ons (Customers → Maps): monthly fees and per-1,000 usage; empty while free or unpriced. */
  mapAddons: { label: string; cents: number }[];
  amounts: { monthlyFeeCents: number; trackersCents: number; extraLoadsCents: number; mapAddonsCents: number; totalCents: number };
}

/** One row per customer (or one customer) for a month. Pure reads; safe to run any time. */
export async function usageStatement(period: string, organizationId?: string, now = new Date()): Promise<UsageLine[]> {
  const rows = await getDb().execute<{
    id: string;
    name: string;
    status: string;
    plan_name: string | null;
    modules: string[] | string | null;
    included_loads: number | null;
    extra_load_cents: number | null;
    monthly_fee_cents: number | null;
    per_tracker_cents: number | null;
    loads_used: number;
    trackers: number;
    long_loads: number;
    archived: boolean;
  }>(sql`
    select o.id, o.name, o.status,
      (o.status = 'archived' and coalesce(o.status_changed_at, o.created_at) < ((${period} || '-01')::date + interval '1 month')::timestamp at time zone o.time_zone) as archived,
      s.plan_name, s.modules::text[] as modules, s.included_loads, s.extra_load_cents, s.monthly_fee_cents, s.per_tracker_cents,
      (select count(*)::int from billable_loads b where b.organization_id = o.id and b.period = ${period}) as loads_used,
      (select count(*)::int from billable_trackers t where t.organization_id = o.id and t.period = ${period}) as trackers,
      (select count(*)::int from billable_loads b join loads l on l.id = b.load_id
        where b.organization_id = o.id and b.period = ${period} and l.accepted_at is not null
          and coalesce(l.ended_at, ${now.toISOString()}::timestamptz) - l.accepted_at > make_interval(days => ${LONG_LOAD_DAYS})) as long_loads
    from organizations o
    left join lateral (
      select * from subscriptions s where s.organization_id = o.id
        and s.started_at <= least(${now.toISOString()}::timestamptz, ((${period} || '-01')::date + interval '1 month')::timestamp at time zone o.time_zone)
      order by s.started_at desc limit 1
    ) s on true
    where ${organizationId ? sql`o.id = ${organizationId}::uuid` : sql`true`}
    order by lower(o.name)`);
  const addons = await mapAddonsFor(period, rows.map((r) => r.id));
  return rows.map((r) => {
    const modules = (Array.isArray(r.modules) ? r.modules : r.modules ? String(r.modules).replace(/[{}]/g, "").split(",").filter(Boolean) : []) as Module[];
    const plan = r.plan_name
      ? { planName: r.plan_name, modules, includedLoads: r.included_loads ?? 0, extraLoadCents: r.extra_load_cents ?? 0, monthlyFeeCents: r.monthly_fee_cents ?? 0, perTrackerCents: r.per_tracker_cents ?? 0 }
      : null;
    const extraLoads = plan?.modules.includes("loads") ? Math.max(0, r.loads_used - plan.includedLoads) : 0;
    const billedTrackers = plan?.modules.includes("gps") ? r.trackers : 0;
    const billed = !r.archived;
    const monthlyFeeCents = billed ? (plan?.monthlyFeeCents ?? 0) : 0;
    const trackersCents = billed ? billedTrackers * (plan?.perTrackerCents ?? 0) : 0;
    const extraLoadsCents = billed ? extraLoads * (plan?.extraLoadCents ?? 0) : 0;
    const mapAddons = billed ? (addons.get(r.id) ?? []) : [];
    const mapAddonsCents = mapAddons.reduce((t, a) => t + a.cents, 0);
    return {
      organizationId: r.id,
      customerName: r.name,
      customerStatus: r.status,
      period,
      plan,
      loadsUsed: r.loads_used,
      extraLoads,
      trackers: r.trackers,
      longLoads: r.long_loads,
      billed,
      mapAddons,
      amounts: { monthlyFeeCents, trackersCents, extraLoadsCents, mapAddonsCents, totalCents: monthlyFeeCents + trackersCents + extraLoadsCents + mapAddonsCents }
    };
  });
}

/**
 * Map add-on charges for a month, per customer: flat fees for the add-ons they have plus
 * per-1,000 prices on their map usage (map_usage counts UTC days). Nothing while free.
 */
async function mapAddonsFor(period: string, organizationIds: string[]): Promise<Map<string, { label: string; cents: number }[]>> {
  const out = new Map<string, { label: string; cents: number }[]>();
  if (!organizationIds.length) return out;
  const [settingsRows, usageRows, platform] = await Promise.all([
    getDb().select().from(schema.organizationMapSettings).where(inArray(schema.organizationMapSettings.organizationId, organizationIds)),
    getDb().execute<{ organization_id: string; provider: string; item: string; count: number }>(sql`
      select organization_id, provider, item, sum(count)::int as count from map_usage
       where organization_id is not null and day between ${monthRange(period).from}::date and ${monthRange(period).to}::date
       group by organization_id, provider, item`),
    getMapsSettings()
  ]);
  const keys = addonKeys();
  const switches = { truckRouting: platform.truckRouting, hereKey: keys.here, googleKey: keys.google && keys.googleBrowser };
  for (const row of settingsRows) {
    const settings = orgMapSettingsOf(row);
    const usage = usageRows.filter((u) => u.organization_id === row.organizationId && isMapProvider(u.provider) && isMapItem(u.item)).map((u) => ({ provider: u.provider as MapProvider, item: u.item as MapItem, count: u.count }));
    const charges = addonCharges(settings, mapAccess(switches, settings), usage, monthRange(period).to);
    if (charges.length) out.set(row.organizationId, charges);
  }
  return out;
}

/** This month's usage for one customer, in their own time zone. */
export async function currentUsage(organizationId: string, now = new Date()): Promise<UsageLine | null> {
  const [org] = await getDb().select({ timeZone: schema.organizations.timeZone }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  if (!org) return null;
  const [line] = await usageStatement(periodOf(now, org.timeZone), organizationId, now);
  return line ?? null;
}

export type LoadAllowance = { used: number; included: number; extraLoadCents: number; level: "near" | "over"; hard?: boolean } | null;

/**
 * For the Loads pages: a notice once 80% of the month is used. A plan with a hard monthly limit
 * (Console → Plans → limits, e.g. Free Basic 5) counts loads created, like the limit itself, and
 * says that the limit stops new loads; otherwise the billing allowance (loads that started
 * tracking) and its extra-load price.
 */
export async function loadAllowanceNotice(organizationId: string, now = new Date()): Promise<LoadAllowance> {
  const u = await currentUsage(organizationId, now);
  if (!u?.plan?.modules.includes("loads")) return null;
  const limit = (await organizationPlanAccess(organizationId, now))?.limits?.loadsPerMonth;
  if (typeof limit === "number" && limit > 0) {
    const [r] = await getDb().execute<{ n: number }>(sql`
      select count(*)::int as n from loads l join organizations o on o.id = l.organization_id
      where l.organization_id = ${organizationId}::uuid
        and l.created_at >= (date_trunc('month', now() at time zone o.time_zone) at time zone o.time_zone)`);
    const used = r?.n ?? 0;
    if (used >= limit) return { used, included: limit, extraLoadCents: 0, level: "over", hard: true };
    if (used >= Math.ceil(limit * NEAR_LIMIT)) return { used, included: limit, extraLoadCents: 0, level: "near", hard: true };
    return null;
  }
  if (u.plan.includedLoads <= 0) return null;
  const { includedLoads: included, extraLoadCents } = u.plan;
  if (u.loadsUsed >= included) return { used: u.loadsUsed, included, extraLoadCents, level: "over" };
  if (u.loadsUsed >= Math.ceil(included * NEAR_LIMIT)) return { used: u.loadsUsed, included, extraLoadCents, level: "near" };
  return null;
}

export function statementCsv(lines: UsageLine[]): string {
  const money = (c: number) => (c / 100).toFixed(2);
  const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ["customer", "status", "month", "plan", "trackers", "tracker_price", "loads_used", "loads_included", "extra_loads", "extra_load_price", "monthly_fee", "trackers_amount", "extra_loads_amount", "map_addons_amount", "total", "long_loads"];
  const body = lines.map((l) =>
    [
      l.customerName,
      l.customerStatus,
      l.period,
      l.plan?.planName ?? "",
      l.trackers,
      money(l.plan?.perTrackerCents ?? 0),
      l.loadsUsed,
      l.plan?.includedLoads ?? 0,
      l.extraLoads,
      money(l.plan?.extraLoadCents ?? 0),
      money(l.amounts.monthlyFeeCents),
      money(l.amounts.trackersCents),
      money(l.amounts.extraLoadsCents),
      money(l.amounts.mapAddonsCents),
      money(l.amounts.totalCents),
      l.longLoads
    ]
      .map(cell)
      .join(",")
  );
  return CSV_BOM + [head.join(","), ...body].join("\n") + "\n";
}

// ---------- scheduler ----------

const g = globalThis as unknown as { __rioUsageScheduler?: NodeJS.Timeout };

/** Hourly: marks trackers used this month (cheap, idempotent insert). */
export function startUsageScheduler(intervalMs = 3_600_000) {
  if (g.__rioUsageScheduler) return;
  let lastArchive = 0;
  const tick = () => {
    void recordTrackerMonths().then(
      (n) => n && logger.info("usage.trackers_recorded", { added: n }),
      (err) => logger.error("usage.trackers_failed", {}, err)
    );
    // Once a day: free companies nobody uses any more (Sign-up & upgrades setting).
    if (Date.now() - lastArchive > 86_400_000) {
      lastArchive = Date.now();
      void import("./signup").then((m) => m.archiveInactiveFreeCompanies()).catch((err) => logger.error("signup.archive_failed", {}, err));
    }
  };
  setTimeout(tick, 30_000).unref?.();
  logger.info("usage.scheduler_started", { intervalMinutes: intervalMs / 60_000 });
  g.__rioUsageScheduler = setInterval(tick, intervalMs);
  g.__rioUsageScheduler.unref?.();
}
