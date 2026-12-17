import { describe, expect, it } from "vitest";
import { deleteReasonLabel, DELETE_REASONS, inTrash, isDeleteReason, purgeCutoff, removedByText, trashBody, trashDaysLeft, trashLeftText, trashThing, trashTitle, TRASH_DAYS } from "./document-trash.js";

const now = new Date("2026-12-17T12:00:00Z");
const daysAgo = (d: number) => new Date(+now - d * 86_400_000);

describe("document trash", () => {
  it("keeps files 30 days", () => {
    expect(TRASH_DAYS).toBe(30);
    expect(+purgeCutoff(now)).toBe(+daysAgo(30));
  });
  it("is in the trash until 30 days have passed", () => {
    expect(inTrash(daysAgo(0), now)).toBe(true);
    expect(inTrash(daysAgo(29.9), now)).toBe(true);
    expect(inTrash(daysAgo(30), now)).toBe(false);
    expect(inTrash(null, now)).toBe(false);
    expect(inTrash("not a date", now)).toBe(false);
  });
  it("counts the days left", () => {
    expect(trashDaysLeft(daysAgo(0), now)).toBe(30);
    expect(trashDaysLeft(daysAgo(29.5), now)).toBe(1);
    expect(trashDaysLeft(daysAgo(31), now)).toBe(0);
    expect(trashLeftText(daysAgo(18), now)).toBe("Deleted for good in 12 days");
    expect(trashLeftText(daysAgo(29.5), now)).toBe("Deleted tomorrow");
    expect(trashLeftText(daysAgo(40), now)).toBe("Deleted today");
  });
  it("knows the reason chips", () => {
    expect(DELETE_REASONS.map((r) => r.label)).toEqual(["Wrong load", "Blurry", "Duplicate", "Other"]);
    expect(isDeleteReason("blurry")).toBe(true);
    expect(isDeleteReason("drop table")).toBe(false);
    expect(deleteReasonLabel("wrong_load")).toBe("Wrong load");
    expect(deleteReasonLabel(null)).toBeNull();
    expect(deleteReasonLabel("future_reason")).toBeNull();
  });
  it("speaks plainly", () => {
    expect(trashThing("image/jpeg")).toBe("photo");
    expect(trashThing("application/pdf")).toBe("file");
    expect(trashTitle("photo")).toBe("Move this photo to trash?");
    expect(trashBody("photo")).toBe("You can restore it for 30 days from Recently deleted. After that it's erased for good.");
    expect(trashBody("record")).toContain("restore the record");
    expect(removedByText("Maria", "blurry")).toBe("Removed by Maria · Blurry");
    expect(removedByText(null, null)).toBe("Removed");
  });
});
