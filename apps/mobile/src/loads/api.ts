/** Owner and broker load calls (web /api/loads, /api/drivers, /api/plan) with the signed-in token. */
import { File } from "expo-file-system";
import { api, ApiError } from "../api";
import type { PacketPart } from "@rio-gps/core/packet";
import type { DriverItem, LoadDetail, LoadSummary } from "./model";
import { milesPresetDays } from "@rio-gps/core/driver-miles";
import type { DriverMilesReply, MilesRange } from "../driver/api";
import { rememberLoad, rememberLoads } from "./summaryCache";

/** The company documents a load can carry (the server's OFFICE_DOCUMENT_TYPES). */
export const OFFICE_DOCS = [
  { value: "office_rate_con", label: "Rate confirmation" },
  { value: "office_carrier_packet", label: "Carrier packet" },
  { value: "office_invoice", label: "Invoice" },
  { value: "office_other", label: "Other company document" }
] as const;
export type OfficeDocKey = (typeof OFFICE_DOCS)[number]["value"];

export interface PlanInfo {
  planName: string;
  /** Which menu the company gets: carriers (fleet) or brokers. "full" has both. */
  menu: "carrier" | "broker" | "full";
  trialEndsAt: string | null;
  /** Show the trial reminder in the last N days (older servers leave it out: 5). */
  trialReminderDays?: number;
  lockedFeatures: string[];
  /** What the signed-in person may do ("loads.write", …). Older servers leave it out: then everything shows and the server decides. */
  permissions?: string[];
}

export interface StopInput {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  appointmentAt: string | null;
  /** Arrival radius in metres; omitted = the default (the edit screen keeps an unchanged stop's own). */
  radiusM?: number;
  /** null = from the address; omitted = keep the one chosen on the web. */
  timeZone?: string | null;
  /** No appointment (first come, first served): appointmentAt is when the place opens, windowEndAt when it closes. Omitted = keep. */
  fcfs?: boolean;
  windowEndAt?: string | null;
}

export interface NewLoadInput {
  reference: string;
  customerName: string | null;
  pickupNumber?: string | null;
  deliveryNumber?: string | null;
  carrierName: string | null;
  driverName: string | null;
  driverPhone: string | null;
  /** Team load: the second driver (both are equal). */
  coDriverName?: string | null;
  coDriverPhone?: string | null;
  notes: string | null;
  intermediateStops?: import("@rio-gps/core/loads").IntermediateStop[];
  pickup: StopInput;
  delivery: StopInput;
  trackingMode: "phone" | "vehicle";
  vehicleId: string | null;
  sendInvite: boolean;
  driverConsent?: boolean;
}

export interface PaperworkDoc {
  id: string;
  itemKey: string;
  at: string;
  by: "driver" | "team";
  byName: string | null;
  contentType: string;
  /** "pickup", "delivery" or "office" (company document). */
  stop?: string;
  /** Company documents: what it is ("Rate confirmation") and whether the whole packet includes it. */
  label?: string;
  includeInPacket?: boolean;
}
export interface LoadPaperwork {
  items: { key: string; stop: "pickup" | "delivery"; label: string; kind: "doc" | "photo"; mode: "off" | "optional" | "required"; docs: PaperworkDoc[]; due: boolean; missing: boolean }[];
  other: PaperworkDoc[];
  fuelReceipts?: PaperworkDoc[];
  /** Company documents (rate confirmation...): the load's team only. Older servers leave it out. */
  office?: PaperworkDoc[];
  requiredCount: number;
  requiredDone: number;
  missing: number;
  packet: { sentAt: string | null; recipients: string[] };
}
export interface DriverDocument {
  id: string;
  kind: string;
  title: string;
  fileName: string;
  expiresOn: string | null;
  createdAt: string;
}

export interface PlaceHit {
  key: string;
  kind: "saved" | "town" | "address" | "place";
  name: string | null;
  label: string;
  latitude: number;
  longitude: number;
}

export interface DriverLookup {
  /** The driver has a RIO GPS account: the load waits in their app. */
  onRio: boolean;
  /** Signed in on a phone right now: they also get a notification at once. */
  appNow?: boolean;
  known: boolean;
  /** Full name when known, else "Marcus J.", null when not on RIO. */
  name: string | null;
  loadsWithYou: number;
}

interface GeoResult {
  label: string;
  name?: string | null;
  latitude: number;
  longitude: number;
  kind?: "town" | "address" | "place";
}
interface SavedPlace {
  id: string | null;
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
}

