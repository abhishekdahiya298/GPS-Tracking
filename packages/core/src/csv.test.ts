import { describe, expect, it } from "vitest";
import { csvCell, csvFile, csvTime, csvZone, DRIVER_APP_WORD, statusWord, VEHICLE_STATUS_WORD } from "./csv.js";
import { VEHICLE_LIVE_LABEL } from "./vehicle-status.js";

describe("csv exports", () => {
  it("writes times in the company's zone, 24-hour, never UTC ISO", () => {
    expect(csvTime("2026-12-10T10:52:33.815Z", "America/Toronto")).toBe("2026-12-10 05:52");
    expect(csvTime(new Date("2026-07-01T00:30:00Z"), "America/Vancouver")).toBe("2026-06-30 17:30");
    expect(csvTime(null, "America/Toronto")).toBe("");
    expect(csvTime("not a date", "America/Toronto")).toBe("");
    expect(csvZone("America/Toronto", "2026-12-10T10:00:00Z")).toBe("EST");
  });

  it("uses the app's status words, the same as the live status labels", () => {
    for (const [k, v] of Object.entries(VEHICLE_LIVE_LABEL)) expect(VEHICLE_STATUS_WORD[k]).toBe(v);
    expect(statusWord(VEHICLE_STATUS_WORD, "offline")).toBe("No signal");
    expect(statusWord(DRIVER_APP_WORD, "no_app")).toBe("No app yet");
    expect(statusWord(VEHICLE_STATUS_WORD, "weird_code")).toBe("Other");
    expect(statusWord(VEHICLE_STATUS_WORD, null)).toBe("");
  });

  it("quotes when needed and never starts a formula", () => {
    expect(csvCell('Say "hi", ok')).toBe('"Say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-80.31")).toBe("-80.31");
    expect(csvCell(-80.31)).toBe("-80.31");
    expect(csvFile(["A", "B"], [[1, null]])).toBe("\ufeffA,B\r\n1,\r\n");
  });
});
