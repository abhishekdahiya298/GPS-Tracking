/**
 * One name, one icon for every action that shows on more than one screen (driver, owner and
 * broker): Call is always "Call" with the same phone icon, a fuel receipt is always
 * "Add fuel receipt" with the pump. Screens take the words and the icon from here, so the same
 * action never reads two ways. No React here, so it is unit-tested (actions.test.ts).
 */
import type { ChipIcon } from "./chipMeaning";

const ion = (name: Extract<ChipIcon, { set: "ion" }>["name"]): ChipIcon => ({ set: "ion", name });
const mci = (name: Extract<ChipIcon, { set: "mci" }>["name"]): ChipIcon => ({ set: "mci", name });

export const ACTIONS = {
  call: { label: "Call", icon: ion("call-outline") },
  call_dispatch: { label: "Call dispatch", icon: ion("call-outline") },
  /** Opens the live map on the driver or vehicle. */
  map: { label: "Map", icon: ion("map-outline") },
  navigate: { label: "Navigate", icon: ion("navigate") },
  change_status: { label: "Change status", icon: ion("flag-outline") },
  delivered: { label: "Mark as delivered", icon: ion("checkmark-circle-outline") },
  /** The driver sends shipment paperwork: bill of lading, proof of delivery, photos. */
  paperwork: { label: "Add BOL / POD", icon: ion("document-text-outline") },
  fuel: { label: "Add fuel receipt", icon: mci("gas-station-outline") },
  fuel_list: { label: "Fuel receipts", icon: mci("gas-station-outline") },
  documents: { label: "View documents", icon: ion("folder-open-outline") },
  add_document: { label: "Add a document", icon: ion("add") }
} as const satisfies Record<string, { label: string; icon: ChipIcon }>;

export type ActionKey = keyof typeof ACTIONS;

/** "View documents (3)": the action's words, with how many when a count is known. */
export function actionLabel(key: ActionKey, count?: number | null): string {
  const { label } = ACTIONS[key];
  return count == null ? label : `${label} (${count})`;
}
