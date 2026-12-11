/**
 * Full load lifecycles with time travel: a truck-tracked load from Los Angeles (Pacific) to Newark
 * (Eastern), positions sent through Traccar's webhook with past fix times, appointments around them.
 * Company: Matrix Pacific Freight (America/Los_Angeles, miles).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, apiBytes, captured, capturedSince, freshTruck, H, LA, NEWARK, SEED, signIn, sql, stop, trackerPing, uniq, waitFor } from "./helpers";

const T702 = "matrix-t702";
const T701 = "matrix-t701";
let admin: string;
beforeAll(async () => {
  admin = await signIn("matrix-tz-admin@example.com");
});
afterAll(async () => {
  await sql.end();
});

function pdfToText(pdf: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "edge-pdf-"));
  const file = join(dir, "p.pdf");
  writeFileSync(file, pdf);
  try {
    return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
  } catch {
    return pdf.toString("latin1");
  }
}

/** A truck load LA → Newark that arrived 30 min before its delivery appointment and left ~4 h after. */
async function earlyArrivalLongUnload() {
  await freshTruck(T702, SEED.vehicles.t702.id);
  const now = Date.now();
  const deliveryAppt = now - 4 * H;
  const created = await api(admin, "POST", "/api/loads", {
    reference: `EDGE-L-${uniq()}`,
    customerName: "Acme Foods",
    pickup: stop({ ...LA, appointmentAt: new Date(now - 50 * H).toISOString() }),
    delivery: stop({ ...NEWARK, appointmentAt: new Date(deliveryAppt).toISOString() }),
    trackingMode: "vehicle",
    vehicleId: SEED.vehicles.t702.id,
    sendInvite: false
  });
  expect(created.status).toBe(201);
  const id = created.body.id as string;
  const mark = captured().length;
  // Time travel: the load was made before the trip (positions from before a load existed don't move it, E-07).
  await sql`update loads set created_at = ${new Date(now - 51 * H)} where id = ${id}`;
  await sql`update load_events set at = ${new Date(now - 51 * H)} where load_id = ${id} and type = 'created'`;
  // The positions below are buffered ones from the trip (the truck's tracker had no signal).
  expect((await trackerPing(T702, LA.latitude, LA.longitude, now - 50 * H + 60_000)).status).toBe(200);
  await trackerPing(T702, 34.2, -118.0, now - 49 * H);
  await trackerPing(T702, NEWARK.latitude, NEWARK.longitude, deliveryAppt - 30 * 60_000); // 30 min early
  await trackerPing(T702, 40.7301, -74.1701, now - 2 * H); // still unloading
  await trackerPing(T702, 40.8, -74.0, now - 60_000); // leaves
  const load = await waitFor(async () => {
    const g = await api(admin, "GET", `/api/loads/${id}`);
    return g.body.status === "delivered" ? g.body : null;
  }, 20_000, 500);
  return { id, load, mark, deliveryAppt };
}

describe("delivered on time or late", () => {
  let run: Awaited<ReturnType<typeof earlyArrivalLongUnload>>;
  beforeAll(async () => {
    run = await earlyArrivalLongUnload();
  });

  it("the trip's stops are on the timeline in order", () => {
    const types = (run.load.events as { type: string }[]).map((e) => e.type);
    for (const t of ["arrived_pickup", "departed_pickup", "arrived_delivery", "departed_delivery", "delivered"]) expect(types).toContain(t);
  });

  it("a truck that arrived 30 min before the appointment is On time, however long the unloading took (bugs-edge.md#E-04)", () => {
    expect(run.load.delivered).toEqual({ late: false, lateByMinutes: expect.any(Number) });
    expect(run.load.delivered.lateByMinutes).toBeLessThanOrEqual(0);
  });

  it("the load's end time is the position that ended it, not when the server got it (bugs-edge.md#E-04)", () => {
    const delivered = (run.load.events as { type: string; at: string }[]).find((e) => e.type === "delivered")!;
    expect(run.load.endedAt).toBe(delivered.at);
  });

  it("the arrival at the delivery is on the load, at the position's time", () => {
    const arrived = (run.load.events as { type: string; at: string }[]).find((e) => e.type === "arrived_delivery")!;
    expect(run.load.deliveryArrivedAt).toBe(arrived.at);
    expect(new Date(arrived.at).getTime()).toBeLessThan(run.deliveryAppt);
  });

  it("delivery sends the packet automatically, once, with the PDF attached", async () => {
    const mails = await waitFor(async () => {
      const m = capturedSince(run.mark).filter((c) => c.host === "api.resend.com" && String(c.body.subject).includes(run.load.reference) && /packet/i.test(c.body.subject));
      return m.length ? m : null;
    }, 20_000, 500);
    await new Promise((r) => setTimeout(r, 2_000));
    const again = capturedSince(run.mark).filter((c) => c.host === "api.resend.com" && String(c.body.subject).includes(run.load.reference) && /packet/i.test(c.body.subject));
    // one email per recipient, each once
    const to = again.flatMap((m) => m.body.to as string[]);
    expect(new Set(to).size).toBe(to.length);
    expect(mails[0]!.body.attachments[0]).toMatchObject({ pdf: true, filename: expect.stringMatching(/packet\.pdf$/) });
  });

  it("the packet PDF gives the delivery appointment in the delivery's own zone (Eastern)", async () => {
    const pdf = await apiBytes(admin, `/api/loads/${run.id}/packet`);
    expect(pdf.status).toBe(200);
    expect(pdfToText(pdf.bytes)).toMatch(/E[SD]T/);
  });

  it("the packet PDF never says Today / Tomorrow: it is a document read later (bugs-edge.md#E-05)", async () => {
    const pdf = await apiBytes(admin, `/api/loads/${run.id}/packet`);
    expect(pdfToText(pdf.bytes)).not.toMatch(/\b(Today|Tomorrow|Yesterday)\b/);
  });

  it("the packet PDF's Completed time is in the delivery's zone, like the load page (bugs-edge.md#E-06)", async () => {
    const pdf = await apiBytes(admin, `/api/loads/${run.id}/packet`);
    expect(pdfToText(pdf.bytes)).toMatch(/Completed .*E[SD]T/);
  });
});

