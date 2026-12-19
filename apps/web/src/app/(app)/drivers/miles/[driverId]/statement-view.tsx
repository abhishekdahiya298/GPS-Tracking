"use client";
/**
 * One driver's miles statement (owner, 2026-12-17). Every trip with its map distance and the miles
 * that count; admins and fleet managers can change a trip's miles, remove it or put it back (with
 * a reason the driver sees in the app), and close a paid period. Every change is kept in History.
 */
import { milesValue } from "@rio-gps/core";
import { dateFormatter } from "@rio-gps/core/timezones";
import { ArrowLeft, ArrowRight, FileDown, FileSpreadsheet, History, Lock, LockOpen, MapPin, MoreHorizontal, Pencil, RotateCcw, Route, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { MilesPeriodBar } from "@/components/app/miles-period";
import { usePlan } from "@/components/app/plan/plan-ui";
import { ProgressBar } from "@/components/app/progress-bar";
import { useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { busyStart } from "@/lib/busy";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { DriverStatement } from "@/lib/driver-miles-changes";

type Leg = DriverStatement["miles"]["legs"][number];
export function StatementView({ initial: s, days, canManage }: { initial: DriverStatement; days: [string, string]; canManage: boolean }) {
  const router = useRouter();
  const time = useTime();
  const tz = time.timeZone;
  const today = dateFormatter(tz).dayKey(Date.now());
  const { plan, requestUpgrade } = usePlan();
  const exportLocked = !!plan?.lockedFeatures.includes("csv_export");
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<{ kind: "set" | "remove" | "restore"; leg: Leg } | { kind: "close" } | { kind: "reopen"; periodId: string } | null>(null);
  useEffect(() => (pending ? busyStart() : undefined), [pending]);

  const sys = s.unitSystem;
  const unit = sys === "imperial" ? "mi" : "km";
  const n = (m: number) => milesValue(m, sys).toLocaleString("en-US");
  const go = ([f, t]: [string, string]) => startTransition(() => router.push(`/drivers/miles/${s.driver.id}?from=${f}&to=${t}`, { scroll: false }));
  const refresh = () => startTransition(() => router.refresh());
  const closed = s.closedPeriod;
  // A period can be closed when it is over (ends today at the latest) and nothing in it is closed yet.
  const canClose = canManage && !closed && days[1] <= today && !s.periods.some((p) => !p.reopenedAt);
  const qs = new URLSearchParams({ from: s.from, to: s.to }).toString();
  const download = (format: "csv" | "pdf") => (exportLocked ? requestUpgrade([]) : window.location.assign(`/api/drivers/${s.driver.id}/miles?${qs}&format=${format}`));
  const dayText = (iso: string) => time.date(iso);
  const dayKey = (iso: string) => dateFormatter(tz).dayKey(Date.parse(iso));
  const weekdayText = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", year: "numeric" });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-1">
          <Link href={`/drivers/miles?from=${days[0]}&to=${days[1]}`} className="inline-flex w-fit items-center gap-1 text-sm text-primary no-underline hover:underline">
            <ArrowLeft className="size-4" aria-hidden="true" /> All drivers
          </Link>
          <h1 className="m-0 text-2xl font-bold text-navy dark:text-foreground">{s.driver.name}</h1>
          <p className="m-0 text-sm text-muted-foreground">
            Miles statement{s.driver.vehicleName ? ` · ${s.driver.vehicleName} now` : ""}
            {s.driver.status === "inactive" ? " · Archived" : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => download("csv")}>
            <FileSpreadsheet aria-hidden="true" /> Excel
          </Button>
          <Button variant="secondary" onClick={() => download("pdf")}>
            <FileDown aria-hidden="true" /> PDF statement
          </Button>
          {canClose && (
            <Button onClick={() => setDialog({ kind: "close" })}>
              <Lock aria-hidden="true" /> Close period
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <MilesPeriodBar days={days} today={today} onChange={go} text={`${dayText(s.from)} – ${dayText(new Date(Date.parse(s.to) - 1).toISOString())}`} />
      </div>

      {closed && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-success/30 bg-success-soft px-4 py-3">
          <Lock className="size-5 shrink-0 text-success" aria-hidden="true" />
          <div className="grid min-w-0 flex-1">
            <b className="text-sm">Closed {dayText(closed.closedAt)}{closed.closedBy ? ` by ${closed.closedBy}` : ""}</b>
            <span className="text-sm text-muted-foreground">
              These miles are locked as they were when closed{closed.note ? ` · ${closed.note}` : ""}.
              {closed.live && ` Loads changed since: today's map distance is ${closed.live.total.toLocaleString("en-US")} ${unit}.`}
            </span>
          </div>
          {canManage && (
            <Button variant="secondary" onClick={() => setDialog({ kind: "reopen", periodId: closed.id })}>
              <LockOpen aria-hidden="true" /> Reopen
            </Button>
          )}
        </div>
      )}
      {!closed && s.periods.some((p) => !p.reopenedAt) && (
        <div className="flex items-center gap-3 rounded-2xl border border-border bg-muted/40 px-4 py-3 text-sm">
          <Lock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          Part of these dates is closed. Locked trips can&apos;t be changed. Pick the exact closed period to see it as paid.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Total" value={`${s.totals.total.toLocaleString("en-US")} ${unit}`} dark />
        <Tile label="Loaded" value={`${s.totals.loaded.toLocaleString("en-US")} ${unit}`} tone="bg-success-soft" />
        <Tile label="Empty" value={`${s.totals.empty.toLocaleString("en-US")} ${unit}`} tone="bg-warning-soft" />
        <Tile label="Loads" value={String(s.totals.loads)} tone="bg-primary-soft" />
      </div>

      <Card className="relative min-w-0 overflow-hidden">
        {pending && <ProgressBar label="Loading miles" className="absolute inset-x-0 top-0 z-[2] h-[3px]" />}
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Route className="size-4 text-primary" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold">Trips</h2>
          <span className="ml-auto text-xs text-muted-foreground">Map distance · counted {unit}</span>
        </div>
        {s.miles.legs.length === 0 ? (
          <p className="m-0 px-4 py-8 text-center text-sm text-muted-foreground">No loads in this period.</p>
        ) : (
          <ol className={cn("m-0 list-none p-0 transition-opacity", pending && "opacity-50")}>
            {s.miles.legs.map((l, i) => [
              // A day heading when the day changes (trips stay in driving order).
              ...(i === 0 || dayKey(s.miles.legs[i - 1]!.at) !== dayKey(l.at)
                ? [
                    <li key={`day-${l.at}`} className="border-t border-border bg-muted/50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:border-t-0">
                      {weekdayText(l.at)}
                    </li>
                  ]
                : []),
              <li
                key={`${l.loadId}-${l.kind}-${i}`}
                className={cn(
                  "grid grid-cols-[auto_1fr_auto] items-start gap-x-3 gap-y-1 border-t border-border px-4 py-3",
                  // The empty drive between two loads: a dashed amber step, indented under the load before it.
                  l.kind === "empty" && "ml-6 border-l-2 border-l-warning/70 bg-warning-soft/30 py-2.5 [border-left-style:dashed]"
                )}
              >
                <span className={cn("mt-0.5 inline-flex h-6 w-[68px] items-center justify-center rounded-full text-2xs font-bold", l.kind === "loaded" ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
                  {l.kind === "loaded" ? "Loaded" : "Empty"}
                </span>
                <span className="grid min-w-0 gap-0.5">
                  <span className={cn("text-sm", l.kind === "loaded" && "font-semibold", l.removed && "text-muted-foreground line-through")}>
                    {l.kind === "loaded" ? `Load ${l.reference}` : `${l.fromReference} delivery → ${l.reference} pickup`}
                  </span>
                  {l.kind === "empty" && (l.fromAddress || l.toAddress) ? (
                    // Empty miles are what gets questioned: both full addresses, not just the towns.
                    <span className="grid gap-0.5 text-xs text-foreground/80">
                      <span className="flex min-w-0 items-start gap-1.5">
                        <MapPin className="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
                        <span className="[overflow-wrap:anywhere]">
                          <b className="font-semibold">From</b> {l.fromAddress ?? l.from ?? "—"}
                        </span>
                      </span>
                      <span className="flex min-w-0 items-start gap-1.5">
                        <ArrowRight className="mt-px size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="[overflow-wrap:anywhere]">
                          <b className="font-semibold">To</b> {l.toAddress ?? l.to ?? "—"}
                        </span>
                      </span>
                    </span>
                  ) : (l.from || l.to) && (
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-foreground/80" title={[l.fromAddress, l.toAddress].filter(Boolean).join("  →  ")}>
                      <MapPin className={cn("size-3.5 shrink-0", l.kind === "loaded" ? "text-success" : "text-warning")} aria-hidden="true" />
                      <span className="truncate">{l.from ?? "—"}</span>
                      <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-label="to" />
                      <span className="truncate">{l.to ?? "—"}</span>
                      {l.kind === "loaded" && (l.stops ?? 0) > 0 && (
                        <span className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground">
                          {l.stops} {l.stops === 1 ? "stop" : "stops"} between
                        </span>
                      )}
                    </span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {dayText(l.at)}
                    {l.locked && (
                      <>
                        {" · "}
                        <Lock className="inline size-3 align-[-1px]" aria-hidden="true" /> Closed
                      </>
                    )}
                  </span>
                  {l.change && (
                    <span className="mt-0.5 rounded-lg bg-warning-soft px-2 py-1 text-xs text-foreground">
                      <b>{l.change.action === "remove" ? "Removed" : "Changed"}</b>
                      {l.change.by ? ` by ${l.change.by}` : ""} · {dayText(l.change.at)}: {l.change.reason}
                      {l.mapChangedSince && <span className="block text-muted-foreground">The load&apos;s map distance changed since this was set.</span>}
                    </span>
                  )}
                </span>
                <span className="flex items-start gap-2">
                  <span className="grid justify-items-end">
                    <b className={cn("text-sm tabular-nums", l.change && "text-warning")}>{l.removed ? `0 ${unit}` : `${n(l.meters)} ${unit}`}</b>
                    {(l.change || l.estimated) && (
                      <span className={cn("text-xs tabular-nums text-muted-foreground", l.change && "line-through")}>
                        {l.estimated ? "about " : "map "}
                        {n(l.mapMeters)}
                      </span>
                    )}
                  </span>
                  {canManage && !l.locked && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`Change ${l.kind === "loaded" ? `load ${l.reference}` : `empty miles to ${l.reference}`}`} className="grid size-8 cursor-pointer place-items-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted">
                          <MoreHorizontal className="size-4" aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setDialog({ kind: "set", leg: l })}>
                          <Pencil aria-hidden="true" /> Change miles
                        </DropdownMenuItem>
                        {!l.removed && (
                          <DropdownMenuItem onSelect={() => setDialog({ kind: "remove", leg: l })} className="text-danger">
                            <Trash2 aria-hidden="true" /> Remove from miles
                          </DropdownMenuItem>
                        )}
                        {l.change && (
                          <DropdownMenuItem onSelect={() => setDialog({ kind: "restore", leg: l })}>
                            <RotateCcw aria-hidden="true" /> Use map distance
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </span>
              </li>
            ])}
          </ol>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-3 text-sm">
          <span className="text-muted-foreground">{s.totals.loads} loads</span>
          <b className="tabular-nums">
            Total {s.totals.total.toLocaleString("en-US")} {unit}
          </b>
        </div>
      </Card>

      <HistoryCard s={s} dayText={dayText} unit={unit} />

      {dialog && (dialog.kind === "set" || dialog.kind === "remove" || dialog.kind === "restore") && (
        <ChangeDialog driverId={s.driver.id} driverName={s.driver.name} unit={unit} kind={dialog.kind} leg={dialog.leg} n={n} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog?.kind === "close" && <CloseDialog driverId={s.driver.id} driverName={s.driver.name} from={s.from} to={s.to} total={`${s.totals.total.toLocaleString("en-US")} ${unit}`} period={`${dayText(s.from)} – ${dayText(new Date(Date.parse(s.to) - 1).toISOString())}`} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog?.kind === "reopen" && <ReopenDialog driverId={s.driver.id} periodId={dialog.periodId} onClose={() => setDialog(null)} onDone={refresh} />}
    </div>
  );
}

function Tile({ label, value, tone, dark }: { label: string; value: string; tone?: string; dark?: boolean }) {
  return (
    <div className={cn("grid gap-0.5 rounded-2xl border px-4 py-3 shadow-card", dark ? "border-transparent bg-[linear-gradient(135deg,#12357f,#0a2463)] text-white" : cn("border-border text-foreground", tone))}>
      <span className={cn("text-xs font-semibold uppercase tracking-wide", dark ? "text-white/70" : "text-muted-foreground")}>{label}</span>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
    </div>
  );
}

function HistoryCard({ s, dayText, unit }: { s: DriverStatement; dayText: (iso: string) => string; unit: string }) {
  const events: { at: string; text: string; note?: string; dim?: boolean }[] = [
    ...s.history.map((c) => {
      const what = c.kind === "loaded" ? `load ${c.loadReference}` : `empty miles to ${c.loadReference}`;
      const verb =
        c.action === "set"
          ? `changed ${what} from ${milesValue(c.originalMeters, s.unitSystem).toLocaleString("en-US")} to ${milesValue(c.meters ?? 0, s.unitSystem).toLocaleString("en-US")} ${unit}`
          : c.action === "remove"
            ? `removed ${what} from the miles`
            : `put ${what} back to the map distance`;
      return { at: c.at, text: `${c.by ?? "Someone"} ${verb}`, note: c.reason, dim: !c.applies && c.action !== "restore" };
    }),
    ...s.periods.flatMap((p) => [
      { at: p.closedAt, text: `${p.closedBy ?? "Someone"} closed ${dayText(p.from)} – ${dayText(new Date(Date.parse(p.to) - 1).toISOString())} at ${milesValue(p.totals.loadedM + p.totals.emptyM, s.unitSystem).toLocaleString("en-US")} ${unit}`, note: p.note ?? undefined },
      ...(p.reopenedAt ? [{ at: p.reopenedAt, text: `${p.reopenedBy ?? "Someone"} reopened it`, note: p.reopenReason ?? undefined }] : [])
    ])
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <Card className="min-w-0">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <History className="size-4 text-primary" aria-hidden="true" />
        <h2 className="m-0 text-base font-semibold">History</h2>
        <span className="ml-auto text-xs text-muted-foreground">Every change is kept. The driver sees the reason in the app.</span>
      </div>
      {events.length === 0 ? (
        <p className="m-0 px-4 py-6 text-center text-sm text-muted-foreground">No changes. These are the map distances.</p>
      ) : (
        <ol className="m-0 grid list-none gap-0 p-0">
          {events.map((e, i) => (
            <li key={i} className={cn("grid gap-0.5 border-t border-border px-4 py-2.5 text-sm first:border-t-0", e.dim && "opacity-60")}>
              <span>
                {e.text}
                {e.dim && (
                  <span className="ml-1 text-xs text-warning">
                    <TriangleAlert className="inline size-3 align-[-1px]" aria-hidden="true" /> no longer applies (the loads changed)
                  </span>
                )}
              </span>
              <span className="text-xs text-muted-foreground">
                {dayText(e.at)}
                {e.note ? ` · ${e.note}` : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function ChangeDialog({ driverId, driverName, unit, kind, leg, n, onClose, onDone }: { driverId: string; driverName: string; unit: string; kind: "set" | "remove" | "restore"; leg: Leg; n: (m: number) => string; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(leg.removed ? n(leg.mapMeters).replace(/,/g, "") : n(leg.meters).replace(/,/g, ""));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const what = leg.kind === "loaded" ? `Load ${leg.reference}` : `Empty: ${leg.fromReference} delivery → ${leg.reference} pickup`;
  const title = kind === "set" ? "Change miles" : kind === "remove" ? "Remove from miles" : "Use map distance";
  const ok = reason.trim().length >= 3 && (kind !== "set" || /^\d[\d,]*(\.\d+)?$/.test(value.trim()));
  async function save() {
    setBusy(true);
    try {
      await api(`/api/drivers/${driverId}/miles/changes`, { method: "POST", json: { loadId: leg.loadId, kind: leg.kind, fromLoadId: leg.fromLoadId ?? null, action: kind, value: kind === "set" ? value.trim() : undefined, reason: reason.trim() } });
      toast.success(kind === "set" ? "Miles changed. The driver sees why." : kind === "remove" ? "Removed from the miles. The driver sees why." : "Back to the map distance.");
      onClose();
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="sm" title={title} description={`${what} · map distance ${leg.estimated ? "about " : ""}${n(leg.mapMeters)} ${unit}`}>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) void save();
          }}
        >
          {kind === "set" && (
            <Field id="miles-value" label={`${unit === "km" ? "Km" : "Miles"} that count (${unit})`} required>
              <Input id="miles-value" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} className="max-w-[160px]" />
            </Field>
          )}
          {kind === "remove" && <p className="m-0 text-sm text-muted-foreground">This trip will count 0 {unit}{leg.kind === "loaded" ? " and not as a load" : ""}. You can put it back later.</p>}
          <Field id="miles-reason" label="Reason" description={`${driverName.split(" ")[0]} will see this in the RIO GPS app.`} required>
            <Textarea id="miles-reason" rows={3} maxLength={500} autoFocus={kind !== "set"} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === "remove" ? "e.g. Test load, not driven" : "e.g. Drove from the yard, not from the last delivery"} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={kind === "remove" ? "danger" : "primary"} loading={busy} disabled={!ok}>
              {kind === "set" ? "Save miles" : kind === "remove" ? "Remove" : "Use map distance"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CloseDialog({ driverId, driverName, from, to, total, period, onClose, onDone }: { driverId: string; driverName: string; from: string; to: string; total: string; period: string; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api(`/api/drivers/${driverId}/miles/periods`, { method: "POST", json: { from, to, note: note.trim() || undefined } });
      toast.success("Period closed. These miles are locked.");
      onClose();
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="sm" title="Close this period?" description={`${driverName} · ${period} · ${total}`}>
        <div className="grid gap-3">
          <p className="m-0 text-sm text-muted-foreground">Use this once the driver is paid. The miles are locked as they are now; nobody can change them until the period is reopened, and reopening is recorded.</p>
          <Field id="close-note" label="Note (optional)">
            <Input id="close-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Paid by cheque #1042" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => void save()}>
              <Lock aria-hidden="true" /> Close period
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ReopenDialog({ driverId, periodId, onClose, onDone }: { driverId: string; periodId: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api(`/api/drivers/${driverId}/miles/periods/${periodId}/reopen`, { method: "POST", json: { reason: reason.trim() } });
      toast.success("Period reopened. Changes are allowed again.");
      onClose();
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="sm" title="Reopen this period?" description="The miles can be changed again. Who reopened it and why is kept in History.">
        <div className="grid gap-3">
          <Field id="reopen-reason" label="Reason" required>
            <Textarea id="reopen-reason" rows={3} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Pay rate was wrong" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button loading={busy} disabled={reason.trim().length < 3} onClick={() => void save()}>
              <LockOpen aria-hidden="true" /> Reopen
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