export const loadsApi = {
  plan: () => api.get<{ plan: PlanInfo | null; permissions?: string[] }>("plan").then((r) => (r.plan ? { ...r.plan, permissions: r.permissions } : null)),
  list: (filter: "active" | "ended" | "all" = "all") =>
    api.get<{ loads: LoadSummary[] }>("loads", { filter }).then((r) => {
      rememberLoads(r.loads);
      return r.loads;
    }),
  /** One page of loads, newest first, and how many there are in all (servers since 2026-12-20; older ones send every load). */
  page: (filter: "active" | "ended" | "all", limit: number, offset: number) =>
    api.get<{ loads: LoadSummary[]; total?: number }>("loads", { filter, limit, offset }).then((r) => {
      rememberLoads(r.loads);
      return { loads: r.loads, total: r.total ?? offset + r.loads.length, paged: r.total !== undefined };
    }),
  /** The archived loads (servers since 3.1; older servers ignore the flag, so only loads marked archived are kept). */
  archived: () => api.get<{ loads: LoadSummary[] }>("loads", { archived: 1 }).then((r) => r.loads.filter((l) => !!l.archivedAt)),
  get: (id: string) =>
    api.get<LoadDetail>(`loads/${id}`).then((l) => {
      rememberLoad(l);
      return l;
    }),
  /**
   * Edit load (U8): only the fields sent change. The server tells the driver's app. `version` (servers
   * since 2026-12-11): the load's version the form was opened on; a newer save in between is a 409.
   */
  update: (id: string, patch: { version?: number; coDriverName?: string | null; coDriverPhone?: string | null; carrierName?: string | null; reference?: string; pickupNumber?: string | null; deliveryNumber?: string | null; customerName?: string | null; notes?: string | null; intermediateStops?: NewLoadInput["intermediateStops"]; pickup?: StopInput; delivery?: StopInput; driverName?: string | null; driverPhone?: string | null; trackingMode?: "vehicle" | "phone"; vehicleId?: string }) =>
    api.send<unknown>(`loads/${id}`, { method: "PATCH", body: patch }).then((r) => r.data),
  create: (input: NewLoadInput) => api.post<{ id: string; driverLink: string | null; hasApp?: boolean; share?: { phone: string | null; message: string } | null }>("loads", input),
  shipperLink: (id: string) => api.post<{ shipperLink: string }>(`loads/${id}/shipper-link`),
  outcome: (id: string, action: "delivered" | "cancel") => api.post<unknown>(`loads/${id}/status`, { action }),
  /** Sets heading to pickup / at pickup / in transit / at delivery by hand, when a stop was missed. */
  setStage: (id: string, stage: "tracking" | "at_pickup" | "in_transit" | "at_delivery") => api.post<unknown>(`loads/${id}/status`, { action: "stage", stage }),
  /** Archive a finished load (off the everyday lists, everything kept) or bring it back. */
  archive: (id: string, archived: boolean) => api.post<unknown>(`loads/${id}/status`, { action: archived ? "archive" : "restore" }),
  /** Delete for good: only a load that never started (the server refuses any other with 409). */
  remove: (id: string) => api.send<unknown>(`loads/${id}`, { method: "DELETE" }).then((r) => r.data),
  paperwork: (id: string) => api.get<LoadPaperwork>(`loads/${id}/paperwork`),
  /** Emails the packet now (F4P): the whole packet, one stop's paperwork or chosen files, to the addresses given. */
  sendPacket: (id: string, body: { to: string[]; part: PacketPart; documentIds?: string[] }) =>
    api.post<{ sentTo: string[]; paperwork?: LoadPaperwork }>(`loads/${id}/packet`, body),
  /**
   * Adds a company document to a load from the app (N8): a rate confirmation, carrier packet, invoice
   * or other file. Company documents stay with the load's team; the driver never sees them.
   */
  addDocument: (id: string, itemKey: OfficeDocKey, file: { uri: string; name: string; type: string }, includeInPacket?: boolean) => {
    const f = new File(file.uri);
    if (!f.exists || !f.size) throw new Error("This file is no longer available. Choose it again.");
    const form = new FormData();
    form.append("itemKey", itemKey);
    // Left out, the server decides: a rate confirmation goes in the packet, other kinds stay out.
    if (includeInPacket !== undefined) form.append("includeInPacket", includeInPacket ? "1" : "0");
    form.append("file", f, file.name);
    return api.upload<LoadPaperwork>(`loads/${id}/documents`, form);
  },
  /** The driver's newest loads (current, delivered, cancelled), for the load history on their page. Empty when the plan or role has no loads. */
  driverLoads: (driverId: string) => api.get<{ loads?: LoadSummary[] }>(`drivers/${driverId}/record`).then((r) => r.loads ?? []),
  /** A driver's loads, newest first, with how many they have in all (servers since 2026-12-19 send the total). */
  driverLoadPage: (driverId: string, limit = 30) =>
    api.get<{ loads?: LoadSummary[]; loadsTotal?: number }>(`drivers/${driverId}/record`, { loads: String(limit) }).then((r) => ({ loads: r.loads ?? [], total: r.loadsTotal ?? r.loads?.length ?? 0 })),
  /**
   * One driver's miles statement for a period (servers since 2026-12-18), in the shape the miles screen
   * uses. Days are this phone's calendar days; the statement's legs carry the office's changes.
   */
  driverStatement: async (driverId: string, range: MilesRange, days?: [string, string]): Promise<DriverMilesReply> => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const [fromDay, toDay] = days ?? milesPresetDays(range, today);
    const start = new Date(`${fromDay}T00:00:00`);
    const end = new Date(`${toDay}T00:00:00`);
    end.setDate(end.getDate() + 1);
    const s = await api.get<{
      from: string;
      to: string;
      unitSystem: "imperial" | "metric";
      miles: DriverMilesReply["miles"];
      totals: { loaded: number; empty: number; total: number; loads: number };
      closedPeriod: { closedAt: string; note: string | null } | null;
    }>(`drivers/${driverId}/miles`, { from: start.toISOString(), to: end.toISOString() });
    return { range, days: [fromDay, toDay], from: s.from, to: s.to, unitSystem: s.unitSystem, miles: s.miles, totals: s.totals, closed: s.closedPeriod ? { at: s.closedPeriod.closedAt, note: s.closedPeriod.note } : null };
  },
  /** Loaded and empty miles, last 30 days (map distance; servers since 2026-12-17, older ones 404). */
  driverMiles: (driverId: string) => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);
    return api
      .get<{ drivers: { driverId: string; loadedM: number; emptyM: number; totalM: number; loads: number; emptyPct: number }[] }>("reports/driver-miles", { from: from.toISOString(), to: to.toISOString(), driverId })
      .then((r) => r.drivers[0] ?? null);
  },
  driverDocs: (driverId: string) => api.get<{ documents: DriverDocument[] }>(`drivers/${driverId}/documents`).then((r) => r.documents),
  /** Every active driver (up to 2,000), for pickers: the first page tells how many more to ask for at once. */
  async drivers(): Promise<DriverItem[]> {
    const first = await loadsApi.driverPages(1);
    if (first.items.length >= first.total) return first.items;
    return (await loadsApi.driverPages(Math.min(20, Math.ceil(first.total / 100)))).items;
  },
  /** Drivers for Driver + Load: the first `pages` pages of 100 (the list asks for more as you scroll). */
  async driverPages(pages: number): Promise<{ items: DriverItem[]; total: number }> {
    const all = await Promise.all(Array.from({ length: Math.max(1, pages) }, (_, i) => api.get<{ items: DriverItem[]; total: number }>("drivers", { pageSize: 100, page: i + 1, state: "active" })));
    const seen = new Set<string>();
    const items = all.flatMap((r) => r.items).filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)));
    return { items, total: all[0]?.total ?? items.length };
  },
  /** One driver by id, inactive too. Servers before Dec 2026 have no single-driver GET (405): walk the list there. */
  async driver(id: string): Promise<DriverItem | null> {
    try {
      return (await api.get<{ driver: DriverItem }>(`drivers/${id}`)).driver;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      if (!(e instanceof ApiError && e.status === 405)) throw e;
    }
    for (let page = 1; page <= 10; page++) {
      const r = await api.get<{ items: DriverItem[]; total: number }>("drivers", { pageSize: 100, page, state: "all" });
      const hit = r.items.find((d) => d.id === id);
      if (hit) return hit;
      if (page * 100 >= r.total) break;
    }
    return null;
  },
  askLocation: (driverId: string) => api.post<unknown>(`drivers/${driverId}/ask-location`, {}),
  lookup: (phone: string) => api.get<DriverLookup>("drivers/lookup", { phone }),
  /** Saved places first, then live suggestions (towns, streets, businesses); `search` asks the full address search. */
  async places(q: string, near: { latitude: number; longitude: number } | null): Promise<PlaceHit[]> {
    const nearQ = near ? `${near.latitude.toFixed(1)},${near.longitude.toFixed(1)}` : undefined;
    const [saved, live] = await Promise.all([
      api.get<{ places: SavedPlace[] }>("loads/places", { q }).then((r) => r.places).catch(() => [] as SavedPlace[]),
      q.trim().length >= 2 ? api.get<{ live: boolean; results: GeoResult[] }>("geocode", { suggest: 1, q, near: nearQ }).then((r) => r.results).catch(() => [] as GeoResult[]) : Promise.resolve([] as GeoResult[])
    ]);
    const hits: PlaceHit[] = saved.slice(0, 3).map((p, i) => ({ key: `s${i}`, kind: "saved", name: p.name, label: p.address, latitude: p.latitude, longitude: p.longitude }));
    for (const [i, r] of live.entries()) {
      if (hits.some((h) => h.label === r.label)) continue;
      hits.push({ key: `g${i}`, kind: r.kind ?? "address", name: r.name ?? null, label: r.label, latitude: r.latitude, longitude: r.longitude });
    }
    return hits;
  },
  /** The full address search (finds house numbers the type-ahead misses). */
  search: (q: string) =>
    api.get<{ results: GeoResult[] }>("geocode", { q }).then((r) => r.results.map((g, i): PlaceHit => ({ key: `f${i}`, kind: g.kind ?? "address", name: g.name ?? null, label: g.label, latitude: g.latitude, longitude: g.longitude })))
};
