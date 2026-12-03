"use client";
import { DEFAULT_TRUCK, formatHeight, formatWeight, HAZMAT, HAZMAT_LABEL, TRUCK_LIMITS, type Hazmat, type TruckProfile } from "@rio-gps/core/truck";
import { Ruler } from "lucide-react";
import { useEffect, useState } from "react";
import { useUnits } from "@/components/app/units-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";

type Units = "imperial" | "metric";
// Form fields in the company's units: feet + inches or metres; pounds or kilograms.
type Form = { heightA: string; heightB: string; widthA: string; widthB: string; length: string; weight: string; axles: string; trailers: string; hazmat: Hazmat[] };

const toForm = (p: TruckProfile, units: Units): Form => {
  const ftIn = (cm: number) => {
    const i = Math.round(cm / 2.54);
    return [String(Math.floor(i / 12)), String(i % 12)];
  };
  const [hA, hB] = units === "imperial" ? ftIn(p.heightCm) : [(p.heightCm / 100).toFixed(2), ""];
  const [wA, wB] = units === "imperial" ? ftIn(p.widthCm) : [(p.widthCm / 100).toFixed(2), ""];
  return {
    heightA: hA!,
    heightB: hB!,
    widthA: wA!,
    widthB: wB!,
    length: units === "imperial" ? String(Math.round(p.lengthCm / 30.48)) : (p.lengthCm / 100).toFixed(1),
    weight: units === "imperial" ? String(Math.round(p.grossWeightKg * 2.20462)) : String(p.grossWeightKg),
    axles: String(p.axleCount),
    trailers: String(p.trailerCount),
    hazmat: p.hazmat
  };
};

const fromForm = (f: Form, units: Units): TruckProfile => {
  const cm = (a: string, b: string) => (units === "imperial" ? (Number(a) * 12 + Number(b || 0)) * 2.54 : Number(a) * 100);
  return {
    heightCm: Math.round(cm(f.heightA, f.heightB)),
    widthCm: Math.round(cm(f.widthA, f.widthB)),
    lengthCm: Math.round(units === "imperial" ? Number(f.length) * 30.48 : Number(f.length) * 100),
    grossWeightKg: Math.round(units === "imperial" ? Number(f.weight) / 2.20462 : Number(f.weight)),
    axleCount: Math.round(Number(f.axles)),
    trailerCount: Math.round(Number(f.trailers)),
    hazmat: f.hazmat
  };
};

const inRange = (p: TruckProfile) => (Object.keys(TRUCK_LIMITS) as (keyof typeof TRUCK_LIMITS)[]).every((k) => Number.isFinite(p[k]) && p[k] >= TRUCK_LIMITS[k][0] && p[k] <= TRUCK_LIMITS[k][1]);

