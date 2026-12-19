import { File } from "expo-file-system";
import type { LoadDistance } from "@rio-gps/core/loads";
/**
 * The driver app's own sign-in, kept apart from an owner's account: a different token, stored
 * under its own key, sent only to /api/v1/driver-app/*. A phone is signed in as one or the other.
 */
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createApiClient, type TokenStore } from "../api/client";
import { API_BASE_URL } from "../config";
import { APP_PLATFORM, APP_VERSION, emitUpdateRequired } from "../updates/events";
import type { DriverLoad, Permission, ReportPoint } from "./model";

const TOKEN_KEY = "rio.driver-token";

export const driverTokens: TokenStore = {
  get: () => SecureStore.getItemAsync(TOKEN_KEY),
  set: (token) => SecureStore.setItemAsync(TOKEN_KEY, token),
  clear: () => SecureStore.deleteItemAsync(TOKEN_KEY)
};

const endedListeners = new Set<() => void>();
/** The server ended the driver's sign-in (signed out by the company, made inactive). */
export function onDriverSignedOut(listener: () => void): () => void {
  endedListeners.add(listener);
  return () => void endedListeners.delete(listener);
}

// Expo fetch reads multipart bytes from File. A plain URI descriptor fails
// during form encoding, before the server can receive a request.
function uploadFile(uri: string) {
  const file = new File(uri);
  if (!file.exists || !file.size) throw new Error("This file is no longer available. Choose it again.");
  return file;
}

export const driverApi = createApiClient({
  baseUrl: API_BASE_URL,
  tokens: driverTokens,
  onSignedOut: () => endedListeners.forEach((l) => l()),
  appInfo: { version: APP_VERSION, platform: APP_PLATFORM },
  onUpdateRequired: emitUpdateRequired
});

