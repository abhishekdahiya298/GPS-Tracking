"use client";
import { DateField } from "@/components/app/date-field";
import { DialogOverlay } from "@/components/ui/dialog";
import { FileText, Plus, Upload, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as D from "@radix-ui/react-dialog";
import { DocumentList, DocumentRow, Optional } from "@/components/app/document-row";
import { RecentlyDeleted, undoToast, useTrash } from "@/components/app/document-trash";
import { useCan } from "@/components/app/permissions-context";
import { DOCUMENT_ACCEPT, FileDrop, fileSize } from "@/components/app/file-drop";
import { useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { DRIVER_DOC_KINDS, DRIVER_DOC_LABEL, type DriverDocKind } from "@/lib/driver-document-kinds";
import type { DriverDocumentDto } from "@/lib/driver-documents";

/**
 * The hired driver's own paperwork the carrier keeps on file (licence, medical card, contract...).
 * Add, view, download and remove; only the driver's company sees it.
 */
export function DriverDocsCard({ driverId, driverName, canWrite, plain = false }: { driverId: string; driverName: string; canWrite: boolean; /** Inside a popup (licence & documents): no card, a short header. */ plain?: boolean }) {
  const t = useTime();
  const [docs, setDocs] = useState<DriverDocumentDto[] | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    api<{ documents: DriverDocumentDto[] }>(`/api/drivers/${driverId}/documents`)
      .then((r) => setDocs(r.documents))
      .catch(() => setDocs([]));
  }, [driverId]);
  useEffect(load, [load]);
  const base = `/api/drivers/${driverId}/documents`;
  // Removing goes to the 30-day trash (admins and fleet managers); Undo and Recently deleted restore.
  const canDelete = useCan("documents.delete");
  const trash = useTrash(canDelete ? `${base}/trash` : null);
  const restore = async (id: string) => {
    await api(`${base}/${id}/restore`, { method: "POST" });
    load();
    trash.reload();
  };

  const Shell = plain ? "div" : Card;
  return (
    <Shell className="overflow-hidden">
      {plain ? (
        <div className="flex items-center gap-2 border-b border-border px-5 py-2">
          <h3 className="m-0 flex-1 text-2xs font-bold uppercase tracking-wide text-muted-foreground">Documents{docs?.length ? ` · ${docs.length}` : ""}</h3>
          {canWrite && (docs?.length ?? 0) > 0 && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus /> Add document
            </Button>
          )}
        </div>
      ) : (
      <div className="flex items-center gap-2 border-b border-border px-5 py-3">
        <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary" aria-hidden="true">
          <FileText className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <h2 className="m-0 text-base font-semibold">Driver documents</h2>
          <span className="block text-xs text-muted-foreground">Licence, medical card, contract and other hire papers. Only your company sees the ones you add; the driver&apos;s own from the app are shared with each company they work for.</span>
        </span>
        {canWrite && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add document
          </Button>
        )}
      </div>
      )}
      {docs === null ? (
        <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Loading…</p>
      ) : docs.length === 0 ? (
        <div className="grid justify-items-center gap-2 px-5 py-6 text-center">
          <span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground" aria-hidden="true">
            <Upload className="size-5" />
          </span>
          <p className="m-0 text-sm text-muted-foreground">No documents for {driverName} yet.</p>
          {canWrite && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus /> Add the first one
            </Button>
          )}
        </div>
      ) : (
        <DocumentList className="px-5 py-4">
          {docs.map((doc) => {
            const img = doc.contentType.startsWith("image/");
            return (
              <DocumentRow
                key={doc.id}
                title={doc.title}
                meta={`${DRIVER_DOC_LABEL[doc.kind]} · ${img ? "Photo" : "PDF"} · ${fileSize(doc.bytes)} · added ${doc.addedByDriver ? "by the driver " : ""}${t.date(doc.createdAt)}`}
                expiresOn={doc.expiresOn}
                thumbnail={img ? `${base}/${doc.id}` : null}
                viewHref={`${base}/${doc.id}`}
                downloadHref={`${base}/${doc.id}?download=1`}
                trash={{ contentType: doc.contentType, by: doc.addedByDriver ? "Added by the driver" : "Added by your company", at: doc.createdAt, thing: img ? "photo" : "document" }}
                onRemove={
                  // The driver's own documents (added in the app) are theirs to change.
                  canDelete && !doc.shared
                    ? async (reason) => {
                        await api(`${base}/${doc.id}`, { method: "DELETE", json: reason ? { reason } : {} });
                        load();
                        trash.reload();
                        undoToast(doc.title, () => restore(doc.id));
                      }
                    : undefined
                }
              />
            );
          })}
        </DocumentList>
      )}
      {canDelete && trash.items.length > 0 && (
        <div className="px-5 pb-4">
          <RecentlyDeleted items={trash.items} previewHref={(item) => `${base}/${item.id}?trash=1`} onRestore={(item) => restore(item.id)} />
        </div>
      )}
      {adding && (
        <AddDocDialog
          driverId={driverId}
          driverName={driverName}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            load();
          }}
        />
      )}
    </Shell>
  );
}

