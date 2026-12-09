"use client";
import { DateField } from "@/components/app/date-field";
import { DialogOverlay } from "@/components/ui/dialog";
import { Download, Eye, FileText, Image as ImageIcon, MoreHorizontal, Plus, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import * as D from "@radix-ui/react-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { DRIVER_DOC_KINDS, DRIVER_DOC_LABEL, type DriverDocKind } from "@/lib/driver-document-kinds";
import type { DriverDocumentDto } from "@/lib/driver-documents";

const size = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/**
 * The hired driver's own paperwork the carrier keeps on file (licence, medical card, contract...).
 * Add, view, download and remove; only the driver's company sees it.
 */
export function DriverDocsCard({ driverId, driverName, canWrite, plain = false }: { driverId: string; driverName: string; canWrite: boolean; /** Inside a popup (licence & documents): no card, a short header. */ plain?: boolean }) {
  const t = useTime();
  const [docs, setDocs] = useState<DriverDocumentDto[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DriverDocumentDto | null>(null);
  const load = useCallback(() => {
    api<{ documents: DriverDocumentDto[] }>(`/api/drivers/${driverId}/documents`)
      .then((r) => setDocs(r.documents))
      .catch(() => setDocs([]));
  }, [driverId]);
  useEffect(load, [load]);
  const base = `/api/drivers/${driverId}/documents`;
  const today = t.dayKey(Date.now());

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
          <span className="block text-xs text-muted-foreground">Licence, medical card, contract and other hire papers. Only your company sees these.</span>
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
        <ul className="m-0 grid list-none gap-0 p-0">
          {docs.map((doc) => {
            const img = doc.contentType.startsWith("image/");
            const expired = doc.expiresOn && doc.expiresOn < today;
            const soon = doc.expiresOn && !expired && doc.expiresOn <= addDaysKey(today, 30);
            return (
              <li key={doc.id} className="flex items-center gap-3 border-b border-border px-5 py-2.5 last:border-b-0">
                <a href={`${base}/${doc.id}`} target="_blank" rel="noreferrer" className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-muted text-muted-foreground" aria-label={`View ${doc.title}`}>
                  {img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`${base}/${doc.id}`} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <FileText className="size-5" aria-hidden="true" />
                  )}
                </a>
                <div className="min-w-0 flex-1">
                  <p className="m-0 flex min-w-0 items-center gap-2 text-sm font-semibold">
                    <span className="truncate">{doc.title}</span>
                    {doc.expiresOn && (
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-2xs font-bold", expired ? "bg-danger-soft text-danger" : soon ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}>
                        {expired ? "Expired" : soon ? "Expires soon" : "Valid"} · {t.date(`${doc.expiresOn}T12:00:00Z`)}
                      </span>
                    )}
                  </p>
                  <p className="m-0 truncate text-xs text-muted-foreground">
                    {DRIVER_DOC_LABEL[doc.kind]} · {img ? "Photo" : "PDF"} · {size(doc.bytes)} · added {t.date(doc.createdAt)}
                  </p>
                </div>
                <Button asChild size="sm" variant="secondary" className="hidden sm:inline-flex">
                  <a href={`${base}/${doc.id}`} target="_blank" rel="noreferrer">
                    <Eye /> View
                  </a>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="secondary" aria-label={`More for ${doc.title}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <a href={`${base}/${doc.id}`} target="_blank" rel="noreferrer">
                        <Eye className="size-4" aria-hidden="true" /> View
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <a href={`${base}/${doc.id}?download=1`}>
                        <Download className="size-4" aria-hidden="true" /> Download
                      </a>
                    </DropdownMenuItem>
                    {canWrite && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem destructive onSelect={() => setRemoving(doc)}>
                          <Trash2 className="size-4" aria-hidden="true" /> Remove
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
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
      {removing && (
        <ConfirmDialog
          open
          title={`Remove ${removing.title}?`}
          description="The file is deleted from RIO GPS. Download it first if you still need it."
          confirmLabel="Remove"
          destructive
          onOpenChange={(o) => !o && setRemoving(null)}
          onConfirm={async () => {
            await api(`${base}/${removing.id}`, { method: "DELETE" });
            toast.success("Document removed");
            setRemoving(null);
            load();
          }}
        />
      )}
    </Shell>
  );
}

function addDaysKey(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function AddDocDialog({ driverId, driverName, onClose, onAdded }: { driverId: string; driverName: string; onClose: () => void; onAdded: () => void }) {
  const [kind, setKind] = useState<DriverDocKind>("licence");
  const [title, setTitle] = useState("");
  const [expires, setExpires] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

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
                <legend className="mb-1 text-ui font-semibold">What is it?</legend>
                <div className="flex flex-wrap gap-1.5">
                  {DRIVER_DOC_KINDS.map((k) => (
                    <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn("h-8 cursor-pointer rounded-full border px-3 text-ui font-semibold", kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:border-primary/50")}>
                      {DRIVER_DOC_LABEL[k]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
                <div className="grid gap-1">
                  <label htmlFor="dd-title" className="text-ui font-semibold">
                    Name <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Input id="dd-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder={DRIVER_DOC_LABEL[kind]} />
                </div>
                <div className="grid gap-1">
                  <label htmlFor="dd-exp" className="text-ui font-semibold">
                    Expires <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <DateField id="dd-exp" title="Expiry date" value={expires} onChange={(e) => setExpires(e.target.value)} />
                </div>
              </div>
              <input ref={input} type="file" accept="image/*,application/pdf" className="sr-only" id="dd-file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <label htmlFor="dd-file" className={cn("flex cursor-pointer items-center gap-3 rounded-xl border-[1.5px] border-dashed px-4 py-3 text-sm", file ? "border-success/50 bg-success-soft/40" : "border-border hover:border-primary/50 hover:bg-primary-soft/30")}>
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground" aria-hidden="true">
                  {file?.type.startsWith("image/") ? <ImageIcon className="size-5" /> : <FileText className="size-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate">{file ? file.name : "Choose a photo or PDF"}</b>
                  <span className="block text-xs text-muted-foreground">{file ? size(file.size) : "JPG, PNG, HEIC or PDF, up to 15 MB"}</span>
                </span>
                <span className="text-ui font-semibold text-primary">{file ? "Change" : "Browse"}</span>
              </label>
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
              <Button type="submit" loading={busy}>
                <Upload /> Add document
              </Button>
            </footer>
          </form>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
