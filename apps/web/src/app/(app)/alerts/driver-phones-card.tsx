"use client";
import type { DriverAlertSettings } from "@rio-gps/core";
import { DRIVER_ALERT_LIMITS } from "@rio-gps/core/driver-phone-alerts";
import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";

/**
 * Settings → driver phone alerts (owner's rule, 2026-12-17): only for a driver who is driving and
 * whose truck has no live tracker. Each change saves at once.
 */
export function DriverPhonesCard({ canWrite }: { canWrite: boolean }) {
  const [s, setS] = useState<DriverAlertSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let off = false;
    api<{ settings: DriverAlertSettings }>("/api/alert-rules/driver-phones")
      .then((r) => !off && setS(r.settings))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);

  async function save(next: DriverAlertSettings) {
    const before = s;
    setS(next);
    setSaving(true);
    try {
      const r = await api<{ settings: DriverAlertSettings }>("/api/alert-rules/driver-phones", { method: "PUT", json: next });
      setS(r.settings);
      toast.success("Driver phone alerts saved");
    } catch (e) {
      setS(before);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const ro = !canWrite || saving || !s;
  const row = "flex items-center justify-between gap-3 py-2.5";
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <Smartphone className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="m-0 text-base font-semibold text-navy dark:text-foreground">Driver phones</h2>
          <p className="m-0 text-xs text-muted-foreground">Only while a driver is driving and the truck has no live tracker. Stopped drivers are left alone.</p>
        </div>
      </div>
      {!s ? (
        <p className="m-0 px-4 py-4 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="divide-y divide-border px-4 text-sm">
          <div className={row}>
            <span>Location turned off</span>
            <Switch label="Alert when a driver turns location off" checked={s.locationOff} disabled={ro} onCheckedChange={(v) => void save({ ...s, locationOff: v })} />
          </div>
          <div className={row}>
            <span className="flex flex-wrap items-center gap-1.5">
              No signal for
              <NumberBox label="Minutes without signal" value={s.noSignalMinutes} min={DRIVER_ALERT_LIMITS.noSignalMinutes.min} max={DRIVER_ALERT_LIMITS.noSignalMinutes.max} disabled={ro || !s.noSignal} onCommit={(n) => void save({ ...s, noSignalMinutes: n })} />
              min
            </span>
            <Switch label="Alert when a driver's phone has no signal" checked={s.noSignal} disabled={ro} onCheckedChange={(v) => void save({ ...s, noSignal: v })} />
          </div>
          <div className={row}>
            <span className="flex flex-wrap items-center gap-1.5">
              Phone battery at or below
              <NumberBox label="Battery percent" value={s.batteryPct} min={DRIVER_ALERT_LIMITS.batteryPct.min} max={DRIVER_ALERT_LIMITS.batteryPct.max} disabled={ro || !s.lowBattery} onCommit={(n) => void save({ ...s, batteryPct: n })} />
              %
            </span>
            <Switch label="Alert when a driver's phone battery is low" checked={s.lowBattery} disabled={ro} onCheckedChange={(v) => void save({ ...s, lowBattery: v })} />
          </div>
          <div className={row}>
            <span>
              Remind the driver once
              <span className="block text-xs text-muted-foreground">“Turn your location back on” on their phone. After that, use Ask to turn on location.</span>
            </span>
            <Switch label="Remind the driver automatically" checked={s.remindDriver} disabled={ro} onCheckedChange={(v) => void save({ ...s, remindDriver: v })} />
          </div>
          <div className={row}>
            <span>
              Email the team too
              <span className="block text-xs text-muted-foreground">Phones with the app get a notification either way.</span>
            </span>
            <Switch label="Also email driver phone alerts" checked={s.email} disabled={ro} onCheckedChange={(v) => void save({ ...s, email: v })} />
          </div>
        </div>
      )}
    </Card>
  );
}

function NumberBox({ label, value, min, max, disabled, onCommit }: { label: string; value: number; min: number; max: number; disabled: boolean; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n)) return setText(String(value));
    const c = Math.min(max, Math.max(min, n));
    setText(String(c));
    if (c !== value) onCommit(c);
  };
  return (
    <Input
      aria-label={label}
      inputMode="numeric"
      className="h-8 w-16 px-2 text-center"
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
    />
  );
}
