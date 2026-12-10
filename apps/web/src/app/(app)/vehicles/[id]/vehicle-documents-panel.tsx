"use client";
import { FileText, Upload } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DateField } from "@/components/app/date-field";
import { DocumentList, DocumentRow, Optional } from "@/components/app/document-row";
import { DOCUMENT_ACCEPT, FileDrop } from "@/components/app/file-drop";
import { Dialog, DialogContent } from "@/components/ui/dialog";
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
  const ready = !!title.trim() && !!file;

  useEffect(() => {
    let active = true;
    api<{ documents: Documents }>(url).then(r => { if (active) setDocuments(r.documents); })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [url]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !file) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("category", category);
      form.set("title", title.trim());
      form.set("expiresOn", expiresOn);
      form.set("file", file);
      const response = await fetch(url, { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? "Could not upload the file.");
      setDocuments(result.documents);
      setTitle("");
      setExpiresOn("");
      setFile(null);
      toast.success("Document uploaded");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(doc: Documents[number]) {
    try {
      await api(`${url}/${doc.id}`, { method: "DELETE" });
      setDocuments(current => current?.filter(d => d.id !== doc.id) ?? null);
      toast.success("Document removed");
    } catch (e) {
      toast.error(errorMessage(e));
      throw e;
    }
  }

  return (
    <Card id="vehicle-paperwork" className={inDialog ? "border-0 shadow-none" : "my-4"}>
      {!inDialog && <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileText className="size-5 text-primary" /> Vehicle paperwork</CardTitle>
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
              onRemove={canWrite ? () => remove(doc) : undefined}
              removeDescription="The file is deleted from RIO GPS and the driver can no longer open it. Download it first if you still need it."
            />
          ))}
        </DocumentList> : <p className="m-0 rounded-lg border border-dashed border-border px-3 py-3 text-center text-sm text-muted-foreground">{documents ? "No documents uploaded yet." : error ? "Documents could not be loaded." : "Loading documents…"}</p>}
        {canWrite && <form onSubmit={upload} noValidate className="grid gap-3 rounded-xl border border-border bg-muted/40 p-3 sm:p-4">
          <h3 className="m-0 text-sm font-semibold">Add a document</h3>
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
              <DateField id={`vd-${vehicleId}-exp`} title="Expiry date" value={expiresOn} onChange={e => setExpiresOn(e.target.value)} />
            </Field>
            <Field id={`vd-${vehicleId}-file`} label="File" required>
              <FileDrop id={`vd-${vehicleId}-file`} value={file} onChange={setFile} accept={ACCEPT} disabled={busy} />
            </Field>
          </div>
          {error && <p role="alert" className="m-0 text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {!ready && <span className="text-xs text-muted-foreground">Add a name and a file to upload.</span>}
            <Button type="submit" loading={busy} disabled={!ready}><Upload /> Upload document</Button>
          </div>
        </form>}
        {!canWrite && error && <p role="alert" className="m-0 text-sm text-danger">{error}</p>}
      </CardContent>
    </Card>
  );
}

export function VehicleDocumentsDialog({ vehicle, canWrite, onClose }: {
  vehicle: { id: string; name: string };
  canWrite: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent size="lg" title={`Vehicle paperwork · ${vehicle.name}`} description="The assigned driver can open these files in Truck documents." className="max-h-[85vh] overflow-auto sm:">
        <VehicleDocumentsPanel vehicleId={vehicle.id} canWrite={canWrite} inDialog />
      </DialogContent>
    </Dialog>
  );
}
