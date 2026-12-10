import { getDb, schema } from "@rio-gps/db";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { driverLoads, type DriverAuth } from "./driver-app";
import { NotFoundError } from "./errors";
import { FUEL_RECEIPT } from "./fuel-receipts";
import { getReadyRedisPublisher } from "./redis";
import { DRIVER_DONE_DAYS } from "./driver-load-list";

export async function receiptSession(ticket: string | undefined, id: string, docId: string, scope = "fuel-view"): Promise<DriverAuth> {
  if (!ticket) throw new NotFoundError("Receipt unavailable");
  const redis = await getReadyRedisPublisher();
  const grant = JSON.parse(await redis.get(`${scope}:${ticket}`) ?? "null");
  if (grant?.id !== id || grant.docId !== docId) throw new NotFoundError("Receipt unavailable");
  const s = schema.driverAppSessions;
  const d = schema.drivers;
  const [session] = await getDb().select({ sessionId: s.id, driverId: s.driverId, organizationId: s.organizationId })
    .from(s).innerJoin(d, eq(s.driverId, d.id))
    .where(and(eq(s.id, grant.sessionId), isNull(s.revokedAt), eq(d.status, "active")));
  if (!session) throw new NotFoundError("Receipt unavailable");
  return session;
}

export async function receiptForDriver(auth: DriverAuth, id: string, docId: string) {
  if (![id, docId].every(v => z.string().uuid().safeParse(v).success)) throw new NotFoundError("Receipt unavailable");
  const load = (await driverLoads(auth, { doneDays: DRIVER_DONE_DAYS })).find(l => l.id === id && l.canAddFuelReceipt);
  if (!load) throw new NotFoundError("Receipt unavailable");
  const d = schema.loadDocuments;
  const [file] = await getDb().select({ fileKey: d.fileKey, contentType: d.contentType }).from(d)
    .where(and(eq(d.organizationId, load.from.id), eq(d.loadId, id), eq(d.id, docId),
      eq(d.driverId, auth.driverId), eq(d.stop, "fuel"), eq(d.itemKey, FUEL_RECEIPT), isNull(d.deletedAt)));
  if (!file) throw new NotFoundError("Receipt unavailable");
  return file;
}
