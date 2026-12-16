/**
 * What the driver tabs show: the driver's loads, whether the phone is sharing, and when it last
 * sent. Refreshed when the app comes to the front and every minute while it's open.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Linking, Platform } from "react-native";
import type { LoadManualStage } from "@rio-gps/core/loads";
import { driver, type DriverCompany, type DriverRequest, type LoadAnswer, type LoadRequest } from "./api";
import { useDriverSession } from "./DriverSession";
import { trackingPace, type DriverLoad, type Permission } from "./model";
import { openNavigation } from "@/nav/navChoice";
import { phonePermission, sendReport, setTrackingPace, startTracking } from "./tracking";

interface DriverData {
  loads: DriverLoad[] | null;
  loadsError: boolean;
  permission: Permission;
  locationEnabled: boolean;
  lastSentAt: string | null;
  /** Companies asking to add the driver (Accept / Decline on Today). */
  requests: DriverRequest[];
  /** Companies the driver works for. */
  companies: DriverCompany[];
  respond(id: string, accept: boolean): Promise<void>;
  /** Loads sent to the driver's number by other companies, waiting for Accept / Decline. */
  loadRequests: LoadRequest[];
  answerLoad(id: string, action: LoadAnswer): Promise<void>;
  /** Finish a delivery (D6B). */
  deliver(id: string, receivedBy: string | null): Promise<void>;
  /** Change status: the driver says where the load really is. */
  setStage(id: string, stage: LoadManualStage): Promise<void>;
  refresh(): Promise<void>;
  /** Opens the phone's settings for this app, to turn location on or to Always. */
  openLocationSettings(): void;
}

const Ctx = createContext<DriverData | null>(null);

export function DriverDataProvider({ children }: { children: ReactNode }) {
  const session = useDriverSession();
  const [loads, setLoads] = useState<DriverLoad[] | null>(null);
  const [loadsError, setLoadsError] = useState(false);
  const [perm, setPerm] = useState<{ permission: Permission; locationEnabled: boolean }>({ permission: "always", locationEnabled: true });
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [links, setLinks] = useState<{ requests: DriverRequest[]; companies: DriverCompany[] }>({ requests: [], companies: [] });
  const [loadRequests, setLoadRequests] = useState<LoadRequest[]>([]);
  const company = session.state.status === "signedIn" ? session.state.me.company.name : "";

  const refresh = useCallback(async () => {
    const p = await phonePermission();
    setPerm(p);
    if (p.permission !== "off" && company) void startTracking(company);
    if (await sendReport()) setLastSentAt(new Date().toISOString());
    try {
      const mine = await driver.loads();
      setLoads(mine);
      setLoadsError(false);
      // Every minute on a load; every 5 minutes between loads, to save the battery.
      if (p.permission !== "off" && company) void setTrackingPace(company, trackingPace(mine));
    } catch {
      setLoadsError(true);
    }
    // Older servers don't have requests yet: keep the screen as it was.
    driver
      .requests()
      .then((r) => {
        setLinks({ requests: r.requests, companies: r.companies });
        setLoadRequests(r.loads ?? []);
      })
      .catch(() => undefined);
    void session.refresh();
  }, [company]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 60_000);
    const sub = AppState.addEventListener("change", (s) => s === "active" && void refresh());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [refresh]);

  const value = useMemo<DriverData>(
    () => ({
      loads,
      loadsError,
      permission: perm.permission,
      locationEnabled: perm.locationEnabled,
      lastSentAt,
      requests: links.requests,
      companies: links.companies,
      respond: async (id, accept) => {
        setLinks(await driver.respond(id, accept));
        void refresh();
      },
      loadRequests,
      answerLoad: async (id, action) => {
        const r = await driver.answerLoad(id, action);
        setLoads(r.loads);
        setLoadRequests(r.requests);
        // Accepting starts sharing for that load at once.
        if (action === "accept" || action === "resume") void sendReport();
      },
      deliver: async (id, receivedBy) => {
        const r = await driver.deliver(id, receivedBy);
        setLoads(r.loads);
        setLoadRequests(r.requests);
      },
      setStage: async (id, stage) => {
        const r = await driver.setStage(id, stage);
        setLoads(r.loads);
        setLoadRequests(r.requests);
      },
      refresh,
      openLocationSettings: () => {
        if (Platform.OS === "android" && !perm.locationEnabled) void Linking.sendIntent("android.settings.LOCATION_SOURCE_SETTINGS").catch(() => Linking.openSettings());
        else void Linking.openSettings();
      }
    }),
    [loads, loadsError, perm, lastSentAt, links, loadRequests, refresh]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDriverData(): DriverData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDriverData must be used inside DriverDataProvider");
  return v;
}

/** Opens turn-by-turn directions to a stop in the app the driver chose (Me → Navigate with). */
export function navigateTo(lat: number, lon: number, label: string) {
  void openNavigation(lat, lon, label);
}
