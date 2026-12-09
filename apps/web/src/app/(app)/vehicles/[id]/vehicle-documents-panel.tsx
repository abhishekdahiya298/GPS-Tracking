"use client";
import { DateField } from "@/components/app/date-field";

import { Download, FileText, Upload } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import type { listVehicleDocuments } from "@/lib/vehicle-documents";

type Documents = Awaited<ReturnType<typeof listVehicleDocuments>>;

export function VehicleDocumentsPanel({ vehicleId, canWrite, inDialog = false }: { vehicleId: string; canWrite: boolean; inDialog?: boolean }) {
  const url = `/api/vehicles/${vehicleId}/documents`;
  const [documents, setDocuments] = useState<Documents | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api<{ documents: Documents }>(url).then(r => { if (active) setDocuments(r.documents); })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [url]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method: "POST", body: new FormData(form) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? "Could not upload the file.");
      setDocuments(result.documents);
      form.reset();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(doc: Documents[number]) {
    if (!window.confirm(`Remove “${doc.title}” from this vehicle?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`${url}/${doc.id}`, { method: "DELETE" });
      setDocuments(current => current?.filter(d => d.id !== doc.id) ?? null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id="vehicle-paperwork" className={inDialog ? "border-0 shadow-none" : "my-4"}>
      {!inDialog && <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileText className="size-5 text-primary" /> Vehicle paperwork</CardTitle>
        <p className="m-0 text-sm text-muted-foreground">The assigned driver can open these files in Truck documents.</p>
      </CardHeader>}
      <CardContent className="grid gap-4">
        {error && <p role="alert" className="m-0 text-sm text-danger">{error}</p>}
        {documents?.length ? <ul className="m-0 grid list-none gap-2 p-0">
          {documents.map(doc => (
            <li key={doc.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
              <div className="min-w-0 flex-1">
                <b className="break-words text-sm">{doc.title}</b>
                <div className="text-xs text-muted-foreground">{doc.category}{doc.expiresOn && ` · Expires ${doc.expiresOn}`}</div>
              </div>
              <Button asChild variant="secondary" size="sm"><a href={`${url}/${doc.id}`} target="_blank" rel="noreferrer">View</a></Button>
              <Button asChild variant="secondary" size="sm"><a href={`${url}/${doc.id}?download=1`}><Download /> Download</a></Button>
              {canWrite && <Button variant="secondary" size="sm" disabled={busy} onClick={() => void remove(doc)}>Remove</Button>}
            </li>
          ))}
        </ul> : <p className="m-0 text-sm text-muted-foreground">{documents ? "No documents uploaded yet." : error ? "Documents could not be loaded." : "Loading documents…"}</p>}
        {canWrite && <form onSubmit={upload} className="grid gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-medium">Document type
            <Select name="category">{["Registration", "Insurance", "Inspection", "Permit", "Other"].map(c => <option key={c}>{c}</option>)}</Select>
          </label>
          <label className="grid gap-1 text-sm font-medium">Document name<Input required maxLength={100} name="title" placeholder="2026 registration" /></label>
          <label className="grid gap-1 text-sm font-medium">Expiry date (optional)<DateField name="expiresOn" title="Expiry date" /></label>
          <label className="grid gap-1 text-sm font-medium">PDF or photo, up to 15 MB<Input required name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" /></label>
          <Button type="submit" loading={busy} className="w-fit"><Upload /> Upload document</Button>
        </form>}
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
