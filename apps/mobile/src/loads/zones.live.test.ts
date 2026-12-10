// Test matrix harness: renders LIVE server data with the apps' own formatting functions.
//
// The web e2e spec consistency-loads.spec.ts writes a snapshot of /api/loads (owner/broker app
// list, same JSON as /api/v1/loads) and /api/driver-app/loads (driver app) for the seeded
// multi-zone company. Run:
//   MATRIX_LIVE=/tmp/rio-e2e-localhost_3080/matrix/live-snapshot.json npx vitest run src/loads/zones.live.test.ts
// Skipped when MATRIX_LIVE is not set (CI without a server).
process.env.TZ = process.env.MATRIX_PHONE_TZ ?? "America/Los_Angeles"; // the owner's phone in the report

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stopZone } from "@rio-gps/core/stop-time";
import { arrivalLine, deliveredWords, driverStop, loadPill, type DriverLoad } from "../driver/model";
import { progressText } from "./brokerModel";
import { carrierLoadPill, loadLine } from "./carrierModel";
import type { LoadSummary } from "./model";

const file = process.env.MATRIX_LIVE;
const snap = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
const takenAt = snap ? Date.parse(snap.takenAt) : Date.now();
const clocks = (s: string) => [...s.matchAll(/(\d{1,2}:\d{2}\s?[AP]M)(?:\s([A-Z]{2,4}))?/g)].map((m) => ({ time: m[1]!.replace(/\s/, " "), zone: m[2] ?? null }));
const zoneClock = (iso: string, zone: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });

describe.skipIf(!snap)("live: owner app, broker app and driver app render the same load the same way", () => {
  const owner: LoadSummary[] = snap?.owner ?? [];
  const drivers: Record<string, DriverLoad[]> = snap?.driver ?? {};
  const open = owner.filter((l) => /^MTZ-/.test(l.reference) && !["cancelled", "declined"].includes(l.status));

  it("has the seeded loads", () => {
    expect(open.length).toBeGreaterThanOrEqual(6);
  });

  for (const l of open) {
    // M-1: the broker summary's "Delivered Wed 5:29 AM" (dayTime) drops the zone.
    (l.status === "delivered" ? it.fails : it)(`${l.reference}: every clock on the owner card is in a named zone [M-1 when delivered]`, () => {
      const lines = [loadLine(l).text, progressText(l, takenAt, true).text];
      for (const line of lines) {
        for (const c of clocks(line)) {
          expect(c.zone, `"${line}" names the zone`).not.toBeNull();
        }
      }
    });

    // W-7: a load that auto-started while the driver is still on another one is "late to pickup" for the owner only.
    (l.reference === "MTZ-1004" ? it.fails : it)(`${l.reference}: driver app and owner app agree on the clock and on late`, () => {
      const d = Object.values(drivers).flat().find((x) => x.reference === l.reference);
      if (!d) return; // not on a driver's list (ended, or another company's driver)
      const stop = driverStop(d);
      const line = stop ? arrivalLine(d, { ...stop, kind: stop.kind, appointmentAt: stop.appointmentAt ?? null } as never, takenAt) : null;
      if (stop?.appointmentAt && line) {
        // DriverLoad's pickup/delivery type has no timeZone although the API sends it (driver-app DriverLoadDto).
        const tz = (stop as { timeZone?: string | null }).timeZone;
        const zone = stopZone({ lat: stop.lat, lon: stop.lon, ...(tz ? { timeZone: tz } : {}) } as never);
        expect(line.text).toContain(zoneClock(stop.appointmentAt, zone));
      }
      const driverLate = d.status === "delivered" ? deliveredWords(d).late : loadPill(d, true, takenAt).label === "Late";
      const ownerLate = l.status === "delivered" ? loadLine(l).after?.tone === "bad" : carrierLoadPill(l).label === "Late" || loadLine(l).after?.tone === "bad";
      expect({ ref: l.reference, ownerLate }).toEqual({ ref: l.reference, ownerLate: driverLate });
    });
  }
});
