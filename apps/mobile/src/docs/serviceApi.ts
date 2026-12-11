/**
 * Service and repair records for a vehicle, for the owner app (signed-in team member) and the
 * driver app (the driver's own sign-in; only the truck they drive). Same shapes, different doors.
 */
import { File } from "expo-file-system";
import * as WebBrowser from "expo-web-browser";
import { api, buildUrl } from "../api";
import { API_BASE_URL } from "../config";
import { driverApi } from "../driver/api";
import type { ServiceList } from "./serviceModel";

export type ServiceSide = "owner" | "driver";
const client = (side: ServiceSide) => (side === "driver" ? driverApi : api);
const base = (side: ServiceSide, vehicleId: string) => `${side === "driver" ? "driver-app/" : ""}vehicles/${encodeURIComponent(vehicleId)}/service-records`;

export const serviceApi = {
  list: (side: ServiceSide, vehicleId: string) => client(side).get<ServiceList>(base(side, vehicleId)),
  add: (side: ServiceSide, vehicleId: string, fields: Record<string, string>, file: { uri: string; name: string } | null) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    if (file) {
      const f = new File(file.uri);
      if (!f.exists || !f.size) throw new Error("This file is no longer available. Choose it again.");
      form.append("file", f, file.name);
    }
    return client(side).upload<ServiceList>(base(side, vehicleId), form);
  },
  remove: (side: ServiceSide, vehicleId: string, recordId: string) => client(side).send<unknown>(`${base(side, vehicleId)}/${encodeURIComponent(recordId)}`, { method: "DELETE" }).then((r) => r.data),
  /** Opens the invoice or receipt in the in-app browser with a 90-second ticket (no sign-in header there). */
  async open(side: ServiceSide, vehicleId: string, recordId: string): Promise<void> {
    const path = `${base(side, vehicleId)}/${encodeURIComponent(recordId)}`;
    const { ticket } = await client(side).post<{ ticket: string }>(path, {});
    await WebBrowser.openBrowserAsync(buildUrl(API_BASE_URL, path, { query: { ticket } }));
  }
};
