"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { loadDistance } from "@rio-gps/core/loads";
import type { Place } from "@/components/app/place-field";
import { useUnits } from "@/components/app/units-context";
import type { LoadDetailDto } from "@/lib/loads";
import { NewLoadDialog } from "../../new-load-dialog";
import { CompanyDocumentsCard } from "../company-documents";

const StopsPreviewMap = dynamic(() => import("@/components/app/stops-preview-map").then((m) => m.StopsPreviewMap), { ssr: false, loading: () => <div className="absolute inset-0 animate-pulse bg-muted" /> });

/**
 * Edit load as a page: the same compact form as the Edit load popup (one source for both), with
 * the map of the stops and the office's own documents beside it. The older long form with arrival
 * areas stays behind "All fields".
 */
export function EditLoadPage({ load }: { load: LoadDetailDto }) {
  const router = useRouter();
  const u = useUnits();
  const place = (s: LoadDetailDto["pickup"]): Place => ({ name: s.name ?? "", address: s.address, latitude: s.latitude, longitude: s.longitude });
  const [stops, setStops] = useState<{ pickup: Place | null; delivery: Place | null; middle: Place[] }>({ pickup: place(load.pickup), middle: (load.intermediateStops ?? []).map(place), delivery: place(load.delivery) });
  const trip = stops.pickup && stops.delivery ? loadDistance(null, stops.pickup, stops.delivery, stops.middle).meters : null;
  const back = () => router.push(`/loads/${load.id}`);
  return (
    <div className="grid gap-3">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,38%)]">
        <NewLoadDialog
          inline
          edit={load}
          top={
            <div className="border-b border-border px-5 py-3">
              <h2 className="m-0 text-base font-bold text-foreground">Load {load.reference}</h2>
              <p className="m-0 text-xs text-muted-foreground">{[load.driverName ?? "No driver yet", load.vehicle?.name].filter(Boolean).join(" · ")}</p>
            </div>
          }
          onStops={(pickup, delivery, middle) =>
            // Only when a stop really changed: a new object every time would re-render the form in a loop.
            setStops((was) => (JSON.stringify(was) === JSON.stringify({ pickup, delivery, middle }) ? was : { pickup, delivery, middle }))
          }
          onClose={back}
          onCreated={() => {
            router.push(`/loads/${load.id}`);
            router.refresh();
          }}
        />
        <div className="grid gap-4">
          <aside aria-label="Map of the stops" className="relative h-[280px] overflow-hidden rounded-2xl border border-border bg-muted">
            <StopsPreviewMap middle={stops.middle} pickup={stops.pickup} delivery={stops.delivery} driver={null} />
            {trip !== null && (
              <p className="absolute left-3 top-3 m-0 w-fit max-w-[calc(100%-4.5rem)] rounded-xl bg-background/95 px-3 py-2 text-ui shadow-pop">
                <b>About {u.fmtDist(trip / 1000, 0)}</b> pickup to delivery
              </p>
            )}
          </aside>
          <CompanyDocumentsCard loadId={load.id} canWrite />
        </div>
      </div>
      <p className="m-0 text-ui text-muted-foreground">
        Need the arrival area or a stop name? <Link href={`/loads/${load.id}/edit?full=1`}>Use the full form</Link>.
      </p>
    </div>
  );
}
