import { describe, expect, it } from "vitest";
import { loadMeaning, MEANINGS } from "../components/chipMeaning";
import { carrierLoadPill } from "./carrierModel";
import { loadCardTint, type LoadSummary } from "./model";

const TZ = "America/Toronto";
const NOW = Date.parse("2026-12-10T19:00:00Z"); // Thu 2:00 PM in Toronto
const stop = (address: string) => ({ name: null, address, latitude: 43.6, longitude: -79.6, radiusM: 300, appointmentAt: null, timeZone: TZ });
const load = (over: Partial<LoadSummary> = {}): LoadSummary => ({
  id: "l1",
  reference: "NL-4412",
  status: "in_transit",
  carrierName: "Dhillon Transport",
  customerName: "Costco Depot",
  cancelReason: null,
  routeDistanceM: null,
  driverName: "Gurpreet Kaur",
  driverPhone: "+14165550142",
  trackingMode: "phone",
  vehicle: null,
  pickup: stop("100 Ethel Ave, Brampton, ON L6T 1E2, Canada"),
  delivery: { ...stop("4438 King St E, Kitchener, ON N2P 2G4, Canada"), latitude: 43.4, longitude: -80.4 },
  lastPosition: { latitude: 43.5, longitude: -80.1, accuracyM: 10, speedKph: 90, at: "2026-12-10T18:59:00Z" },
  sharingStopped: false,
  stale: false,
  eta: { target: "delivery", at: "2026-12-10T21:55:00Z", distanceM: 31_000, lateByMinutes: null, late: false },
  hasShipperLink: false,
  createdAt: "2026-12-10T13:00:00Z",
  updatedAt: "2026-12-10T18:59:00Z",
  ...over
});

describe("the card's wash (one rule for broker and carrier cards)", () => {
  const late = { target: "delivery" as const, at: "2026-12-10T21:55:00Z", distanceM: 31_000, lateByMinutes: 25, late: true };
  const cases: Partial<LoadSummary>[] = [
    {},
    { status: "tracking" },
    { status: "at_pickup" },
    { status: "at_delivery" },
    { eta: late },
    { stale: true },
    { stale: true, trackingMode: "vehicle", vehicle: { id: "v1", name: "Truck 101" } },
    { sharingStopped: true },
    { status: "invited", lastPosition: null, eta: null },
    { status: "invited", lastPosition: null, eta: null, trackingMode: "vehicle", vehicle: { id: "v1", name: "Truck 101" } },
    { status: "tracking", startsLater: true, lastPosition: null, eta: null },
    { status: "tracking", lastPosition: null, eta: null },
    { status: "delivered" },
    { status: "cancelled" },
    { status: "declined" }
  ];
  const washOf = (tone: string) => (tone === "quiet" ? "neutral" : tone);
  it("the broker card's wash has the colour of its status pill, for every status (grey ones too)", () => {
    for (const c of cases) {
      const l = load(c);
      expect(loadCardTint(l, NOW), JSON.stringify(c)).toBe(washOf(MEANINGS[loadMeaning(l, NOW)].tone));
    }
    // Before: starts later, cancelled and no signal had a plain white card on the broker side.
    expect(loadCardTint(load({ status: "cancelled" }), NOW)).toBe("neutral");
    expect(loadCardTint(load({ stale: true, trackingMode: "vehicle" }), NOW)).toBe("neutral");
  });
  it("the carrier card's wash is the same rule, plus red for a load that needs a driver", () => {
    for (const c of cases) {
      const l = load(c);
      const pill = carrierLoadPill(l, NOW);
      expect(loadCardTint(l, NOW, pill.meaning === "needs_driver"), JSON.stringify(c)).toBe(washOf(MEANINGS[pill.meaning].tone));
    }
    const nobody = load({ status: "invited", driverName: null, driverPhone: null, lastPosition: null, eta: null });
    expect(carrierLoadPill(nobody, NOW).meaning).toBe("needs_driver");
    expect(loadCardTint(nobody, NOW, true)).toBe("bad");
  });
});
