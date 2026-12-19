"use client";
import { FileText, Save, Upload, Wrench } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DateField } from "@/components/app/date-field";
import type { DeleteReason } from "@rio-gps/core/document-trash";
import { DocumentList, DocumentRow, Optional } from "@/components/app/document-row";
import { RecentlyDeleted, undoToast, useTrash } from "@/components/app/document-trash";
import { useCan } from "@/components/app/permissions-context";
import { DOCUMENT_ACCEPT, FileDrop } from "@/components/app/file-drop";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { VehicleServicePanel } from "./vehicle-service-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { listVehicleDocuments } from "@/lib/vehicle-documents";

type Documents = Awaited<ReturnType<typeof listVehicleDocuments>>;

const CATEGORIES = ["Registration", "Insurance", "Inspection", "Permit", "Other"] as const;
/** What the vehicle documents route accepts (lib/vehicle-documents.ts): PDF, JPG, PNG, WebP, HEIC/HEIF. */
const ACCEPT = DOCUMENT_ACCEPT;

export function VehicleDocumentsPanel({ vehicleId, canWrite, inDialog = false }: { vehicleId: string; canWrite: boolean; inDialog?: boolean }) {
  const url = `/api/vehicles/${vehicleId}/documents`;
  const [documents, setDocuments] = useState<Documents | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  // Editing a document: the same form, filled in; a new file is optional (it replaces the old one).
  const [editing, setEditing] = useState<Documents[number] | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const ready = !!title.trim() && (!!file || !!editing);
  function startEdit(doc: Documents[number]) {
    setEditing(doc);
    setCategory(doc.category);
    setTitle(doc.title);
    setExpiresOn(doc.expiresOn ?? "");
    setFile(null);
    setError("");
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }
  function stopEdit() {
    setEditing(null);
    setCategory(CATEGORIES[0]);
    setTitle("");
    setExpiresOn("");
    setFile(null);
  }

  useEffect(() => {
    let active = true;
    api<{ documents: Documents }>(url).then(r => { if (active) setDocuments(r.documents); })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [url]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || (!file && !editing)) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("category", category);
      form.set("title", title.trim());
      form.set("expiresOn", expiresOn);
      if (file) form.set("file", file);
      const response = await fetch(editing ? `${url}/${editing.id}` : url, { method: editing ? "PATCH" : "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? (editing ? "Could not save the changes." : "Could not upload the file."));
      setDocuments(result.documents);
      toast.success(editing ? "Document updated" : "Document uploaded");
      stopEdit();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // Removing goes to the 30-day trash (admins and fleet managers); Undo and Recently deleted restore.
  const canDelete = useCan("documents.delete");
  const trash = useTrash(canDelete ? `${url}/trash` : null);
  const reload = () => api<{ documents: Documents }>(url).then(r => setDocuments(r.documents)).catch(() => undefined);
  async function restore(id: string) {
    await api(`${url}/${id}/restore`, { method: "POST" });
    await reload();
    trash.reload();
  }
  async function remove(doc: Documents[number], reason: DeleteReason | null) {
    await api(`${url}/${doc.id}`, { method: "DELETE", json: reason ? { reason } : {} });
    setDocuments(current => current?.filter(d => d.id !== doc.id) ?? null);
    trash.reload();
    undoToast(doc.title, () => restore(doc.id));
  }

  return (
    <Card id="vehicle-paperwork" className={inDialog ? "border-0 shadow-none" : "my-4"}>
      {!inDialog && <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileText className="size-5 text-primary" /> Company documents</CardTitle>
        <p className="m-0 text-sm text-muted-foreground">The assigned driver can open these files in Truck documents.</p>
      </CardHeader>}
      <CardContent className="grid gap-4">
        {documents?.length ? <DocumentList>
          {documents.map(doc => (
            <DocumentRow
              key={doc.id}
              title={doc.title}
              meta={`${doc.category} · ${doc.contentType.startsWith("image/") ? "Photo" : "PDF"}`}
              expiresOn={doc.expiresOn}
              viewHref={`${url}/${doc.id}`}
              downloadHref={`${url}/${doc.id}?download=1`}
              thumbnail={doc.contentType.startsWith("image/") && doc.contentType !== "image/heic" ? `${url}/${doc.id}` : null}
              trash={{ contentType: doc.contentType, by: doc.category, at: String(doc.createdAt), thing: "document" }}
              onEdit={canWrite ? () => startEdit(doc) : undefined}
              onRemove={canDelete ? (reason) => remove(doc, reason) : undefined}
            />
          ))}
        </DocumentList> : <p className="m-0 rounded-lg border border-dashed border-border px-3 py-3 text-center text-sm text-muted-foreground">{documents ? "No documents uploaded yet." : error ? "Documents could not be loaded." : "Loading documents…"}</p>}
        {canDelete && <RecentlyDeleted items={trash.items} previewHref={(item) => `${url}/${item.id}?trash=1`} onRestore={(item) => restore(item.id)} note="The driver can't open these while they're in the trash." />}
        {canWrite && <form ref={formRef} onSubmit={upload} noValidate className={editing ? "grid gap-3 rounded-xl border border-primary/50 bg-primary-soft/40 p-3 sm:p-4" : "grid gap-3 rounded-xl border border-border bg-muted/40 p-3 sm:p-4"}>
          <h3 className="m-0 truncate text-sm font-semibold">{editing ? `Edit · ${editing.title}` : "Add a document"}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id={`vd-${vehicleId}-type`} label="Document type">
              <Select id={`vd-${vehicleId}-type`} value={category} onChange={e => setCategory(e.target.value)}>
                {CATEGORIES.map(c => <option key={c}>{c}</option>)}
              </Select>
            </Field>
            <Field id={`vd-${vehicleId}-title`} label="Document name" required>
              <Input id={`vd-${vehicleId}-title`} required maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder="2026 registration" />
            </Field>
            <Field id={`vd-${vehicleId}-exp`} label={<>Expiry date<Optional /></>}>
              <DateField id={`vd-${vehicleId}-exp`} title="Expiry date" value={expiresOn} yearFirst onChange={e => setExpiresOn(e.target.value)} />
            </Field>
            <Field id={`vd-${vehicleId}-file`} label={editing ? <>New file<Optional /></> : "File"} required={!editing}>
              <FileDrop id={`vd-${vehicleId}-file`} value={file} onChange={setFile} accept={ACCEPT} disabled={busy} />
            </Field>
          </div>
          {error && <p role="alert" className="m-0 text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {editing ? <>
              <span className="text-xs text-muted-foreground">{file ? "The new file replaces the old one." : "Leave the file empty to keep the current one."}</span>
              <Button type="button" variant="secondary" onClick={stopEdit} disabled={busy}>Cancel</Button>
              <Button type="submit" loading={busy} disabled={!ready}><Save /> Save changes</Button>
            </> : <>
              {!ready && <span className="text-xs text-muted-foreground">Add a name and a file to upload.</span>}
              <Button type="submit" loading={busy} disabled={!ready}><Upload /> Upload document</Button>
            </>}
          </div>
        </form>}
        {!canWrite && error && <p role="alert" className="m-0 text-sm text-danger">{error}</p>}
      </CardContent>
    </Card>
  );
}

export type PaperworkTab = "documents" | "invoices";

/**
 * The vehicle table's paperwork button: two tabs, like a load keeps fuel receipts apart from its
 * shipment paperwork. Invoices open first (used far more often than documents). Documents = registration, insurance, permits (the driver can open them);
 * Invoices = repair and service invoices and receipts with their cost (vehicle_service_records).
 */
export function VehicleDocumentsDialog({ vehicle, canWrite, onClose, initialTab = "invoices" }: {
  vehicle: { id: string; name: string };
  canWrite: boolean;
  onClose: () => void;
  initialTab?: PaperworkTab;
}) {
  const [tab, setTab] = useState<PaperworkTab>(initialTab);
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent size="lg" title={`Paperwork · ${vehicle.name}`} description="Documents and invoices are kept apart." className="max-h-[85vh] overflow-auto sm:">
        <Tabs value={tab} onValueChange={v => setTab(v as PaperworkTab)}>
          <TabsList aria-label="Paperwork" className="w-full sm:w-auto">
            <TabsTrigger value="invoices" className="flex-1 sm:flex-none"><Wrench className="size-4" aria-hidden="true" /> Invoices</TabsTrigger>
            <TabsTrigger value="documents" className="flex-1 sm:flex-none"><FileText className="size-4" aria-hidden="true" /> Documents</TabsTrigger>
          </TabsList>
          <TabsContent value="documents" className="mt-2">
            <p className="m-0 px-1 pt-1 text-sm text-muted-foreground">Registration, insurance, permits. The assigned driver can open these in Truck documents.</p>
            <VehicleDocumentsPanel vehicleId={vehicle.id} canWrite={canWrite} inDialog />
          </TabsContent>
          <TabsContent value="invoices" className="mt-2">
            <VehicleServicePanel vehicleId={vehicle.id} canWrite={canWrite} inDialog />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