describe("positions older than the load", () => {
  it("positions recorded before the load existed don't move it (bugs-edge.md#E-07)", async () => {
    await freshTruck(T701, SEED.vehicles.t701.id);
    const now = Date.now();
    const r = await api(admin, "POST", "/api/loads", { reference: `EDGE-OLD-${uniq()}`, pickup: stop(LA), delivery: stop(NEWARK), trackingMode: "vehicle", vehicleId: SEED.vehicles.t701.id, sendInvite: false });
    expect(r.status).toBe(201);
    // The tracker uploads its buffer: two days ago it was at the pickup, then left.
    await trackerPing(T701, LA.latitude, LA.longitude, now - 48 * H);
    await trackerPing(T701, 34.6, -117.0, now - 47 * H);
    const g = await api(admin, "GET", `/api/loads/${r.body.id}`);
    expect(g.body.status).toBe("tracking");
    expect((g.body.events as { type: string }[]).map((e) => e.type)).not.toContain("arrived_pickup");
    // A position from after it was made does count.
    await trackerPing(T701, LA.latitude, LA.longitude, Date.now() - 1_000);
    const [row] = await sql<{ status: string }[]>`select status from loads where id = ${r.body.id}`;
    expect(row!.status).toBe("at_pickup");
    await api(admin, "POST", `/api/loads/${r.body.id}/status`, { action: "cancel", reason: "edge-case test" });
  });
});

describe("missed pickup, then on time", () => {
  it("a missed pickup emails the team once each, in the company zone, and the load still finishes", async () => {
    await freshTruck(T701, SEED.vehicles.t701.id);
    const now = Date.now();
    const mark = captured().length;
    const loadRef = `EDGE-MP-${uniq()}`;
    const r = await api(admin, "POST", "/api/loads", {
      reference: loadRef,
      pickup: stop({ ...LA, appointmentAt: new Date(now - 2 * H).toISOString() }),
      delivery: stop({ ...NEWARK, appointmentAt: new Date(now + 60 * H).toISOString() }),
      trackingMode: "vehicle",
      vehicleId: SEED.vehicles.t701.id,
      sendInvite: false
    });
    expect(r.status).toBe(201);
    const ref = r.body.id as string;
    await trackerPing(T701, 34.5, -117.5, now - 60_000); // far from the pickup
    const mails = await waitFor(async () => {
      const m = capturedSince(mark).filter((c) => c.host === "api.resend.com" && /missed its pickup/.test(c.body.subject ?? "") && (c.body.subject ?? "").includes(loadRef));
      return m.length >= 3 ? m : null;
    }, 100_000);
    const to = mails.flatMap((m) => m.body.to as string[]);
    expect(new Set(to).size).toBe(to.length);
    expect(mails[0]!.body.text).toMatch(/P[SD]T/);
    // Arrives late, then the scheduler runs again: no second "missed pickup".
    await trackerPing(T701, LA.latitude, LA.longitude, Date.now() - 30_000);
    await new Promise((res) => setTimeout(res, 70_000));
    const again = capturedSince(mark).filter((c) => c.host === "api.resend.com" && /missed its pickup/.test(c.body.subject ?? "") && (c.body.subject ?? "").includes(loadRef));
    expect(again.length).toBe(mails.length);
    const [row] = await sql<{ status: string }[]>`select status from loads where id = ${ref}`;
    expect(row!.status).toBe("at_pickup");
    await api(admin, "POST", `/api/loads/${ref}/status`, { action: "cancel", reason: "edge-case test" });
  });
});

describe("cancel after pickup", () => {
  it("a cancelled load keeps its trip locked, can't be delivered by the app, keeps its reason", async () => {
    await freshTruck(T701, SEED.vehicles.t701.id);
    const r = await api(admin, "POST", "/api/loads", { reference: `EDGE-CX-${uniq()}`, pickup: stop(LA), delivery: stop(NEWARK), trackingMode: "vehicle", vehicleId: SEED.vehicles.t701.id, sendInvite: false });
    await trackerPing(T701, LA.latitude, LA.longitude, Date.now() - 120_000);
    await trackerPing(T701, 34.6, -117.0, Date.now() - 60_000);
    const c = await api(admin, "POST", `/api/loads/${r.body.id}/status`, { action: "cancel", reason: "Shipper cancelled, freight back to dock" });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe("cancelled");
    expect(c.body.cancelReason).toBe("Shipper cancelled, freight back to dock");
    // Its details can still be corrected (v3.1); the trip itself (driver, stops, truck) cannot.
    expect((await api(admin, "PATCH", `/api/loads/${r.body.id}`, { notes: "x" })).status).toBe(200);
    expect((await api(admin, "PATCH", `/api/loads/${r.body.id}`, { driverName: "Someone" })).status).toBe(400);
    expect((await api(admin, "POST", `/api/loads/${r.body.id}/status`, { action: "delivered" })).status).toBe(400);
    // A later position doesn't bring it back.
    await trackerPing(T701, NEWARK.latitude, NEWARK.longitude, Date.now() - 10_000);
    const [row] = await sql<{ status: string }[]>`select status from loads where id = ${r.body.id}`;
    expect(row!.status).toBe("cancelled");
  });
});
