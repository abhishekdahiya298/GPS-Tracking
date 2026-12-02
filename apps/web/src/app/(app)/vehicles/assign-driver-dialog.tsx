"use client";
import { Car, Check, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { DriverRow } from "@/lib/drivers";
import { DriverAvatar } from "../drivers/drivers-view";

/**
 * A50 §3: "+ Assign driver" on a vehicle with nobody on it. Your active drivers, free ones first;
 * picking one who drives another vehicle moves them here (the list says so).
 */
export function AssignDriverDialog({ vehicle, onClose, onDone }: { vehicle: { id: string; name: string }; onClose: () => void; onDone: () => void }) {
  const [drivers, setDrivers] = useState<DriverRow[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    api<{ items: DriverRow[] }>("/api/drivers?state=active&pageSize=100&sort=name")
      .then((r) => setDrivers(r.items))
      .catch((err) => {
        toast.error(errorMessage(err));
        setDrivers([]);
      });
  }, []);
  const s = q.trim().toLowerCase();
  const list = (drivers ?? []).filter((d) => !s || d.name.toLowerCase().includes(s) || (d.phone ?? "").includes(s)).sort((a, b) => Number(Boolean(a.vehicle)) - Number(Boolean(b.vehicle)));

  async function pick(d: DriverRow) {
    setBusy(d.id);
    try {
      await api(`/api/drivers/${d.id}`, { method: "PATCH", json: { vehicleId: vehicle.id } });
      toast.success(`${d.name} now drives ${vehicle.name}`);
      onDone();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent title={`Assign a driver to ${vehicle.name}`} description="Their trips and loads on this vehicle are recorded under their name." className="max-w-md">
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search drivers" aria-label="Search drivers" className="pl-9" />
        </div>
        {drivers === null ? (
          <p className="m-0 py-6 text-center text-sm text-muted-foreground">Loading drivers…</p>
        ) : list.length === 0 ? (
          <p className="m-0 py-6 text-center text-sm text-muted-foreground">{drivers.length ? "No driver matches." : "No active drivers yet. Add one on Drivers & loads."}</p>
        ) : (
          <ul className="m-0 grid max-h-[340px] list-none gap-0.5 overflow-y-auto p-0">
            {list.map((d) => (
              <li key={d.id}>
                <button type="button" disabled={Boolean(busy)} onClick={() => pick(d)} className={cn("flex w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-2 py-2 text-left hover:bg-primary-soft disabled:cursor-wait", busy === d.id && "bg-primary-soft")}>
                  <DriverAvatar name={d.name} className="size-8 text-xs" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-semibold">{d.name}</span>
                    <span className={cn("flex items-center gap-1 truncate text-xs", d.vehicle ? "text-warning" : "text-success")}>
                      {d.vehicle ? (
                        <>
                          <Car className="size-3 shrink-0" aria-hidden="true" /> Drives {d.vehicle.name} now · moves here
                        </>
                      ) : (
                        <>
                          <Check className="size-3 shrink-0" aria-hidden="true" /> Free
                        </>
                      )}
                    </span>
                  </span>
                  <span className="text-xs font-semibold text-primary">{busy === d.id ? "Saving…" : "Assign"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="-mx-5 -mb-4 mt-3 flex justify-end border-t border-border px-5 py-3">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={Boolean(busy)}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
