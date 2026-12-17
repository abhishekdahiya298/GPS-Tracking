import { statementTotals, typedDistanceMeters, type ChangedLeg, type MileChange, type TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { notifyDriverPhone } from "./driver-loads";
import { driverMilesReport, mileChangesOf, milePeriodsOf, type DriverMilesRow } from "./driver-miles";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { logger } from "./logger";

/**
 * One driver's miles statement, and the office's changes to it (owner, 2026-12-17): change one
 * leg's miles, remove a leg, put it back (each with a reason the driver sees), and close a period
 * once it is paid. Every write runs in one transaction holding a per-driver lock, so a change can't
 * land in a period that is being closed, and two closes can't overlap. Rules: packages/core
 * driver-miles.ts (applyMileChanges, statementTotals).
 */

/** Lock key space for driver miles (pg_advisory_xact_lock(key, hashtext(org:driver))). */
const MILES_LOCK = 7_310_017;

type Meta = { ipAddress: string | null; userAgent: string | null };
type Db = ReturnType<typeof getDb>;

const reason = z
  .string()
  .trim()
  .min(3, "Write a reason the driver will see (at least 3 characters).")
  .max(500, "Keep the reason under 500 characters.");

export const MileChangeInput = z.object({
  loadId: z.string().uuid(),
  kind: z.enum(["loaded", "empty"]),
  /** Empty legs: the load the empty miles start from (as shown on the statement). */
  fromLoadId: z.string().uuid().nullish(),
  action: z.enum(["set", "remove", "restore"]),
  /** "set": the miles (or km) as typed, in the company's units. */
  value: z.string().max(12).optional(),
  reason
});
export type MileChangeInput = z.infer<typeof MileChangeInput>;

export const ClosePeriodInput = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional()
});

export const ReopenInput = z.object({ reason });

async function lockDriver(db: Db, organizationId: string, driverId: string) {
  await db.execute(sql`select pg_advisory_xact_lock(${MILES_LOCK}::int, hashtext(${`${organizationId}:${driverId}`}))`);
}

async function driverOf(organizationId: string, driverId: string) {
  const [d] = await getDb()
    .select({ id: schema.drivers.id, name: schema.drivers.name, phone: schema.drivers.phone, status: schema.drivers.status })
    .from(schema.drivers)
    .where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, organizationId)));
  if (!d) throw new NotFoundError("Driver not found");
  return d;
}

async function userName(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [u] = await getDb().select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, userId));
  return u?.name ?? null;
}

