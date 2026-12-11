import { driverLateMessage, stopAtIndex, type AppointmentStatus } from "@rio-gps/core/appointments";
import { loadDriverPhones } from "@rio-gps/core/loads";
import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";
import { notifyDriverPhone } from "./driver-loads";
import { logger } from "./logger";

type LoadRow = typeof schema.loads.$inferSelect;

/**
 * The driver hears once when a stop runs late or its appointment passes (runLoadChecks claims the
 * stop in loads.late_alert_target first, so this runs once per stop):
 * "Delivery appointment at 10:30 AM EST — you're running about 40 min late. Call dispatch if needed."
 * Goes to every signed-in phone (not revoked, with a push token) of the load's driver, and for a
 * truck-tracked load to the company's drivers on that truck who use the app. Best effort.
 */
export async function pushDriverLate(r: LoadRow, appt: AppointmentStatus, now = new Date()): Promise<number> {
  try {
    const db = getDb();
    const phones = new Set<string>(loadDriverPhones(r));
    if (r.trackingMode === "vehicle" && r.vehicleId) {
      const rows = await db
        .select({ phone: schema.drivers.phone })
        .from(schema.drivers)
        .where(and(eq(schema.drivers.organizationId, r.organizationId), eq(schema.drivers.vehicleId, r.vehicleId), eq(schema.drivers.status, "active"), eq(schema.drivers.appLink, "active")));
      for (const x of rows) if (x.phone) phones.add(x.phone);
    }
    if (!phones.size) return 0;
    const [org] = await db.select({ timeFormat: schema.organizations.timeFormat }).from(schema.organizations).where(eq(schema.organizations.id, r.organizationId));
    const stop =
      stopAtIndex(
        {
          pickup: { latitude: r.pickupLat, longitude: r.pickupLon, timeZone: r.pickupTimeZone },
          delivery: { latitude: r.deliveryLat, longitude: r.deliveryLon, timeZone: r.deliveryTimeZone },
          intermediateStops: r.intermediateStops
        },
        appt.stopIndex
      )?.stop ?? null;
    const msg = driverLateMessage(r.reference, stop, appt, { format: org?.timeFormat ?? "12h", now });
    let sent = 0;
    for (const phone of phones) sent += await notifyDriverPhone(phone, msg.title, msg.body, { type: "load_late", loadId: r.id, stopIndex: appt.stopIndex });
    if (sent) logger.info("load.driver_late_pushed", { loadId: r.id, stopIndex: appt.stopIndex, state: appt.state });
    return sent;
  } catch (err) {
    logger.error("load.driver_late_push_failed", { loadId: r.id }, err);
    return 0;
  }
}