/** Vehicle page: size, weight and hazardous goods used for truck-safe routes. */
export function TruckProfilePanel({ vehicleId, canEdit }: { vehicleId: string; canEdit: boolean }) {
  const u = useUnits();
  const units: Units = u.system === "metric" ? "metric" : "imperial";
  const [data, setData] = useState<{ profile: TruckProfile; custom: boolean } | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ profile: TruckProfile; custom: boolean }>(`/api/vehicles/${vehicleId}/truck-profile`)
      .then(setData)
      .catch(() => setData({ profile: DEFAULT_TRUCK, custom: false }));
  }, [vehicleId]);

  const draft = form ? fromForm(form, units) : null;
  const ok = draft ? inRange(draft) : false;

  async function save(reset = false) {
    setBusy(true);
    try {
      if (reset) {
        await api(`/api/vehicles/${vehicleId}/truck-profile`, { method: "DELETE" });
        setData({ profile: DEFAULT_TRUCK, custom: false });
      } else if (draft) setData(await api<{ profile: TruckProfile; custom: boolean }>(`/api/vehicles/${vehicleId}/truck-profile`, { method: "PUT", json: draft }));
      toast.success("Truck size saved. New truck routes use it.");
      setForm(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const p = data?.profile ?? DEFAULT_TRUCK;
  const facts: [string, string][] = [
    ["Height", formatHeight(p.heightCm, units)],
    ["Weight", formatWeight(p.grossWeightKg, units)],
    ["Length", units === "imperial" ? `${Math.round(p.lengthCm / 30.48)} ft` : `${(p.lengthCm / 100).toFixed(1)} m`],
    ["Axles", String(p.axleCount)]
  ];

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-background shadow-card">
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-2.5">
        <span className="grid size-7 place-items-center rounded-lg text-white" style={{ background: "linear-gradient(150deg, color-mix(in srgb, #b45309 80%, #fff), #b45309)" }}>
          <Ruler className="size-4" aria-hidden="true" />
        </span>
        <h2 className="m-0 flex-1 text-sm font-bold text-foreground">Truck size for routes</h2>
        {canEdit && data && (
          <button type="button" onClick={() => setForm(toForm(p, units))} className="cursor-pointer border-0 bg-transparent text-xs font-semibold text-primary hover:underline">
            Edit
          </button>
        )}
      </div>
      <div className="grid gap-2 p-3">
        <dl className="m-0 grid grid-cols-4 gap-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="rounded-lg bg-muted/60 px-2 py-1.5">
              <dd className="m-0 truncate text-[13px] font-semibold tabular-nums">{v}</dd>
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
            </div>
          ))}
        </dl>
        <p className="m-0 text-[12px] text-muted-foreground">
          {data?.custom ? "Set for this vehicle." : "A standard 53 ft rig (not set for this vehicle)."} {p.hazmat.length ? `Hazardous goods: ${p.hazmat.map((h) => HAZMAT_LABEL[h]).join(", ")}.` : "No hazardous goods."}
        </p>
      </div>

      <Dialog open={form !== null} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-[640px]" title="Truck size for routes" description="Truck routes avoid bridges, tunnels and roads this truck can't use. Enter the size with the trailer and the heaviest usual load.">
          {form && (
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Field id="t-height" label={units === "imperial" ? "Height (ft, in)" : "Height (m)"}>
                  <div className="flex gap-2">
                    <Input id="t-height" inputMode="decimal" value={form.heightA} onChange={(e) => setForm({ ...form, heightA: e.target.value })} />
                    {units === "imperial" && <Input aria-label="Height inches" inputMode="numeric" value={form.heightB} onChange={(e) => setForm({ ...form, heightB: e.target.value })} />}
                  </div>
                </Field>
                <Field id="t-width" label={units === "imperial" ? "Width (ft, in)" : "Width (m)"}>
                  <div className="flex gap-2">
                    <Input id="t-width" inputMode="decimal" value={form.widthA} onChange={(e) => setForm({ ...form, widthA: e.target.value })} />
                    {units === "imperial" && <Input aria-label="Width inches" inputMode="numeric" value={form.widthB} onChange={(e) => setForm({ ...form, widthB: e.target.value })} />}
                  </div>
                </Field>
                <Field id="t-length" label={units === "imperial" ? "Length with trailer (ft)" : "Length with trailer (m)"}>
                  <Input id="t-length" inputMode="decimal" value={form.length} onChange={(e) => setForm({ ...form, length: e.target.value })} />
                </Field>
                <Field id="t-weight" label={units === "imperial" ? "Gross weight (lb)" : "Gross weight (kg)"}>
                  <Input id="t-weight" inputMode="numeric" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
                </Field>
                <Field id="t-axles" label="Axles (truck + trailers)">
                  <Input id="t-axles" inputMode="numeric" value={form.axles} onChange={(e) => setForm({ ...form, axles: e.target.value })} />
                </Field>
                <Field id="t-trailers" label="Trailers">
                  <Input id="t-trailers" inputMode="numeric" value={form.trailers} onChange={(e) => setForm({ ...form, trailers: e.target.value })} />
                </Field>
              </div>
              <fieldset className="m-0 grid gap-1.5 border-0 p-0">
                <legend className="mb-1 text-sm font-semibold">Hazardous goods it usually carries</legend>
                <div className="flex flex-wrap gap-1.5">
                  {HAZMAT.map((h) => {
                    const on = form.hazmat.includes(h);
                    return (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setForm({ ...form, hazmat: on ? form.hazmat.filter((x) => x !== h) : [...form.hazmat, h] })}
                        className={on ? "cursor-pointer rounded-full border border-primary bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary" : "cursor-pointer rounded-full border border-border bg-background px-2.5 py-1 text-xs font-semibold text-muted-foreground"}
                      >
                        {HAZMAT_LABEL[h]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              {!ok && <p className="m-0 text-[12.5px] text-danger">Check the numbers: they look too small or too large for a road vehicle.</p>}
            </div>
          )}
          <DialogFooter>
            {data?.custom && (
              <Button variant="ghost" className="mr-auto" onClick={() => void save(true)} disabled={busy}>
                Use the standard rig
              </Button>
            )}
            <Button variant="secondary" onClick={() => setForm(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={busy || !ok}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
