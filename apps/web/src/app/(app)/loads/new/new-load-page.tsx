"use client";
import { Check, ChevronDown, Phone, Search, Truck, UserRound } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useUnits } from "@/components/app/units-context";
import type { Place } from "@/components/app/place-field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { loadDistance } from "@rio-gps/core/loads";
import { haversineMeters } from "@rio-gps/core/geo";
import { NewLoadDialog, type NewLoadDriver } from "../new-load-dialog";

const StopsPreviewMap = dynamic(() => import("@/components/app/stops-preview-map").then((m) => m.StopsPreviewMap), { ssr: false, loading: () => <div className="absolute inset-0 animate-pulse bg-muted" /> });

const OTHER = "other";

/**
 * A50 §6: New load on one screen. The same compact form as the popup, with the driver picked at
 * the top (your drivers, or someone else by mobile number) and a map of the stops beside it.
 */
export function NewLoadPage({ drivers, initialDriverId, orgName, notice, fleet = true }: { drivers: NewLoadDriver[]; initialDriverId: string | null; orgName: string; notice?: React.ReactNode; /** The plan includes GPS: one of the company's own tracked vehicles can haul the load. A broker has none. */ fleet?: boolean }) {
  const router = useRouter();
  const u = useUnits();
  const [driverId, setDriverId] = useState<string>(initialDriverId && drivers.some((d) => d.id === initialDriverId) ? initialDriverId : drivers.length ? "" : OTHER);
  const [stops, setStops] = useState<{ pickup: Place | null; delivery: Place | null; middle: Place[] }>({ pickup: null, middle: [], delivery: null });
  const driver = drivers.find((d) => d.id === driverId) ?? null;
  const other = driverId === OTHER;
  const trip = stops.pickup && stops.delivery ? loadDistance(null, stops.pickup, stops.delivery, stops.middle).meters : null;
  const toPickup = stops.pickup && driver?.position ? haversineMeters([driver.position.longitude, driver.position.latitude], [stops.pickup.longitude, stops.pickup.latitude]) : null;

  const created = useRef(false);
  const picker = <DriverPicker drivers={drivers} value={driverId} onChange={setDriverId} />;

  return (
    <div className="grid gap-3">
      {notice}
      <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,40%)]">
        {driver || other ? (
          <NewLoadDialog
            key={other ? "other" : "driver"}
            inline
            top={
              drivers.length ? (
                <div className="border-b border-border px-5 py-3">{picker}</div>
              ) : (
                <div className="border-b border-border px-5 py-3">
                  <h2 className="m-0 text-[15px] font-bold text-foreground">Load for a driver, by mobile number</h2>
                  <p className="m-0 text-[12px] text-muted-foreground">They get it in the RIO GPS app and accept it; tracking starts then.</p>
                </div>
              )
            }
            driver={driver ?? undefined}
            broker={other ? { orgName } : undefined}
            onStops={(pickup, delivery, middle) =>
              // Keep the same state when nothing moved, so the page does not render again for nothing.
              setStops((prev) => (JSON.stringify(prev) === JSON.stringify({ pickup, delivery, middle }) ? prev : { pickup, delivery, middle }))
            }
            // The form calls onClose right after onCreated: stay on the way to the new load then.
            onClose={() => {
              if (!created.current) router.push("/loads");
            }}
            onCreated={(l) => {
              created.current = true;
              router.push(`/loads/${l.id}`);
            }}
          />
        ) : (
          <section aria-label="New load" className="grid content-start gap-3 rounded-2xl border border-border bg-background p-5 shadow-sm">
            {picker}
            <p className="m-0 text-sm text-muted-foreground">Pick who drives this load. Then add the pickup and delivery; they show on the map.</p>
          </section>
        )}
        <aside aria-label="Map of the stops" className="relative min-h-[320px] overflow-hidden rounded-2xl border border-border bg-muted">
          <StopsPreviewMap middle={stops.middle} pickup={stops.pickup} delivery={stops.delivery} driver={driver?.position ?? null} />
          <p className="absolute left-3 top-3 m-0 w-fit max-w-[calc(100%-4.5rem)] rounded-xl bg-background/95 px-3 py-2 text-ui shadow-pop">
            {trip !== null ? (
              <>
                <b>About {u.fmtDist(trip / 1000, 0)}</b> pickup to delivery
                {toPickup !== null && driver ? ` · ${driver.name.split(" ")[0]} is ${u.fmtDist(toPickup / 1000, 0)} from the pickup` : ""}
              </>
            ) : (
              <span className="text-muted-foreground">Pickup and delivery show here as you pick them.</span>
            )}
          </p>
        </aside>
      </div>
      <p className="m-0 text-ui text-muted-foreground">
        {fleet ? "Need the arrival area, carrier name or a different tracker?" : "Need a bigger or smaller arrival area at a stop?"} <Link href="/loads/new?full=1">Use the full form</Link>.
      </p>
    </div>
  );
}