export interface DriverMe {
  driver: { id: string; name: string; phone: string | null; email?: string | null; licenseNumber?: string | null; licenseExpiresOn?: string | null; /** Set when the driver has a picture (servers since 3.1). */ photoVersion?: number | null };
  /** This company's link: pending until the driver accepts (older servers leave it out). */
  link?: "pending" | "active" | "declined" | "left" | "self";
  pendingRequests?: number;
  companiesSharing?: number;
  company: { id: string; name: string; phone: string | null };
  vehicle: {
    id: string;
    name: string;
    licensePlate: string | null;
    description?: string | null;
    type?: string;
    unitNumber?: string | null;
    plateRegion?: string | null;
    /** The company that assigned it (a driver can work for several). Newer servers only. */
    company?: { id: string; name: string };
  } | null;
  sharing: { always: true; note: string };
  locationRequest: { at: string; from: string | null } | null;
  /** Sign-in v2: can sign in with a password (older servers leave it out). */
  account?: { hasPassword: boolean; email: string | null };
}
export type DriverDocKind = "licence" | "medical" | "id" | "insurance" | "other";
export interface DriverDocument {
  id: string;
  kind: DriverDocKind | "contract";
  title: string;
  expiresOn: string | null;
  createdAt: string;
  /** I added it in the app (I can replace or remove it); else my company did (older servers leave it out). */
  addedByDriver?: boolean;
  /** On my own record, shared with every company I accepted (older servers leave it out). */
  shared?: boolean;
}
/** Sign-up v2: the account details sent with the one-time code. */
export type NewAccount = { email?: string | null; password?: string | null };
interface SessionReply {
  token: string;
  driver: { id: string; name: string; phone: string | null };
  company: { id: string; name: string };
}
export interface DriverRequest {
  id: string;
  company: { id: string; name: string; phone: string | null };
  askedAt: string;
}
export interface DriverCompany {
  id: string;
  company: { id: string; name: string; phone: string | null };
  link: "pending" | "active" | "declined" | "left";
  since: string;
  vehicle: { name: string; licensePlate: string | null } | null;
  current: boolean;
}
export interface LoadRequest {
  id: string;
  reference: string;
  from: { id: string; name: string; phone: string | null };
  intermediateStops?: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex?: number;
  pickup: { timeZone?: string; name: string | null; address: string; appointmentAt: string | null; fcfs?: boolean; windowEndAt?: string | null };
  delivery: { timeZone?: string; name: string | null; address: string; appointmentAt: string | null; fcfs?: boolean; windowEndAt?: string | null };
  notes: string | null;
  askedAt: string;
  pickupNumber?: string | null;
  deliveryNumber?: string | null;
  distance?: LoadDistance;
  units?: "imperial" | "metric";
}
export type LoadAnswer = "accept" | "decline" | "stop" | "resume";
export type StatsRange = "today" | "week" | "month";
export interface DriverStats {
  range: StatsRange;
  from: string;
  to: string;
  /** The company's units; "My reports" opens in these (older servers leave it out). */
  units?: "imperial" | "metric";
  totals: { distanceKm: number; drivingMin: number; idleMin: number; trips: number; maxSpeedKph: number | null; daysDriven: number };
  days: { day: string; distanceKm: number; drivingMin: number }[];
  byCompany: { company: { id: string; name: string }; distanceKm: number; drivingMin: number; trips: number }[];
  updatedAt: string | null;
}
/** The driver's own load miles (servers since 2026-12-17): map distance, loaded and empty, with the office's changes. */
export type MilesRange = "week" | "last_week" | "month" | "last_month";
export interface DriverMilesLeg {
  kind: "loaded" | "empty";
  reference: string;
  fromReference?: string;
  /** Where the trip starts and ends, "City, ST" (servers since 2026-12-18). */
  from?: string | null;
  to?: string | null;
  /** Empty drive: the full addresses (servers since 2026-12-19). */
  fromAddress?: string | null;
  toAddress?: string | null;
  /** Loaded trip: stops between pickup and delivery. */
  stops?: number;
  meters: number;
  /** The map distance (servers since the office-changes release; else equal to meters). */
  mapMeters?: number;
  estimated: boolean;
  at: string;
  removed?: boolean;
  locked?: boolean;
  /** The office changed or removed this trip, and why. */
  change?: { action: "set" | "remove"; reason: string; by: string; at: string } | null;
}
export interface DriverMilesReply {
  range: MilesRange;
  /** First and last day shown ("YYYY-MM-DD"); missing from older servers. */
  days?: [string, string];
  from: string;
  to: string;
  unitSystem: "imperial" | "metric";
  miles: { loadedM: number; emptyM: number; totalM: number; loads: number; emptyPct: number; estimated: boolean; legs: DriverMilesLeg[] };
  /** Rounded per trip, then added (what the driver adds up). */
  totals?: { loaded: number; empty: number; total: number; loads: number };
  /** The shown period is closed (paid). */
  closed?: { at: string; note: string | null } | null;
  changes?: number;
}
export type ProfilePatch = { name?: string; email?: string; licenseNumber?: string; licenseExpiresOn?: string };
export type InvitePeek = { state: "ok" | "used" | "expired" | "unknown"; driverName?: string; companyName?: string };

export const device = () => ({
  platform: Platform.OS === "ios" ? ("ios" as const) : ("android" as const),
  appVersion: String(Constants.expoConfig?.version ?? APP_VERSION),
  deviceModel: Device.modelName ?? undefined
});

async function keep<T extends SessionReply>(reply: T): Promise<T> {
  await driverTokens.set(reply.token);
  return reply;
}

/** Where the sign-in code went: a text (sms), the email the company has (email), or nowhere known (null). */
export type PhoneStart = { sentTo: string | null; channel?: "sms" | "email" | "test" | "firebase" | null; newDriver?: boolean; testCode?: string };

