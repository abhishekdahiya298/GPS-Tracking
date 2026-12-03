"use client";
import { formatHeight, formatWeight, HAZMAT_LABEL, type TruckProfile } from "@rio-gps/core/truck";
import { AlertTriangle, RefreshCw, Truck } from "lucide-react";
import { useEffect, useState } from "react";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";
import { fmtDistanceM } from "@/lib/load-meta";
import type { LoadTruckRouteDto } from "@/lib/truck-routes";

const FROM: Record<LoadTruckRouteDto["profileFrom"], string> = { vehicle: "this vehicle", company: "your company's default truck", standard: "a standard 53 ft rig" };

function hours(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

export function profileLine(p: TruckProfile, system: "imperial" | "metric") {
  return [formatHeight(p.heightCm, system), formatWeight(p.grossWeightKg, system), `${p.axleCount} axles`, p.hazmat.length ? p.hazmat.map((h) => HAZMAT_LABEL[h]).join(", ") : null].filter(Boolean).join(" · ");
}

/**
 * Load → Overview: the truck-safe route pickup → delivery (HERE), drawn on the load map in amber.
 * It avoids low bridges, weight limits, truck bans and roads closed to the load's hazardous goods.
 */
export function TruckRoutePanel({ loadId, canWrite, ended, onRoute }: { loadId: string; canWrite: boolean; ended: boolean; onRoute: (line: [number, number][] | null) => void }) {
  const u = useUnits();
  const [route, setRoute] = useState<LoadTruckRouteDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<{ route: LoadTruckRouteDto | null }>(`/api/loads/${loadId}/truck-route`)
      .then((r) => {
        if (!live) return;
        setRoute(r.route);
        onRoute(r.route?.line ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per load
  }, [loadId]);

  async function plan(fresh: boolean) {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ route: LoadTruckRouteDto }>(`/api/loads/${loadId}/truck-route`, { method: "POST", json: { fresh } });
      setRoute(r.route);
      onRoute(r.route.line);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2 rounded-xl border border-border p-2.5">
      <div className="flex items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#b45309]/10 text-[#b45309]" aria-hidden="true">
          <Truck className="size-4" />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <b className="block text-[13px]">Truck route</b>
          <span className="block truncate text-[12px] text-muted-foreground">{route ? `${fmtDistanceM(route.distanceM, u.system === "imperial")} · about ${hours(route.durationS)}` : "Avoids low bridges, weight limits and truck bans"}</span>
        </div>
        {canWrite && !ended && (
          <Button size="sm" variant={route ? "ghost" : "secondary"} onClick={() => void plan(Boolean(route))} loading={busy} aria-label={route ? "Plan the truck route again" : undefined} title={route ? "Plan again (after changing the truck or stops)" : undefined}>
            {route ? <RefreshCw className="size-4" aria-hidden="true" /> : "Plan route"}
          </Button>
        )}
      </div>
      {route && (
        <p className="m-0 text-[12px] text-muted-foreground">
          For {FROM[route.profileFrom]}: {profileLine(route.profile, u.system)}
        </p>
      )}
      {route?.warnings.map((w) => (
        <p key={w} role="status" className="m-0 flex items-start gap-2 rounded-lg bg-warning-soft px-2.5 py-1.5 text-[12.5px] leading-snug text-warning">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {w}
        </p>
      ))}
      {err && (
        <p role="alert" className="m-0 text-[12.5px] text-danger">
          {err}
        </p>
      )}
    </div>
  );
}