async function orgPrefs(organizationId: string) {
  const [o] = await getDb().select({ unitSystem: schema.organizations.unitSystem, timeZone: schema.organizations.timeZone }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  return { unitSystem: (o?.unitSystem ?? "imperial") as "imperial" | "metric", timeZone: o?.timeZone ?? "America/Toronto" };
}

/** The driver's legs around one load (its loaded leg and the empty leg driven to it). */
async function legsAtLoad(organizationId: string, driverId: string, loadId: string): Promise<{ legs: ChangedLeg[]; reference: string }> {
  const [l] = await getDb().execute<{ reference: string; start_at: Date | string }>(sql`
    select reference, coalesce(pickup_appointment_at, accepted_at, created_at) as start_at from loads where id = ${loadId} and organization_id = ${organizationId}`);
  if (!l) throw new NotFoundError("Load not found");
  const at = new Date(l.start_at).getTime();
  const r = await driverMilesReport(organizationId, { from: new Date(at).toISOString(), to: new Date(at + 1).toISOString() }, { driverId });
  return { legs: r.drivers[0]?.legs ?? [], reference: l.reference };
}

export interface StatementPeriod {
  id: string;
  from: string;
  to: string;
  closedAt: string;
  closedBy: string | null;
  note: string | null;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
  /** What was paid, frozen at closing. */
  totals: { loadedM: number; emptyM: number; loads: number };
}

export interface DriverStatement {
  driver: { id: string; name: string; phone: string | null; status: string; vehicleName: string | null };
  from: string;
  to: string;
  unitSystem: "imperial" | "metric";
  timeZone: string;
  miles: DriverMilesRow;
  /** Rounded per leg, then added (what a person adds up). */
  totals: { loaded: number; empty: number; total: number; loads: number };
  /** The shown range is exactly a closed period: legs are the frozen copy; `live` is today's numbers when they differ. */
  closedPeriod: (StatementPeriod & { live: { loaded: number; empty: number; total: number } | null }) | null;
  /** Closed periods touching the range (reopened ones too). */
  periods: StatementPeriod[];
  /** Every office change for this driver's legs in the range, and ones that no longer apply; newest first. */
  history: (MileChange & { applies: boolean })[];
}

function periodDto(r: typeof schema.driverMilePeriods.$inferSelect): StatementPeriod {
  return {
    id: r.id,
    from: r.fromAt.toISOString(),
    to: r.toAt.toISOString(),
    closedAt: r.closedAt.toISOString(),
    closedBy: r.closedByName,
    note: r.note,
    reopenedAt: r.reopenedAt?.toISOString() ?? null,
    reopenedBy: r.reopenedByName,
    reopenReason: r.reopenReason,
    totals: { loadedM: r.loadedM, emptyM: r.emptyM, loads: r.loads }
  };
}

export async function driverStatement(organizationId: string, driverId: string, range: { from: string; to: string }): Promise<DriverStatement> {
  const d = await driverOf(organizationId, driverId);
  const [prefs, report, allChanges, allPeriods] = await Promise.all([
    orgPrefs(organizationId),
    driverMilesReport(organizationId, range, { driverId }),
    mileChangesOf(organizationId, [driverId]),
    milePeriodsOf(organizationId, [driverId])
  ]);
  const [veh] = await getDb().execute<{ name: string | null }>(sql`select v.name from drivers d left join vehicles v on v.id = d.vehicle_id where d.id = ${driverId}`);
  const live = report.drivers[0] ?? { driverId, name: d.name, status: d.status, vehicleName: null, loadedM: 0, emptyM: 0, totalM: 0, loads: 0, emptyPct: 0, estimated: false, legs: [], staleChanges: [], changed: 0, closed: false };
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  const touching = (allPeriods.get(driverId) ?? []).filter((p) => p.row.fromAt.getTime() < to && p.row.toAt.getTime() > from);
  const exact = touching.find((p) => !p.row.reopenedAt && p.row.fromAt.getTime() === from && p.row.toAt.getTime() === to);
  // A closed period is served from its frozen copy, so later load edits never change what was paid.
  const legs = exact ? (exact.row.legs as ChangedLeg[]) : live.legs;
  const miles: DriverMilesRow = exact
    ? { ...live, legs, loadedM: exact.row.loadedM, emptyM: exact.row.emptyM, totalM: exact.row.loadedM + exact.row.emptyM, loads: exact.row.loads, closed: true }
    : live;
  const totals = statementTotals(legs, prefs.unitSystem);
  const liveTotals = statementTotals(live.legs, prefs.unitSystem);
  const inForce = new Set(legs.filter((l) => l.change).map((l) => `${l.loadId}|${l.kind}`));
  const legLoads = new Set(legs.map((l) => l.loadId));
  const stale = new Set(live.staleChanges.map((c) => c.id));
  const history = (allChanges.get(driverId) ?? [])
    .filter((c) => (c.loadId && legLoads.has(c.loadId)) || stale.has(c.id))
    .map((c) => ({ ...c, applies: !stale.has(c.id) && (c.action === "restore" || inForce.has(`${c.loadId}|${c.kind}`)) }))
    .reverse();
  return {
    driver: { id: d.id, name: d.name, phone: d.phone, status: d.status, vehicleName: veh?.name ?? null },
    from: range.from,
    to: range.to,
    unitSystem: prefs.unitSystem,
    timeZone: prefs.timeZone,
    miles,
    totals,
    closedPeriod: exact
      ? { ...periodDto(exact.row), live: liveTotals.total !== totals.total || liveTotals.loads !== totals.loads ? { loaded: liveTotals.loaded, empty: liveTotals.empty, total: liveTotals.total } : null }
      : null,
    periods: touching.map((p) => periodDto(p.row)),
    history
  };
}

/** Change, remove or put back one leg. Returns the leg as it is now. */
export async function changeMileLeg(ctx: TenantContext, driverId: string, input: MileChangeInput, meta: Meta): Promise<{ leg: ChangedLeg }> {
  const d = await driverOf(ctx.organizationId, driverId);
  const prefs = await orgPrefs(ctx.organizationId);
  const by = await userName(ctx.userId);
  const db = getDb();
  const leg = await db.transaction(async (tx) => {
    await lockDriver(tx as unknown as Db, ctx.organizationId, driverId);
    const { legs, reference } = await legsAtLoad(ctx.organizationId, driverId, input.loadId);
    const leg = legs.find((l) => l.loadId === input.loadId && l.kind === input.kind && (input.kind === "loaded" || (l.fromLoadId ?? null) === (input.fromLoadId ?? null)));
    if (!leg) throw new NotFoundError("This trip is not in the driver's miles any more. Reload the page.");
    if (leg.locked) throw new ConflictError("These miles are in a closed period. Reopen the period first.");
    let meters: number | null = null;
    if (input.action === "set") {
      meters = typedDistanceMeters(input.value ?? "", prefs.unitSystem);
      if (meters === null) throw new ValidationError(`Type the ${prefs.unitSystem === "imperial" ? "miles" : "km"} as a number from 0 to 10,000.`);
      if (meters === leg.meters && !leg.removed) throw new ValidationError("That is already the distance. Nothing to change.");
    }
    if (input.action === "remove" && leg.removed) throw new ValidationError("This trip is already removed from the miles.");
    if (input.action === "restore" && !leg.change) throw new ValidationError("This trip already uses the map distance.");
    const fromRef = input.kind === "empty" ? (leg.fromReference ?? null) : null;
    await tx.insert(schema.driverMileAdjustments).values({
      organizationId: ctx.organizationId,
      driverId,
      loadId: input.loadId,
      loadReference: reference,
      kind: input.kind,
      fromLoadId: input.kind === "empty" ? (leg.fromLoadId ?? null) : null,
      fromLoadReference: fromRef,
      action: input.action,
      meters,
      enteredValue: input.action === "set" ? Math.round(Number((input.value ?? "").replace(/,/g, ""))) : null,
      enteredUnit: input.action === "set" ? (prefs.unitSystem === "imperial" ? "mi" : "km") : null,
      originalMeters: leg.mapMeters,
      reason: input.reason,
      createdBy: ctx.userId,
      createdByName: by
    });
    return leg;
  });
  await writeAudit({
    action: `driver_miles.${input.action === "set" ? "changed" : input.action === "remove" ? "removed" : "restored"}`,
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    targetType: "driver",
    targetId: driverId,
    metadata: { loadId: input.loadId, kind: input.kind, from: leg.meters, value: input.value ?? null },
    ...meta
  });
  // The driver hears about it (best effort): transparency was the owner's ask.
  if (d.phone) {
    const what = input.kind === "loaded" ? `load ${leg.reference}` : `empty miles to ${leg.reference}`;
    const title = input.action === "remove" ? "Miles removed" : input.action === "restore" ? "Miles put back" : "Miles changed";
    void notifyDriverPhone(d.phone, title, `The office ${input.action === "remove" ? "removed" : input.action === "restore" ? "put back" : "changed"} your ${what}: ${input.reason}`, { type: "miles", loadId: input.loadId }).catch((e) =>
      logger.warn("driver_miles.notify_failed", { error: e })
    );
  }
  const after = (await legsAtLoad(ctx.organizationId, driverId, input.loadId)).legs.find((l) => l.loadId === input.loadId && l.kind === input.kind);
  return { leg: after ?? leg };
}

/** Close a period (paid): the legs are frozen; no changes inside it until it is reopened. */
export async function closeMilePeriod(ctx: TenantContext, driverId: string, input: z.infer<typeof ClosePeriodInput>, meta: Meta): Promise<StatementPeriod> {
  await driverOf(ctx.organizationId, driverId);
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (!(from < to)) throw new ValidationError("The period must end after it starts.");
  if (to.getTime() > Date.now() + 86_400_000) throw new ValidationError("A period can't end in the future.");
  if (to.getTime() - from.getTime() > 93 * 86_400_000) throw new ValidationError("Close up to 3 months at a time.");
  const prefs = await orgPrefs(ctx.organizationId);
  const by = await userName(ctx.userId);
  const row = await getDb().transaction(async (tx) => {
    await lockDriver(tx as unknown as Db, ctx.organizationId, driverId);
    const [overlap] = await tx.execute<{ id: string }>(sql`
      select id from driver_mile_periods where organization_id = ${ctx.organizationId} and driver_id = ${driverId}
        and reopened_at is null and from_at < ${to.toISOString()}::timestamptz and to_at > ${from.toISOString()}::timestamptz limit 1`);
    if (overlap) throw new ConflictError("Part of these dates is already closed. Reopen that period or pick other dates.");
    const r = await driverMilesReport(ctx.organizationId, { from: from.toISOString(), to: to.toISOString() }, { driverId });
    const m = r.drivers[0];
    const legs = m?.legs ?? [];
    // A load still on the road would change after closing: close once it is delivered.
    const [running] = await tx.execute<{ reference: string }>(sql`
      select reference from loads where organization_id = ${ctx.organizationId} and id in (${sql.join(legs.length ? legs.map((l) => sql`${l.loadId}`) : [sql`null`], sql`, `)})
        and status in ('tracking', 'at_pickup', 'in_transit', 'at_delivery') limit 1`);
    if (running) throw new ConflictError(`Load ${running.reference} is not delivered yet. Close the period after it is delivered.`);
    const [row] = await tx
      .insert(schema.driverMilePeriods)
      .values({
        organizationId: ctx.organizationId,
        driverId,
        fromAt: from,
        toAt: to,
        legs: legs.map((l) => ({ ...l, locked: true })),
        loadedM: m?.loadedM ?? 0,
        emptyM: m?.emptyM ?? 0,
        loads: m?.loads ?? 0,
        unitSystem: prefs.unitSystem,
        timeZone: prefs.timeZone,
        note: input.note || null,
        closedBy: ctx.userId,
        closedByName: by
      })
      .returning();
    return row!;
  });
  await writeAudit({ action: "driver_miles.period_closed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { periodId: row.id, from: input.from, to: input.to, loadedM: row.loadedM, emptyM: row.emptyM }, ...meta });
  return periodDto(row);
}

/** Reopen a closed period (recorded: who, when, why). */
export async function reopenMilePeriod(ctx: TenantContext, driverId: string, periodId: string, why: string, meta: Meta): Promise<StatementPeriod> {
  await driverOf(ctx.organizationId, driverId);
  const by = await userName(ctx.userId);
  const t = schema.driverMilePeriods;
  const row = await getDb().transaction(async (tx) => {
    await lockDriver(tx as unknown as Db, ctx.organizationId, driverId);
    const [found] = await tx.select({ id: t.id, reopenedAt: t.reopenedAt }).from(t).where(and(eq(t.id, periodId), eq(t.organizationId, ctx.organizationId), eq(t.driverId, driverId)));
    if (!found) throw new NotFoundError("Period not found");
    const [row] = await tx
      .update(t)
      .set({ reopenedAt: new Date(), reopenedBy: ctx.userId, reopenedByName: by, reopenReason: why })
      .where(and(eq(t.id, periodId), isNull(t.reopenedAt)))
      .returning();
    if (!row) throw new ConflictError("This period is already open.");
    return row;
  });
  await writeAudit({ action: "driver_miles.period_reopened", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { periodId, reason: why }, ...meta });
  return periodDto(row);
}
