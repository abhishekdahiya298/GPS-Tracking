import { LOAD_MANUAL_STAGE_LABEL, manualStage, type IntermediateStop, type LoadManualStage, type LoadStatus } from "@rio-gps/core/loads";
import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";
import { ConflictError, ValidationError } from "./errors";

/**
 * A load's stage set by hand (core manualStage), shared by the company's "Set status" and the
 * driver app's "Change status": the same rule, the same optimistic status check and the same
 * timeline events, so both sides can never disagree. The caller has already checked who may do it
 * and that the load is open; the audit entry is the caller's too.
 *
 * `detail` goes on every event: { manual: true } from the company, { manual: true, by: "driver" }
 * from the driver app.
 */
export async function applyManualStage(
  row: { id: string; organizationId: string; status: LoadStatus; stopIndex: number | null; intermediateStops: IntermediateStop[] | null },
  stage: LoadManualStage,
  by: { actorUserId: string | null; detail: Record<string, unknown> },
  now = new Date()
): Promise<{ from: LoadStatus; to: LoadManualStage }> {
  const stopCount = (Array.isArray(row.intermediateStops) ? row.intermediateStops.length : 0) + 2;
  const next = manualStage(row.status, row.stopIndex ?? 0, stopCount, stage);
  if (!next) throw new ValidationError(`This load is already ${LOAD_MANUAL_STAGE_LABEL[stage].toLowerCase()}`);
  const db = getDb();
  // Only if nobody (and no position) changed the status in between.
  const [updated] = await db
    .update(schema.loads)
    .set({ status: next.status, stopIndex: next.index, ...(next.index !== row.stopIndex ? { lateAlertTarget: null } : {}), updatedAt: now })
    .where(and(eq(schema.loads.id, row.id), eq(schema.loads.organizationId, row.organizationId), eq(schema.loads.status, row.status)))
    .returning({ id: schema.loads.id });
  if (!updated) throw new ConflictError("This load just changed. Check its status and try again.");
  const event = (type: (typeof next.events)[number] | "updated", detail: Record<string, unknown>) =>
    db.insert(schema.loadEvents).values({ organizationId: row.organizationId, loadId: row.id, type, actorUserId: by.actorUserId, at: now, detail });
  for (const type of next.events) await event(type, by.detail);
  if (next.events.length === 0) await event("updated", { ...by.detail, status: next.status });
  return { from: row.status, to: next.status };
}
