import { describe, expect, it } from "vitest";
import { deleteReasonOf, trashRow, wantsTrash } from "./document-trash";

const now = new Date("2026-12-17T12:00:00Z");

describe("document trash (server helpers)", () => {
  it("reads the optional reason from the body or the query; unknown words are dropped", async () => {
    const body = (b: unknown) => new Request("http://x/y", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    expect(await deleteReasonOf(body({ reason: "blurry" }))).toBe("blurry");
    expect(await deleteReasonOf(body({ reason: "<script>" }))).toBeNull();
    expect(await deleteReasonOf(new Request("http://x/y?reason=duplicate", { method: "DELETE" }))).toBe("duplicate");
    expect(await deleteReasonOf(new Request("http://x/y", { method: "DELETE" }))).toBeNull();
  });
  it("opens trashed files only when asked", () => {
    expect(wantsTrash(new Request("http://x/y?trash=1"))).toBe(true);
    expect(wantsTrash(new Request("http://x/y"))).toBe(false);
  });
  it("a trash row says how long it stays and never passes an unknown reason", () => {
    const row = trashRow({ id: "a", label: "Seal photo", contentType: "image/png", fileName: null, deletedAt: new Date("2026-12-07T12:00:00Z"), by: "Maria", reason: "nonsense" }, now);
    expect(row).toEqual({ id: "a", label: "Seal photo", contentType: "image/png", fileName: null, deletedAt: "2026-12-07T12:00:00.000Z", by: "Maria", reason: null, daysLeft: 20 });
  });
});
