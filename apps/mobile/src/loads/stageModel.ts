/**
 * The status pill of a load card as a control (owner app lists): which loads get one and what
 * its sheet offers. The stages and their order come from core (manualStageChoices), the same
 * rule as the website's Loads list.
 */
import { manualStageChoices, type LoadManualStage, type LoadStatus } from "@rio-gps/core/loads";
import { ACTIONS } from "../components/actions";
import type { SheetOption } from "../components/OptionSheet";

export type StageChoice = LoadManualStage | "delivered";

/** Can this load's stage be set from its card? Only by people who can change loads, on a load under way that has a driver or truck. */
export function canSetStage(load: { status: LoadStatus }, canWrite: boolean, needsDriver = false): boolean {
  return canWrite && !needsDriver && manualStageChoices(load.status).length > 0;
}

/** The sheet's rows: every stage in trip order, then "Mark as delivered"; `value` is the stage to tick. */
export function stageSheet(status: LoadStatus): { options: SheetOption<StageChoice>[]; value: StageChoice | undefined } {
  const choices = manualStageChoices(status);
  if (!choices.length) return { options: [], value: undefined };
  return {
    options: [...choices.map((c) => ({ value: c.stage as StageChoice, label: c.label })), { value: "delivered", label: ACTIONS.delivered.label, note: "Tracking stops. This can't be undone." }],
    value: choices.find((c) => c.current)?.stage
  };
}
