import { CLOCK_AHEAD_TOLERANCE_MS, isUsableFix, type NormalizedPosition } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import { getOrganizationStatus } from "./organization-status";

export type IngestOutcome =
  | { status: "unknown_device" }
  /** In RIO's stock (no customer yet): the tracker is alive (last seen updated) but nothing is stored. */
  | { status: "in_stock"; deviceId: string }
  | { status: "device_inactive"; deviceId: string; organizationId: string }
  /** The customer is archived (soft-deleted): the tracker is alive but nothing is stored. */
  | { status: "customer_archived"; deviceId: string; organizationId: string }
  | { status: "no_fix"; deviceId: string; organizationId: string }
  | { status: "duplicate"; deviceId: string; organizationId: string }
  | { status: "stored"; deviceId: string; organizationId: string; historyId: number; currentUpdated: boolean };

/**
 * Persists one normalized position. PostgreSQL is the source of truth; callers
 * publish to Redis only after this resolves (i.e. after commit).
 *
 * 1. last_seen_at is bumped for any record from a known device, fix or not
 *    (the device is alive even with no GNSS lock).
 * 2. Inside one transaction:
 *    a. append to location_history; (device_id, recorded_at) makes redelivery a no-op
 *    b. upsert current_locations only if strictly newer (late backlog stays history-only)
 */
export interface IngestOptions {
  now?: Date;
  /** false for backfills: importing old points must not make a device look online. */
  touchLastSeen?: boolean;
}

export async function ingestPosition(position: NormalizedPosition, options: IngestOptions = {}): Promise<IngestOutcome> {
  const db = getDb();
  const now = options.now ?? new Date();
  const touchLastSeen = options.touchLastSeen ?? true;

  // The device lookup is by provider identity; the organization comes from RIO's
  // own registry, never from the payload.
  const [device] = await db
    .update(schema.gpsDevices)
    .set({
      lastSeenAt: touchLastSeen
        ? sql`greatest(${schema.gpsDevices.lastSeenAt}, ${now.toISOString()}::timestamptz)`
        : sql`${schema.gpsDevices.lastSeenAt}`
    })
    .where(eq(schema.gpsDevices.externalDeviceId, position.externalDeviceId))
    .returning({ id: schema.gpsDevices.id, organizationId: schema.gpsDevices.organizationId, status: schema.gpsDevices.status });

  if (!device) return { status: "unknown_device" };
  if (!device.organizationId) return { status: "in_stock", deviceId: device.id };
  const organizationId = device.organizationId;
  const ids = { deviceId: device.id, organizationId };
  // Deactivated by the customer: keep last_seen (the hardware is alive) but store no location.
  if (device.status !== "active") return { status: "device_inactive", ...ids };
  if ((await getOrganizationStatus(organizationId)) === "archived") return { status: "customer_archived", ...ids };
  if (!isUsableFix(position)) {
    // A sleeping tracker reports without a position. Its vehicle voltage still says whether the
    // truck's power is cut, so keep that one value current (position and time stay as they are).
    // Stored backlog (older than the current fix) is skipped.
    if (touchLastSeen && typeof position.externalPowerV === "number" && Number.isFinite(position.externalPowerV)) {
      await db
        .update(schema.currentLocations)
        .set({ rawPayload: sql`jsonb_set(coalesce(${schema.currentLocations.rawPayload}, '{}'::jsonb), '{externalPowerV}', ${String(position.externalPowerV)}::jsonb)` })
        .where(and(eq(schema.currentLocations.deviceId, device.id), eq(schema.currentLocations.organizationId, organizationId), lte(schema.currentLocations.recordedAt, position.recordedAt)));
    }
    return { status: "no_fix", ...ids };
  }

  return db.transaction(async (tx) => {
    const [assignment] = await tx
      .select({ vehicleId: schema.deviceAssignments.vehicleId })
      .from(schema.deviceAssignments)
      .where(
        and(
          eq(schema.deviceAssignments.deviceId, device.id),
          eq(schema.deviceAssignments.organizationId, organizationId),
          isNull(schema.deviceAssignments.unassignedAt)
        )
      )
      .limit(1);

    const fields = {
      latitude: position.latitude,
      longitude: position.longitude,
      speedKph: position.speedKph,
      headingDeg: position.headingDeg,
      altitudeM: position.altitudeM,
      ignition: position.ignition,
      motion: position.motion,
      recordedAt: position.recordedAt
    };

    const [history] = await tx
      .insert(schema.locationHistory)
      .values({
        organizationId: organizationId,
        deviceId: device.id,
        vehicleId: assignment?.vehicleId ?? null,
        receivedAt: now,
        ...fields
      })
      .onConflictDoNothing({ target: [schema.locationHistory.deviceId, schema.locationHistory.recordedAt] })
      .returning({ id: schema.locationHistory.id });

    if (!history) return { status: "duplicate", ...ids } as const;

    const current = await tx
      .insert(schema.currentLocations)
      .values({ deviceId: device.id, organizationId: organizationId, receivedAt: now, rawPayload: position, ...fields })
      .onConflictDoUpdate({
        target: schema.currentLocations.deviceId,
        set: { ...fields, receivedAt: now, rawPayload: position },
        // Newer record wins. A stored time in the future (a tracker clock set to another zone,
        // before correctClock) never blocks real records.
        setWhere: sql`${schema.currentLocations.recordedAt} < excluded.recorded_at or ${schema.currentLocations.recordedAt} > ${new Date(now.getTime() + CLOCK_AHEAD_TOLERANCE_MS).toISOString()}::timestamptz`
      })
      .returning({ deviceId: schema.currentLocations.deviceId });

    return { status: "stored", ...ids, historyId: history.id, currentUpdated: current.length > 0 } as const;
  });
}
