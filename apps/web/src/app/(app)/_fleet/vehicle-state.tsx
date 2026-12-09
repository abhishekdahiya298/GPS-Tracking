import { StatusChip, STATUS_THEME } from "@/components/app/status-chip";
import type { PhoneState, VehicleState } from "@/lib/fleet-list";

/** Vehicle status words and colours: the shared status theme (map, dashboard, lists). */
export const VEHICLE_STATE_META: Record<VehicleState, { label: string; tone: "success" | "warning" | "neutral" | "info"; color: string }> = {
  moving: { label: STATUS_THEME.moving.label, tone: "success", color: STATUS_THEME.moving.color },
  idle: { label: STATUS_THEME.idle.label, tone: "warning", color: STATUS_THEME.idle.color },
  stopped: { label: STATUS_THEME.stopped.label, tone: "info", color: STATUS_THEME.stopped.color },
  power_cut: { label: STATUS_THEME.power_cut.label, tone: "warning", color: STATUS_THEME.power_cut.color },
  parked: { label: STATUS_THEME.parked.label, tone: "info", color: STATUS_THEME.parked.color },
  offline: { label: STATUS_THEME.offline.label, tone: "neutral", color: STATUS_THEME.offline.color },
  never_seen: { label: STATUS_THEME.never_seen.label, tone: "neutral", color: STATUS_THEME.never_seen.color },
  inactive: { label: STATUS_THEME.inactive.label, tone: "neutral", color: STATUS_THEME.inactive.color },
  phone: { label: STATUS_THEME.phone.label, tone: "info", color: STATUS_THEME.phone.color },
  no_device: { label: STATUS_THEME.no_device.label, tone: "info", color: STATUS_THEME.no_device.color }
};

/** What a driver's phone says, in the Drivers page words. */
export const PHONE_STATE_WORD: Record<PhoneState, string> = { moving: "Driving", stopped: "Stopped", offline: "No signal" };

/** "Driver's phone · Driving" for a vehicle without a tracker; the plain status otherwise. */
export function phoneLabel(state: VehicleState, phoneState: PhoneState | null | undefined): string | undefined {
  return state === "phone" ? `Driver's phone · ${PHONE_STATE_WORD[phoneState ?? "offline"]}` : undefined;
}

export function VehicleStateBadge({ state, phoneState }: { state: VehicleState; phoneState?: PhoneState | null }) {
  return <StatusChip status={state} label={phoneLabel(state, phoneState)} />;
}
