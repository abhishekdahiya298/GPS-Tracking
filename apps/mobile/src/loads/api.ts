/** Owner and broker load calls (web /api/loads, /api/drivers, /api/plan) with the signed-in token. */
import { api } from "../api";
import type { DriverItem, LoadDetail, LoadSummary } from "./model";

export interface PlanInfo {
  planName: string;
  /** Which menu the company gets: carriers (fleet) or brokers. "full" has both. */
  menu: "carrier" | "broker" | "full";
  trialEndsAt: string | null;
  lockedFeatures: string[];
}

export interface StopInput {
  name: string | null;
  address: string;
  latitude: number;
  longitude: number;
  appointmentAt: string | null;
}

export interface NewLoadInput {
  reference: string;
  customerName: string | null;
  carrierName: string | null;
  driverName: string | null;
  driverPhone: string | null;
  notes: string | null;
  pickup: StopInput;
  delivery: StopInput;
  trackingMode: "phone" | "vehicle";
  vehicleId: string | null;
  sendInvite: boolean;
  driverConsent: boolean;
}

export interface PaperworkDoc {
  id: string;
  itemKey: string;
  at: string;
  by: "driver" | "team";
  byName: string | null;
  contentType: string;
}
export interface LoadPaperwork {
  items: { key: string; stop: "pickup" | "delivery"; label: string; kind: "doc" | "photo"; mode: "off" | "optional" | "required"; docs: PaperworkDoc[]; due: boolean; missing: boolean }[];
  other: PaperworkDoc[];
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
  /** The number has the RIO GPS app signed in: the load goes straight to it. */
  onRio: boolean;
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
  plan: () => api.get<{ plan: PlanInfo | null }>("plan").then((r) => r.plan),
  list: (filter: "active" | "ended" | "all" = "all") => api.get<{ loads: LoadSummary[] }>("loads", { filter }).then((r) => r.loads),
  get: (id: string) => api.get<LoadDetail>(`loads/${id}`),
  create: (input: NewLoadInput) => api.post<{ id: string; driverLink: string | null; hasApp?: boolean }>("loads", input),
  shipperLink: (id: string) => api.post<{ shipperLink: string }>(`loads/${id}/shipper-link`),
  outcome: (id: string, action: "delivered" | "cancel") => api.post<unknown>(`loads/${id}/status`, { action }),
  paperwork: (id: string) => api.get<LoadPaperwork>(`loads/${id}/paperwork`),
  /** Emails the packet now to the company's packet list. */
  emailPacket: (id: string) => api.post<{ sent?: boolean; to?: string[] }>(`loads/${id}/packet`, {}),
  driverDocs: (driverId: string) => api.get<{ documents: DriverDocument[] }>(`drivers/${driverId}/documents`).then((r) => r.documents),
  drivers: () => api.get<{ items: DriverItem[]; total: number }>("drivers", { pageSize: 100, state: "active" }).then((r) => r.items),
  /** One driver by id: walks the list pages (the API has no single-driver GET), up to 1,000 drivers, inactive too. */
  async driver(id: string): Promise<DriverItem | null> {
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
