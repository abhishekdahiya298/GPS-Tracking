import { stopDeadline } from "@rio-gps/core/loads";

/**
 * The times a load is late against, per stop (core stopDeadline): the appointment, or for a
 * "no appointment (FCFS)" stop the end of its open hours; null = never late for that stop.
 * The ETA and "late" rules take these in place of the appointment, so a first come, first
 * served stop is not flagged late while the place is still open.
 */
export interface DeadlineRow {
  pickupAppointmentAt: Date | null;
  pickupFcfs?: boolean | null;
  pickupWindowEndAt?: Date | null;
  deliveryAppointmentAt: Date | null;
  deliveryFcfs?: boolean | null;
  deliveryWindowEndAt?: Date | null;
}

export const pickupDeadline = (r: DeadlineRow): Date | null => stopDeadline({ appointmentAt: r.pickupAppointmentAt, fcfs: r.pickupFcfs, windowEndAt: r.pickupWindowEndAt });
export const deliveryDeadline = (r: DeadlineRow): Date | null => stopDeadline({ appointmentAt: r.deliveryAppointmentAt, fcfs: r.deliveryFcfs, windowEndAt: r.deliveryWindowEndAt });

/** The stops in between with their appointment replaced by the time they are late against. */
export function deadlineStops<T extends { appointmentAt: string | null; fcfs?: boolean; windowEndAt?: string | null }>(stops: readonly T[]): T[] {
  return stops.map((s) => (s.fcfs ? { ...s, appointmentAt: s.windowEndAt ?? null } : s));
}