function AddDocDialog({ driverId, driverName, onClose, onAdded }: { driverId: string; driverName: string; onClose: () => void; onAdded: () => void }) {
  const [kind, setKind] = useState<DriverDocKind>("licence");
  const [title, setTitle] = useState("");
  const [expires, setExpires] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose a photo or PDF.");
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", kind);
      if (title.trim()) form.set("title", title.trim());
      if (expires) form.set("expiresOn", expires);
      const res = await fetch(`/api/drivers/${driverId}/documents`, { method: "POST", body: form });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? "Couldn't add the document. Try again.");
      toast.success("Document added");
      onAdded();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <DialogOverlay />
        <D.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-[480px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-border bg-background shadow-pop focus:outline-none">
          <form onSubmit={save} noValidate>
            <header className="flex items-center gap-3 border-b border-border px-5 py-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white" aria-hidden="true">
                <Upload className="size-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <D.Title className="m-0 text-[17px] font-bold text-navy dark:text-foreground">Add a document</D.Title>
                <p className="m-0 truncate text-xs text-muted-foreground">For {driverName} · only your company sees it</p>
              </div>
              <D.Close aria-label="Close" className="grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-muted">
                <X className="size-4" aria-hidden="true" />
              </D.Close>
            </header>
            <div className="grid gap-3 px-5 py-4">
              <fieldset className="m-0 grid gap-1.5 border-0 p-0">
                <legend className="mb-1 p-0 text-sm font-medium text-foreground">Document type</legend>
                <div className="flex flex-wrap gap-1.5">
                  {DRIVER_DOC_KINDS.map((k) => (
                    <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn("h-8 cursor-pointer rounded-full border px-3 text-ui font-semibold", kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:border-primary/50")}>
                      {DRIVER_DOC_LABEL[k]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="dd-title" label={<>Document name<Optional /></>}>
                  <Input id="dd-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder={DRIVER_DOC_LABEL[kind]} />
                </Field>
                <Field id="dd-exp" label={<>Expiry date<Optional /></>}>
                  <DateField id="dd-exp" title="Expiry date" value={expires} yearFirst onChange={(e) => setExpires(e.target.value)} />
                </Field>
              </div>
              <Field id="dd-file" label="File" required>
                <FileDrop id="dd-file" value={file} onChange={setFile} accept={DOCUMENT_ACCEPT} placeholder="Choose a photo or PDF · up to 15 MB" disabled={busy} />
              </Field>
              {error && (
                <p role="alert" className="m-0 text-ui text-danger">
                  {error}
                </p>
              )}
            </div>
            <footer className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} disabled={!file}>
                <Upload /> Add document
              </Button>
            </footer>
          </form>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