export const driver = {
  peekInvite: (t: string) => driverApi.send<InvitePeek>("driver-app/invite", { query: { t }, anonymous: true }).then((r) => r.data),
  redeemInvite: async (t: string) => keep((await driverApi.send<SessionReply>("driver-app/invite", { method: "POST", anonymous: true, body: { token: t, device: device() } })).data),
  startPhone: (phone: string, intent?: "signin" | "signup" | "reset") => driverApi.send<PhoneStart>("driver-app/phone/start", { method: "POST", anonymous: true, body: { phone, intent } }).then((r) => r.data),
  verifyPhone: async (phone: string, code: string, name?: string, account?: NewAccount) =>
    keep((await driverApi.send<SessionReply & { created?: boolean }>("driver-app/phone/verify", { method: "POST", anonymous: true, body: { phone, code, name: name || undefined, email: account?.email || undefined, password: account?.password || undefined, device: device() } })).data),
  /** Sign-in v2: mobile number or email + password, no text. */
  signInPassword: async (login: string, password: string) => keep((await driverApi.send<SessionReply>("driver-app/password/signin", { method: "POST", anonymous: true, body: { login, password, device: device() } })).data),
  /** A reset link by email, or { via: "code" }: sign in with a text code, then set a new password. */
  forgotPassword: (login: string) => driverApi.send<{ via: "email"; sentTo: string } | { via: "code"; phone: string | null }>("driver-app/password/forgot", { method: "POST", anonymous: true, body: { login } }).then((r) => r.data),
  setPassword: (password: string, email?: string | null) => driverApi.post<{ hasPassword: true; email: string | null }>("driver-app/password", { password, email: email || undefined }),
  me: () => driverApi.get<DriverMe>("driver-app/me"),
  loads: () => driverApi.get<{ loads: DriverLoad[] }>("driver-app/loads").then((r) => r.loads),
  /** Every delivered load, newest first, a page at a time (servers since 2026-12-20; older ones send the last 7 days once). */
  doneLoads: (limit: number, offset: number) =>
    driverApi.get<{ loads: DriverLoad[]; more?: boolean }>(`driver-app/loads?done=1&limit=${limit}&offset=${offset}`).then((r) => ({ loads: r.loads.filter((l) => l.status === "delivered"), more: r.more === true })),
  report: (body: { points: ReportPoint[]; battery?: { pct: number; charging?: boolean }; permission?: Permission; locationEnabled?: boolean }) =>
    driverApi.post<{ stored: number }>("driver-app/report", { ...body, appVersion: device().appVersion, platform: device().platform }),
  requests: () => driverApi.get<{ requests: DriverRequest[]; companies: DriverCompany[]; loads?: LoadRequest[] }>("driver-app/requests"),
  /** Finish a delivery (D6B): the load ends, the company gets the POD and who signed for it. */
  deliver: (id: string, receivedBy: string | null) => driverApi.post<{ loads: DriverLoad[]; requests: LoadRequest[] }>(`driver-app/loads/${id}`, { action: "delivered", receivedBy }),
  /** The driver sets the load's status by hand (servers since 2026-12-16): heading to pickup, at pickup, in transit, at delivery. */
  setStage: (id: string, stage: import("@rio-gps/core/loads").LoadManualStage) => driverApi.post<{ loads: DriverLoad[]; requests: LoadRequest[] }>(`driver-app/loads/${id}`, { action: "stage", stage }),
  answerLoad: (id: string, action: LoadAnswer) => driverApi.post<{ loads: DriverLoad[]; requests: LoadRequest[] }>(`driver-app/loads/${id}`, { action }),
  respond: (id: string, accept: boolean) => driverApi.post<{ requests: DriverRequest[]; companies: DriverCompany[] }>(`driver-app/requests/${id}`, { accept }),
  leave: (id: string) => driverApi.post<{ signedOut: boolean; movedTo: { id: string; name: string } | null }>(`driver-app/companies/${id}/leave`),
  updateProfile: (patch: ProfilePatch) => driverApi.send<DriverMe>("driver-app/me", { method: "PATCH", body: patch }).then((r) => r.data),
  stats: (range: StatsRange) => driverApi.get<DriverStats>("driver-app/stats", { range }),
  /** Loaded and empty load miles (older servers answer 404: the card stays hidden). */
  /** A period button, or exact days (the ‹ › arrows). */
  miles: (range: MilesRange, days?: [string, string]) => driverApi.get<DriverMilesReply>("driver-app/miles", days ? { range, from: days[0], to: days[1] } : { range }),
  receiptUrl: async (loadId: string, docId: string) => {
    const path = `driver-app/loads/${encodeURIComponent(loadId)}/paperwork/receipts/${encodeURIComponent(docId)}`;
    const { ticket } = await driverApi.post<{ ticket: string }>(path);
    return `${API_BASE_URL}/api/v1/${path}?ticket=${encodeURIComponent(ticket)}`;
  },
  paperwork: (loadId: string) => driverApi.get<LoadPaperwork>(`driver-app/loads/${loadId}/paperwork`),
  /** The driver's own picture (N9): their companies see it next to their name. */
  setPhoto: (file: { uri: string; name: string }) => {
    const form = new FormData();
    form.append("file", uploadFile(file.uri), file.name);
    return driverApi.upload<DriverMe>("driver-app/me/photo", form);
  },
  removePhoto: () => driverApi.delete<DriverMe>("driver-app/me/photo"),
  /** A 90-second ticket to open one sent document in the in-app browser. */
  paperworkTicket: (loadId: string, docId: string) => driverApi.post<{ ticket: string }>(`driver-app/loads/${loadId}/paperwork/${docId}`, {}).then((r) => r.ticket),
  /** Take back a document you sent (before delivery). */
  removePaperwork: (loadId: string, docId: string) => driverApi.delete<{ ok: true }>(`driver-app/loads/${loadId}/paperwork/${docId}`),
  uploadPaperwork: (loadId: string, f: PaperworkUpload) => {
    const form = new FormData();
    form.append("itemKey", f.itemKey);
    form.append("method", f.method);
    if (f.lat != null && f.lon != null) {
      form.append("lat", String(f.lat));
      form.append("lon", String(f.lon));
    }
    form.append("capturedAt", f.capturedAt);
    form.append("file", uploadFile(f.uri));
    return driverApi.upload<LoadPaperwork>(`driver-app/loads/${loadId}/paperwork`, form);
  },
  /** My documents (licence, medical card…): mine, shared with every company I accepted, and my companies' ones. */
  documents: () => driverApi.get<{ documents: DriverDocument[] }>("driver-app/documents").then((r) => r.documents),
  addDocument: (d: { kind: DriverDocKind; expiresOn: string | null; uri: string; name: string; type: string }) => {
    const form = new FormData();
    form.append("kind", d.kind);
    if (d.expiresOn) form.append("expiresOn", d.expiresOn);
    form.append("file", uploadFile(d.uri));
    return driverApi.upload<{ document: DriverDocument }>("driver-app/documents", form).then((r) => r.document);
  },
  /** Replace a document I added: a new scan or file (optional) and its details. */
  replaceDocument: (id: string, d: { kind: DriverDocKind; expiresOn: string | null; uri?: string | null }) => {
    const form = new FormData();
    form.append("kind", d.kind);
    form.append("expiresOn", d.expiresOn ?? "");
    if (d.uri) form.append("file", uploadFile(d.uri));
    return driverApi.send<{ document: DriverDocument }>(`driver-app/documents/${id}`, { method: "PATCH", form }).then((r) => r.data.document);
  },
  removeDocument: (id: string) => driverApi.delete<{ ok: true }>(`driver-app/documents/${id}`),
  /** Deletes the driver account; every company stops seeing this phone. Then sign out locally. */
  deleteAccount: () => driverApi.post<{ deleted: true; companiesLeft: number }>("driver-app/account/delete", { confirm: "DELETE" }),
  setPushToken: (token: string | null) => driverApi.send<void>("driver-app/push", { method: "PUT", body: { token } }),
  /** Always ends the sign-in on this phone, even without signal. */
  async signOut() {
    try {
      await driverApi.post("driver-app/signout");
    } catch {
      // the token is removed below either way
    } finally {
      await driverTokens.clear();
    }
  }
};

/** Load paperwork for the driver (D-paperwork): what to send, what's in, what's missing. */
export interface PaperworkLine {
  key: string;
  stop: "pickup" | "delivery" | "fuel";
  label: string;
  kind: "doc" | "photo";
  mode: "optional" | "required";
  due: boolean;
  missing: boolean;
  count: number;
  last: string | null;
  /** What drivers sent for this item (servers since 3.1): to open, and to take back your own before delivery. */
  files?: { id: string; at: string; contentType: string; mine: boolean }[];
}
export interface LoadPaperwork {
  fuel?: { count: number; last: string | null; receipts?: { id: string; at: string; contentType: string }[] };
  items: PaperworkLine[];
  missing: number;
}
export interface PaperworkUpload {
  itemKey: string;
  method: "scan" | "camera" | "upload";
  uri: string;
  name: string;
  type: string;
  lat: number | null;
  lon: number | null;
  capturedAt: string;
}
