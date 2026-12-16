/**
 * Company documents in the owner app: driver, vehicle and load files (website /api/drivers/:id/documents,
 * /api/vehicles/:id/documents, /api/loads/:id/documents), read with the signed-in token.
 */
import { File } from "expo-file-system";
import * as WebBrowser from "expo-web-browser";
import { api, ApiError, buildUrl } from "../api";
import { API_BASE_URL } from "../config";

export interface VehicleDocument {
  id: string;
  category: string;
  title: string;
  contentType: string;
  expiresOn: string | null;
  /** Servers before Dec 2026 leave it out. */
  createdAt?: string | null;
}

export const docsApi = {
  vehicle: (vehicleId: string) => api.get<{ documents: VehicleDocument[] }>(`vehicles/${vehicleId}/documents`).then((r) => r.documents),
  /** Adds a company document (registration, insurance, permit) with its file; for team members who can edit vehicles. */
  addVehicle: (vehicleId: string, fields: Record<string, string>, file: { uri: string; name: string }) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const f = new File(file.uri);
    if (!f.exists || !f.size) throw new Error("This file is no longer available. Choose it again.");
    form.append("file", f, file.name);
    return api.upload<{ documents: VehicleDocument[] }>(`vehicles/${encodeURIComponent(vehicleId)}/documents`, form).then((r) => r.documents);
  }
};

export type DocumentOwner = "drivers" | "vehicles" | "loads";

/**
 * Opens one file in the in-app browser. That browser can't send the sign-in header, so the app first
 * asks the file's route for a 90-second ticket (same permission as reading it) and opens the URL with it.
 */
export async function openDocument(owner: DocumentOwner, ownerId: string, docId: string): Promise<void> {
  const path = `${owner}/${encodeURIComponent(ownerId)}/documents/${encodeURIComponent(docId)}`;
  let ticket: string;
  try {
    ({ ticket } = await api.post<{ ticket: string }>(path, {}));
  } catch (e) {
    if (e instanceof ApiError && e.status === 405) throw new Error("Open this file on the website for now.");
    throw e;
  }
  await WebBrowser.openBrowserAsync(buildUrl(API_BASE_URL, path, { query: { ticket } }));
}
