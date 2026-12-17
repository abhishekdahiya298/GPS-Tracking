/**
 * The 30-day document trash, shared by the website, the owner app and the driver app.
 *
 * Removing a load photo, a driver or vehicle document or a service record never erases the file at
 * once: it goes to the trash, the office can restore it for TRASH_DAYS days, and a daily job then
 * erases the file for good. Only admins and fleet managers move files to the trash (rbac
 * "documents.delete"); a driver can still take back a photo they sent before delivery, into the
 * same trash.
 */

export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

/** Why it was removed: optional chips on the "Move to trash" dialog. */
export const DELETE_REASONS = [
  { key: "wrong_load", label: "Wrong load" },
  { key: "blurry", label: "Blurry" },
  { key: "duplicate", label: "Duplicate" },
  { key: "other", label: "Other" }
] as const;
export type DeleteReason = (typeof DELETE_REASONS)[number]["key"];
export const DELETE_REASON_KEYS = DELETE_REASONS.map((r) => r.key) as [DeleteReason, ...DeleteReason[]];

export function isDeleteReason(value: unknown): value is DeleteReason {
  return typeof value === "string" && (DELETE_REASON_KEYS as string[]).includes(value);
}

/** "Blurry"; null for no reason or one this version doesn't know. */
export function deleteReasonLabel(reason: string | null | undefined): string | null {
  return DELETE_REASONS.find((r) => r.key === reason)?.label ?? null;
}

/** Rows deleted before this moment are erased by the purge. */
export function purgeCutoff(now: Date | number = Date.now()): Date {
  return new Date(+now - TRASH_DAYS * DAY_MS);
}

/** Still in the trash (restorable) at `now`. */
export function inTrash(deletedAt: Date | string | null | undefined, now: Date | number = Date.now()): boolean {
  if (!deletedAt) return false;
  const at = +new Date(deletedAt);
  return Number.isFinite(at) && at > +purgeCutoff(now);
}

/** Whole days left before the file is erased for good (1 on the last day, 0 once gone). */
export function trashDaysLeft(deletedAt: Date | string, now: Date | number = Date.now()): number {
  const left = +new Date(deletedAt) + TRASH_DAYS * DAY_MS - +now;
  return left <= 0 ? 0 : Math.ceil(left / DAY_MS);
}

/** "Deleted in 12 days" / "Deleted tomorrow" / "Deleted today". */
export function trashLeftText(deletedAt: Date | string, now: Date | number = Date.now()): string {
  const days = trashDaysLeft(deletedAt, now);
  if (days <= 0) return "Deleted today";
  if (days === 1) return "Deleted tomorrow";
  return `Deleted for good in ${days} days`;
}

export type TrashThing = "photo" | "file" | "document" | "record";

/** Photos read as photos; PDFs and the rest as files. */
export function trashThing(contentType: string | null | undefined): TrashThing {
  return contentType?.startsWith("image/") ? "photo" : "file";
}

/** "Move this photo to trash?" */
export function trashTitle(thing: TrashThing): string {
  return `Move this ${thing} to trash?`;
}

/** The line under the title on the confirmation. */
export function trashBody(thing: TrashThing): string {
  const it = thing === "record" ? "the record" : "it";
  return `You can restore ${it} for ${TRASH_DAYS} days from Recently deleted. After that it's erased for good.`;
}

/** The toast after a move to trash. */
export function trashToast(label: string): string {
  return `${label} moved to trash`;
}

/** "Removed by Maria · Blurry" on a Recently deleted row. */
export function removedByText(by: string | null | undefined, reason: string | null | undefined): string {
  return [by ? `Removed by ${by}` : "Removed", deleteReasonLabel(reason)].filter(Boolean).join(" · ");
}

/** How long the Undo button stays on the toast. */
export const UNDO_MS = 10_000;
