"use client";
import { placeTitle } from "@/lib/load-places-model";
import { ink } from "@/lib/ink";
import { LOAD_RADIUS_DEFAULT_M } from "@rio-gps/core/loads";
import { History, MapPin, MapPinned, Pencil, Plus, Search, Trash2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/app/page-header";
import { RowActions } from "@/components/app/list-kit";
import { PlaceField, type Place } from "@/components/app/place-field";
import { StopPinMap } from "@/components/app/stop-pin-map";
import { useUnits } from "@/components/app/units-context";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { PlaceRow } from "@/lib/load-places";

const SOURCE: Record<string, { label: string; icon: typeof MapPin; color: string; text: string }> = {
  manual: { label: "Pinned by you", icon: MapPinned, color: "#1d4ed8", text: "Stays exactly where you put it." },
  visit: { label: "Where trucks stop", icon: Truck, color: "#136c35", text: "Moved to where your trucks actually stopped." },
  load: { label: "From a load", icon: History, color: "#475569", text: "As typed on a load. Moves to where trucks stop after the first visit." }
};

type Draft = { id: string | null; name: string; address: string; latitude: number | null; longitude: number | null; radiusM: number; notes: string };
const empty = (): Draft => ({ id: null, name: "", address: "", latitude: null, longitude: null, radiusM: LOAD_RADIUS_DEFAULT_M, notes: "" });

/** Settings → Places: the company's address book for load stops (shippers, receivers, yards). */
export function PlacesView({ places, canWrite }: { places: PlaceRow[]; canWrite: boolean }) {
  const router = useRouter();
  const u = useUnits();
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<PlaceRow | null>(null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? places.filter((p) => `${p.name ?? ""} ${p.address}`.toLowerCase().includes(s)) : places;
  }, [places, q]);

  const fmtRadius = (m: number) => (u.system === "imperial" ? (m < 1609 ? `${Math.round((m * 3.28084) / 50) * 50} ft` : `${(m / 1609.344).toFixed(1)} mi`) : m < 1000 ? `${m} m` : `${m / 1000} km`);

  async function save() {
    if (!draft || draft.latitude === null || draft.longitude === null) return;
    setBusy(true);
    try {
      const body = { name: draft.name.trim() || null, address: draft.address, latitude: draft.latitude, longitude: draft.longitude, radiusM: draft.radiusM, notes: draft.notes.trim() || null };
      if (draft.id) await api(`/api/places/${draft.id}`, { method: "PATCH", json: body });
      else await api("/api/places", { method: "POST", json: body });
      toast.success(draft.id ? "Place saved." : "Place added.");
      setDraft(null);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(p: PlaceRow) {
    setBusy(true);
    try {
      await api(`/api/places/${p.id}`, { method: "DELETE" });
      toast.success("Place deleted.");
      setRemoving(null);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const picked: Place | null = draft && draft.latitude !== null && draft.longitude !== null ? { name: draft.name, address: draft.address, latitude: draft.latitude, longitude: draft.longitude } : null;

  return (
    <>
      <PageHeader
        title="Places"
        description="Your shippers, receivers and yards. They come first when you type a pickup or delivery, so you pick them in one click."
        actions={
          canWrite ? (
            <Button onClick={() => setDraft(empty())}>
              <Plus className="size-4" aria-hidden="true" /> Add place
            </Button>
          ) : undefined
        }
      />
      <div className="mb-4">
        <Alert tone="info" title="Places learn where your trucks stop">
          Every stop on a load is saved here. After a truck visits, the pin moves to where it actually stopped (the dock, not the street address), so arrival alerts get more accurate. A pin you set yourself never moves.
        </Alert>
      </div>
      <Card>
        <div className="flex items-center gap-2 border-b border-border p-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or address" className="pl-9" aria-label="Search places" />
          </div>
          <span className="ml-auto text-sm text-muted-foreground">
            {shown.length} of {places.length}
          </span>
        </div>
        {shown.length === 0 ? (
          <p className="m-0 p-6 text-center text-sm text-muted-foreground">{places.length ? "No place matches." : "No places yet. They appear here as you create loads, or add one now."}</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {shown.map((p) => {
              const src = SOURCE[p.source ?? "load"] ?? SOURCE.load!;
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg" style={{ color: ink(src.color), background: `color-mix(in srgb, ${src.color} 10%, transparent)` }} title={src.text}>
                    <src.icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate font-semibold">{placeTitle(p)}</p>
                    <p className="m-0 truncate text-sm text-muted-foreground">{p.address}</p>
                  </div>
                  <div className="hidden w-48 shrink-0 text-sm text-muted-foreground md:block">
                    <span className="font-semibold" style={{ color: ink(src.color) }}>
                      {src.label}
                    </span>
                    <br />
                    {p.visits ? `${p.visits} visit${p.visits === 1 ? "" : "s"}` : "No visits yet"} · {fmtRadius(p.radiusM)}
                  </div>
                  {canWrite && (
                    <RowActions
                      actions={[
                        { label: "Edit place", icon: Pencil, onClick: () => setDraft({ id: p.id, name: p.name ?? "", address: p.address, latitude: p.latitude, longitude: p.longitude, radiusM: p.radiusM, notes: p.notes ?? "" }) },
                        { label: "Delete place", icon: Trash2, tone: "danger", onClick: () => setRemoving(p) }
                      ]}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog open={draft !== null} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-w-[960px]" title={draft?.id ? "Edit place" : "Add place"} description="Search the address, then drag the pin to the gate or dock. Arrivals count inside the circle.">
          {draft && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="grid content-start gap-3">
                <PlaceField
                  id="place-search"
                  label="Address"
                  value={picked}
                  onChange={(pl) => setDraft((d) => (d ? (pl ? { ...d, address: pl.address, latitude: pl.latitude, longitude: pl.longitude, name: d.name || pl.name } : { ...d, latitude: null, longitude: null }) : d))}
                />
                <Field id="place-name" label="Name" description="What dispatchers call it, e.g. “Costco DC 1234, dock 4”.">
                  <Input id="place-name" value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </Field>
                <Field id="place-radius" label={`Arrival circle: ${fmtRadius(draft.radiusM)}`}>
                  <input id="place-radius" type="range" min={100} max={2000} step={50} value={draft.radiusM} onChange={(e) => setDraft({ ...draft, radiusM: Number(e.target.value) })} className="w-full accent-primary" />
                </Field>
                <Field id="place-notes" label="Notes for drivers (optional)">
                  <Textarea id="place-notes" rows={2} maxLength={500} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} placeholder="Gate code, hours, check-in window…" />
                </Field>
              </div>
              <StopPinMap className="h-72 md:h-full md:min-h-72" color="#1d4ed8" stop={{ latitude: draft.latitude, longitude: draft.longitude, radiusM: draft.radiusM, address: draft.address }} onMove={(lat, lon) => setDraft((d) => (d ? { ...d, latitude: lat, longitude: lon, address: d.address || `${lat.toFixed(5)}, ${lon.toFixed(5)}` } : d))} />
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={save} disabled={busy || !draft || draft.latitude === null || draft.address.trim().length < 3}>
              {busy ? "Saving…" : "Save place"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent size="sm" title="Delete this place?" description={removing ? `${removing.name ?? removing.address} stops being suggested. Loads that used it keep their stops.` : undefined}>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRemoving(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => removing && remove(removing)} disabled={busy}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
