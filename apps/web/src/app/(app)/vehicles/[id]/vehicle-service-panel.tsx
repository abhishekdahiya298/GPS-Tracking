"use client";
import { formatServiceCost, SERVICE_KIND_WORDS, SERVICE_KINDS, type ServiceKind } from "@rio-gps/core/vehicle-service";
import { Plus, Save, Wrench } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DateField } from "@/components/app/date-field";
import type { DeleteReason } from "@rio-gps/core/document-trash";
import { DocumentList, DocumentRow, Optional } from "@/components/app/document-row";
import { RecentlyDeleted, undoToast, useTrash } from "@/components/app/document-trash";
import { useCan } from "@/components/app/permissions-context";
import { DOCUMENT_ACCEPT, FileDrop } from "@/components/app/file-drop";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { ServiceRecordDto } from "@/lib/vehicle-service";

type List = { records: ServiceRecordDto[]; totals: Record<string, number> };

/** "$1,240.50" for one month (per currency when there are two), or "" with no amounts. */
function monthTotal(records: ServiceRecordDto[], month: string): string {
  const by: Record<string, number> = {};
  for (const r of records) if (r.servicedOn.startsWith(month) && r.costCents != null) by[r.currency] = (by[r.currency] ?? 0) + r.costCents;
  const cur = Object.keys(by).sort();
  return cur.map((c) => `${formatServiceCost(by[c]!)}${cur.length > 1 ? ` ${c}` : ""}`).join(" · ");
}

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });

/**
 * Service and repair history of a vehicle (v3.1): what was done, when, where, what it cost and the
 * invoice or receipt. Drivers add records from the driver app ("added by … (driver)"); the team
 * adds and removes any of them here.
 */
