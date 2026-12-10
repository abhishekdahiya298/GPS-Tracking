import { describe, expect, it } from "vitest";
import { adminPasswordResetEmail, alertEmail, delayText, driverPasswordResetEmail, durationText, leadEmail, loadPacketEmail, maintenanceEmail, mapLink, passwordResetEmail, renewalEmail } from "./email";

const BRAND = /RIO GPS<\/p>\s*<h1/;

describe("link lifetimes and delays read in plain words", () => {
  it("never says 1440 minutes", () => {
    expect(durationText(1440)).toBe("24 hours");
    expect(durationText(30)).toBe("30 minutes");
    expect(durationText(60)).toBe("1 hour");
    expect(durationText(72 * 60)).toBe("3 days");
    expect(delayText(87)).toBe("1 h 27 min");
    expect(delayText(45)).toBe("45 min");
    expect(delayText(180)).toBe("3 h");
  });
});

describe("admin reset email (bug 11)", () => {
  it("says an admin reset it, and 24 hours", () => {
    const m = adminPasswordResetEmail("bob@a.test", "Bob", "Acme Fleet", "https://app.test/reset-password?token=x", 1440);
    expect(m.template).toBe("admin_password_reset");
    expect(m.text).toContain("An administrator at Acme Fleet reset your RIO GPS password");
    expect(m.text).toContain("expires in 24 hours");
    expect(m.text).not.toContain("1440");
    expect(m.text).not.toContain("If you didn't ask for this");
    expect(m.html).not.toContain("you can ignore it");
    expect(passwordResetEmail("a@a.test", "A", "https://x", 30).text).toContain("expires in 30 minutes");
  });
});

describe("alert email map link (bug 12)", () => {
  it("rounds coordinates to 6 decimals and long delays to hours", () => {
    expect(mapLink(42.00438179606597, -80.30999999999999)).toBe("https://www.openstreetmap.org/?mlat=42.004382&mlon=-80.31#map=16/42.004382/-80.31");
    const m = alertEmail("a@x.test", "A", { type: "load_late", ruleName: "Load PO-1", vehicleName: null, occurredAt: "2026-09-25T19:52:07Z", latitude: 42.00438179606597, longitude: -86.2546000000163, details: { reference: "PO-1", lateByMinutes: 87, target: "delivery" } }, "https://x/loads/1");
    expect(m.text).toContain("mlat=42.004382&mlon=-86.2546");
    expect(m.text).not.toMatch(/\d\.\d{7,}/);
    expect(m.text).toContain("About 1 h 27 min after the delivery appointment");
  });
});

describe("lead emails to the platform admins (bug 13)", () => {
  const base = { name: "Pat", company: "Acme", email: "pat@acme.test", phone: null, fleetSize: "", country: "", message: "Wants: Plan change" };
  it("an upgrade request is titled as one and leaves out empty values", () => {
    const m = leadEmail("admin@rio.test", { ...base, plan: "RIO Fleet Free" }, "upgrade");
    expect(m.subject).toBe("Upgrade request: Acme");
    expect(m.html).toContain("Upgrade request");
    expect(m.html).not.toContain("pricing request");
    expect(m.text).not.toMatch(/Fleet size|Phone: -|- vehicles|Country/);
    expect(m.text).toContain("Plan: RIO Fleet Free");
  });
  it("a sign-up is titled as a sign-up; pricing stays as it was", () => {
    const s = leadEmail("admin@rio.test", { ...base, fleetSize: "6-20", country: "CA", plan: "RIO Fleet" }, "signup");
    expect(s.subject).toBe("New sign-up: Acme");
    expect(s.text).toContain("Fleet size: 6-20 vehicles");
    expect(s.text).toContain("Country: Canada");
    expect(leadEmail("admin@rio.test", { ...base, fleetSize: "1-5", country: "US" }).subject).toBe("Pricing request: Acme");
  });
});

describe("maintenance and renewal emails agree (bug 14)", () => {
  it("dates as 'Oct 31, 2026' and whole distances in the company unit", () => {
    const m = maintenanceEmail("a@x.test", "A", { orgName: "Acme", vehicleName: "Truck 7", itemName: "Oil change", state: "overdue", status: { kmSinceService: 1330.3, kmRemaining: -30.2, daysRemaining: -5, dueDate: "2026-10-31" } }, "https://x/maintenance", "imperial");
    expect(m.text).toContain("Due date: Oct 31, 2026 (5 days ago)");
    expect(m.text).toContain("Driven since last service: 827 mi");
    expect(m.text).not.toMatch(/2026-10-31|\d+\.\d mi/);
    const r = renewalEmail("a@x.test", "A", { orgName: "Acme", vehicleName: "Truck 7", title: "Plate", type: "registration", state: "due_soon", dueDate: "2026-12-05", daysRemaining: 3 }, "https://x/r");
    expect(r.text).toContain("Due date: Dec 5, 2026");
  });
});

describe("packet and driver reset emails use the branded layout (bug 15)", () => {
  it("packet", () => {
    const m = loadPacketEmail("c@x.test", { reference: "PO-<1>", what: "paperwork packet", loadUrl: "https://app.test/loads/1", attached: true });
    expect(m.html).toMatch(BRAND);
    expect(m.html).toContain("PO-&lt;1&gt;");
    expect(m.subject).toBe("Load PO-<1>: paperwork packet");
    expect(m.template).toBe("load_packet");
  });
  it("driver reset", () => {
    const m = driverPasswordResetEmail("d@x.test", "https://app.test/driver-app/reset#token=abc", 60);
    expect(m.html).toMatch(BRAND);
    expect(m.text).toContain("The link works for 1 hour");
    expect(m.template).toBe("driver_password_reset");
  });
});

describe("missed appointment alert email (2026-12-10)", () => {
  it("names the appointment in the stop's zone, the reader's clock only in brackets", () => {
    const details = { reference: "4903116-1", target: "delivery", missed: true, minutesAgo: 72, lateByMinutes: 72, appointmentAt: "2026-12-10T15:30:00Z", timeZone: "America/New_York" };
    const m = alertEmail("a@x.test", "A", { type: "load_late", ruleName: "Load 4903116-1", vehicleName: null, occurredAt: "2026-12-10T16:42:00Z", latitude: null, longitude: null, details }, "https://x/loads/1", "imperial", { timeZone: "America/Los_Angeles", timeFormat: "12h" });
    expect(m.subject).toBe("RIO GPS alert: Load 4903116-1 missed its delivery appointment");
    expect(m.text).toContain("Appointment: 10:30 AM EST (7:30 AM PST your time)");
    expect(m.text).toContain("The appointment passed 1 h 12 min ago and the delivery isn't reached yet.");
    const same = alertEmail("a@x.test", "A", { type: "load_late", ruleName: "Load 4903116-1", vehicleName: null, occurredAt: "2026-12-10T16:42:00Z", latitude: null, longitude: null, details }, "https://x/loads/1", "imperial", { timeZone: "America/Toronto", timeFormat: "12h" });
    expect(same.text).toContain("Appointment: 10:30 AM EST\n");
  });
});