/** Who drives it: your drivers (free ones first) with truck and where they are, or someone else by mobile. */
function DriverPicker({ drivers, value, onChange }: { drivers: NewLoadDriver[]; value: string; onChange: (id: string) => void }) {
  // Nobody picked yet: show the list straight away, it is the first thing to do.
  const [open, setOpen] = useState(value === "");
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [open]);
  const chosen = drivers.find((d) => d.id === value);
  const s = q.trim().toLowerCase();
  const list = drivers.filter((d) => !s || d.name.toLowerCase().includes(s) || (d.vehicle?.name ?? "").toLowerCase().includes(s));
  const sub = (d: NewLoadDriver) => [d.vehicle ? `${d.vehicle.name}${d.hasTracker ? " · tracker" : ""}` : "No truck", d.status, d.hasApp ? null : "no app yet"].filter(Boolean).join(" · ");
  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQ("");
  };
  return (
    <div ref={box} className="relative grid gap-1">
      <span id="nlp-driver" className="text-ui font-semibold">
        Driver
      </span>
      <button type="button" aria-labelledby="nlp-driver" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg border border-input bg-background px-2.5 text-left hover:border-primary/50">
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-2xs font-bold text-white", chosen ? "bg-[linear-gradient(135deg,#1d4ed8,#0a2463)]" : "bg-muted-foreground/50")} aria-hidden="true">
          {chosen ? initials(chosen.name) : value === OTHER ? <Phone className="size-3.5" /> : <UserRound className="size-3.5" />}
        </span>
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-ui font-semibold">{chosen ? chosen.name : value === OTHER ? "Someone else · by mobile number" : "Choose a driver"}</span>
          <span className="truncate text-2xs text-muted-foreground">{chosen ? sub(chosen) : value === OTHER ? "They get the load in the RIO GPS app and accept it" : `${drivers.length} driver${drivers.length === 1 ? "" : "s"} in your company`}</span>
        </span>
        <span className="text-ui font-semibold text-primary">{value ? "Change" : "Choose"}</span>
        <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-[4.4rem] z-30 grid gap-1 rounded-xl border border-border bg-background p-1.5 shadow-pop">
          {drivers.length > 6 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search drivers or trucks" aria-label="Search drivers" className="h-9 pl-8" />
            </div>
          )}
          <ul role="listbox" aria-label="Drivers" className="m-0 grid max-h-64 list-none gap-0.5 overflow-y-auto p-0">
            {list.map((d) => (
              <li key={d.id} role="option" aria-selected={d.id === value}>
                <button type="button" onClick={() => pick(d.id)} className={cn("flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 px-2 py-1.5 text-left hover:bg-primary-soft", d.id === value ? "bg-primary-soft" : "bg-transparent")}>
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#1d4ed8,#0a2463)] text-2xs font-bold text-white" aria-hidden="true">
                    {initials(d.name)}
                  </span>
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-ui font-semibold">{d.name}</span>
                    <span className="flex min-w-0 items-center gap-1 truncate text-2xs text-muted-foreground">
                      {d.vehicle && <Truck className="size-3 shrink-0" aria-hidden="true" />}
                      <span className="truncate">{sub(d)}</span>
                    </span>
                  </span>
                  {d.id === value && <Check className="size-4 text-primary" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => pick(OTHER)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 border-t border-border bg-transparent px-2 py-2 text-left text-ui font-semibold text-primary hover:bg-primary-soft">
            <Phone className="size-4" aria-hidden="true" /> Someone else · by mobile number
          </button>
        </div>
      )}
    </div>
  );
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