export function VehicleServicePanel({ vehicleId, canWrite, inDialog = false }: { vehicleId: string; canWrite: boolean; inDialog?: boolean }) {
  const url = `/api/vehicles/${vehicleId}/service-records`;
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const today = new Date().toLocaleDateString("en-CA");
  const blank = { kind: "repair" as ServiceKind, title: "", servicedOn: today, cost: "", currency: "CAD", vendor: "", odometerKm: "", note: "" };
  const [f, setF] = useState(blank);
  const [file, setFile] = useState<File | null>(null);
  // Editing a record: the same form, filled in; a file adds or replaces the invoice or receipt.
  const [editing, setEditing] = useState<ServiceRecordDto | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  function startEdit(rec: ServiceRecordDto) {
    setEditing(rec);
    setF({
      kind: (SERVICE_KINDS as readonly string[]).includes(rec.kind) ? (rec.kind as ServiceKind) : "other",
      title: rec.title,
      servicedOn: rec.servicedOn,
      cost: rec.costCents != null ? (rec.costCents / 100).toFixed(2) : "",
      currency: rec.currency,
      vendor: rec.vendor ?? "",
      odometerKm: rec.odometerKm != null ? String(rec.odometerKm) : "",
      note: rec.note ?? ""
    });
    setFile(null);
    setError("");
    setOpen(true);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }
  function close() {
    setOpen(false);
    setEditing(null);
    setF(blank);
    setFile(null);
  }

  useEffect(() => {
    let active = true;
    api<List>(url)
      .then((r) => active && setList(r))
      .catch((e) => active && setError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, [url]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!f.title.trim() || !f.servicedOn) return setError("Say what was done and when.");
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      // An edit sends every field (an emptied cost or vendor is cleared); a new record only the filled ones.
      for (const [k, v] of Object.entries(f)) if (editing || String(v).trim()) form.set(k, String(v).trim());
      if (file) form.set("file", file);
      const response = await fetch(editing ? `${url}/${editing.id}` : url, { method: editing ? "PATCH" : "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? "Could not save the record.");
      setList(result);
      toast.success(editing ? "Record updated" : "Record added");
      close();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // Removing goes to the 30-day trash (admins and fleet managers), file and all; Undo and Recently deleted restore.
  const canDelete = useCan("documents.delete");
  const trash = useTrash(canDelete ? `${url}/trash` : null);
  async function restore(id: string) {
    await api(`${url}/${id}/restore`, { method: "POST" });
    setList(await api<List>(url));
    trash.reload();
  }
  async function remove(r: ServiceRecordDto, reason: DeleteReason | null) {
    await api(`${url}/${r.id}`, { method: "DELETE", json: reason ? { reason } : {} });
    setList(await api<List>(url));
    trash.reload();
    undoToast(r.title, () => restore(r.id));
  }

  const currencies = Object.keys(list?.totals ?? {}).sort();
  const total = currencies.map((c) => `${formatServiceCost(list!.totals[c]!)}${currencies.length > 1 ? ` ${c}` : ""}`).join(" · ");
  return (
    <Card id="vehicle-service" className={inDialog ? "border-0 shadow-none" : "my-4"}>
      {inDialog ? (
        <p className="m-0 flex flex-wrap items-center gap-2 px-1 pt-1 text-sm text-muted-foreground">
          Repairs, services and receipts with what they cost. Drivers can add them from the driver app.
          {total && <span className="ml-auto font-semibold tabular-nums text-foreground">Total {total}</span>}
        </p>
      ) : <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Wrench className="size-5 text-primary" /> Receipts, invoices &amp; repairs
          {total && <span className="ml-auto text-sm font-semibold tabular-nums">Total {total}</span>}
        </CardTitle>
        <p className="m-0 text-sm text-muted-foreground">Repairs, services and receipts with what they cost. Drivers can add them from the driver app.</p>
      </CardHeader>}
      <CardContent className="grid gap-4">
        {list?.records.length ? (
          <DocumentList>
            {list.records.map((r, idx) => [
              // Month headings with that month's total, so a long history reads at a glance.
              ...(idx === 0 || list.records[idx - 1]!.servicedOn.slice(0, 7) !== r.servicedOn.slice(0, 7)
                ? [
                    <li key={`m-${r.servicedOn.slice(0, 7)}`} className="flex items-baseline justify-between gap-2 px-1 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <span>{new Date(`${r.servicedOn.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-CA", { timeZone: "UTC", month: "long", year: "numeric" })}</span>
                      <span className="tabular-nums normal-case">{monthTotal(list.records, r.servicedOn.slice(0, 7))}</span>
                    </li>
                  ]
                : []),
              <DocumentRow
                key={r.id}
                title={`${r.title}${r.costCents != null ? ` · ${formatServiceCost(r.costCents)}${currencies.length > 1 ? ` ${r.currency}` : ""}` : ""}`}
                meta={[SERVICE_KIND_WORDS[r.kind as ServiceKind] ?? "Other", dayLabel(r.servicedOn), r.vendor, r.odometerKm != null ? `${r.odometerKm.toLocaleString("en-CA")} km` : null, r.addedBy.kind === "driver" ? `added by ${r.addedBy.name ?? "the driver"} (driver)` : r.addedBy.name ? `added by ${r.addedBy.name}` : null].filter(Boolean).join(" · ")}
                expiresOn={null}
                viewHref={r.hasFile ? `${url}/${r.id}` : undefined}
                downloadHref={r.hasFile ? `${url}/${r.id}?download=1` : undefined}
                trash={{ contentType: r.contentType, by: r.addedBy.kind === "driver" ? `Added by ${r.addedBy.name ?? "the driver"} (driver)` : r.addedBy.name ? `Added by ${r.addedBy.name}` : null, at: r.createdAt, thing: "record" }}
                onEdit={canWrite ? () => startEdit(r) : undefined}
                onRemove={canDelete ? (reason) => remove(r, reason) : undefined}
              />
            ])}
          </DocumentList>
        ) : (
          <p className="m-0 rounded-lg border border-dashed border-border px-3 py-3 text-center text-sm text-muted-foreground">{list ? "No service or repairs recorded yet." : error ? "Records could not be loaded." : "Loading records…"}</p>
        )}
        {canDelete && <RecentlyDeleted items={trash.items} previewHref={(item) => (item.contentType ? `${url}/${item.id}?trash=1` : null)} onRestore={(item) => restore(item.id)} />}
        {canWrite && !open && (
          <div>
            <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
              <Plus /> Add a receipt, invoice or repair
            </Button>
          </div>
        )}
        {canWrite && open && (
          <form ref={formRef} onSubmit={add} noValidate className={editing ? "grid gap-3 rounded-xl border border-primary/50 bg-primary-soft/40 p-3 sm:p-4" : "grid gap-3 rounded-xl border border-border bg-muted/40 p-3 sm:p-4"}>
            <h3 className="m-0 truncate text-sm font-semibold">{editing ? `Edit · ${editing.title}` : "Add a receipt, invoice or repair"}</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id={`vs-${vehicleId}-kind`} label="What kind">
                <Select id={`vs-${vehicleId}-kind`} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ServiceKind })}>
                  {SERVICE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {SERVICE_KIND_WORDS[k]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id={`vs-${vehicleId}-title`} label="What was done" required>
                <Input id={`vs-${vehicleId}-title`} maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Brake chamber replaced" />
              </Field>
              <Field id={`vs-${vehicleId}-date`} label="Date" required>
                <DateField id={`vs-${vehicleId}-date`} title="Date" value={f.servicedOn} onChange={(e) => setF({ ...f, servicedOn: e.target.value })} />
              </Field>
              <Field id={`vs-${vehicleId}-cost`} label={<>Cost<Optional /></>}>
                <div className="flex gap-2">
                  <Input id={`vs-${vehicleId}-cost`} inputMode="decimal" maxLength={12} value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} placeholder="1240.50" />
                  <Select aria-label="Currency" className="w-[5.75rem] shrink-0" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
                    <option>CAD</option>
                    <option>USD</option>
                  </Select>
                </div>
              </Field>
              <Field id={`vs-${vehicleId}-vendor`} label={<>Shop or vendor<Optional /></>}>
                <Input id={`vs-${vehicleId}-vendor`} maxLength={100} value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} placeholder="401 Truck Repair" />
              </Field>
              <Field id={`vs-${vehicleId}-odo`} label={<>Odometer (km)<Optional /></>}>
                <Input id={`vs-${vehicleId}-odo`} inputMode="numeric" maxLength={7} value={f.odometerKm} onChange={(e) => setF({ ...f, odometerKm: e.target.value.replace(/\D/g, "") })} placeholder="412300" />
              </Field>
              <Field id={`vs-${vehicleId}-note`} label={<>Note<Optional /></>}>
                <Input id={`vs-${vehicleId}-note`} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
              </Field>
              <Field id={`vs-${vehicleId}-file`} label={<>{editing?.hasFile ? "New invoice or receipt file" : "Invoice or receipt"}<Optional /></>} className="sm:col-span-2">
                <FileDrop id={`vs-${vehicleId}-file`} value={file} onChange={setFile} accept={DOCUMENT_ACCEPT} disabled={busy} />
              </Field>
            </div>
            {error && (
              <p role="alert" className="m-0 text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-3">
              {editing?.hasFile && <span className="text-xs text-muted-foreground">{file ? "The new file replaces the old one." : "Leave the file empty to keep the current one."}</span>}
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                {editing ? <><Save /> Save changes</> : <><Plus /> Save record</>}
              </Button>
            </div>
          </form>
        )}
        {!open && error && list && (
          <p role="alert" className="m-0 text-sm text-danger">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
