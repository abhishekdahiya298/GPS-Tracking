"use client";
import { appointmentUtc, missingHour, stopZone, stopAbbr } from "@rio-gps/core/stop-time";
import { useRef, useState } from "react";
import { LOAD_RADIUS_DEFAULT_M, type IntermediateStop, type StopKind } from "@rio-gps/core/loads";
import { toWallTime } from "@rio-gps/core/timezones";
import { PlaceField, type Place } from "@/components/app/place-field";
import { useTime } from "@/components/app/time-context";

type Draft = { id: number; kind: StopKind; place: Place | null; at: string; radiusM: number };

export function useStops(initial: IntermediateStop[] = [], status?: string) {
  const t = useTime();
  const id = useRef(initial.length);
  const locked = !!status && !["invited", "tracking"].includes(status);
  const [rows, setRows] = useState<Draft[]>(() => initial.map((s, i) => ({
    id: i, kind: s.kind, place: { ...s, name: s.name ?? "" }, radiusM: s.radiusM,
    at: s.appointmentAt ? toWallTime(s.appointmentAt, stopZone(s, t.timeZone)) : ""
  })));
  function update(i: number, patch: Partial<Draft>) {
    setRows(rows.map((r, j) => i === j ? { ...r, ...patch } : r));
  }
  function move(i: number, to: number) {
    const next = rows.slice();
    next.splice(to, 0, ...next.splice(i, 1));
    setRows(next);
  }
  const button = "rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-primary hover:bg-muted disabled:opacity-40";
  const editor = locked ? rows.map((r, i) => <p key={r.id} className="text-sm">{i + 2} · {r.kind} · {r.place?.address}</p>) : (
    <div className="grid gap-2">
      {rows.map((r, i) => (
        <div key={r.id} className="grid gap-2 rounded-xl border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className={r.kind === "pickup" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>{i + 2} · {r.kind === "pickup" ? "Pickup" : "Delivery"}</strong>
            <div className="ml-auto flex gap-1">
              <button type="button" className={button} disabled={!i} onClick={() => move(i, i - 1)}>Earlier</button>
              <button type="button" className={button} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)}>Later</button>
              <button type="button" className={button} onClick={() => setRows(rows.filter(x => x.id !== r.id))}>Remove</button>
            </div>
          </div>
          <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <PlaceField id={`stop-${r.id}`} label={`Stop ${i + 2} address`} value={r.place} onChange={place => update(i, { place })} />
            <label className="text-xs text-muted-foreground">Appointment ({stopAbbr(r.place, r.at, t.timeZone, initial[r.id]?.appointmentAt)})
              <input type="datetime-local" className="block w-full rounded-lg border border-border bg-background px-2 py-1 text-foreground" value={r.at} onChange={e => update(i, { at: e.target.value })} />
            </label>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {(["pickup", "delivery"] as const).map(kind => (
          <button key={kind} type="button" disabled={rows.length >= 48} className={button} onClick={() => setRows([...rows, { id: id.current++, kind, place: null, at: "", radiusM: LOAD_RADIUS_DEFAULT_M }])}>+ Add {kind}</button>
        ))}
      </div>
    </div>
  );
  return { editor, rows, locked, incomplete: rows.some(r => !r.place), invalidTime: rows.some(r => missingHour(r.place, r.at, t.timeZone)),
    payload: () => locked ? {} : { intermediateStops: rows.map(r => ({
      ...r.place, kind: r.kind, name: r.place?.name || null, radiusM: r.radiusM,
      appointmentAt: r.at ? appointmentUtc(r.at, stopZone(r.place, t.timeZone), initial[r.id]?.appointmentAt).toISOString() : null
    })) }
  };
}
