"use client";
import { FileText, Lock, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DocumentList, DocumentRow } from "@/components/app/document-row";
import { useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { inPacketByDefault } from "@rio-gps/core/packet";
import type { DeleteReason } from "@rio-gps/core/document-trash";
import { undoToast } from "@/components/app/document-trash";
import { useCan } from "@/components/app/permissions-context";
import type { LoadDocumentDto, LoadPaperworkDto } from "@/lib/paperwork";

/** Kept in step with OFFICE_DOCUMENT_TYPES in lib/paperwork.ts (that file is server-only). */
const TYPES = [
  { key: "office_rate_con", label: "Rate confirmation" },
  { key: "office_carrier_packet", label: "Carrier packet" },
  { key: "office_invoice", label: "Invoice" },
  { key: "office_other", label: "Other company document" }
] as const;

/**
 * Company documents on a load (rate confirmation, invoice…): for the office only. The driver never
 * sees them. Each file has an "In packet" switch that adds it to the load packet PDF.
 */
export function CompanyDocuments({ loadId, docs, canWrite, onChange, onTrashChange }: { loadId: string; docs: LoadDocumentDto[]; canWrite: boolean; onChange: (pw: LoadPaperworkDto) => void; /** The trash changed (Recently deleted reloads). */ onTrashChange?: () => void }) {
  const t = useTime();
  const canDelete = useCan("documents.delete") && canWrite;
  const fileRef = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<string>(TYPES[0].key);
  const [busy, setBusy] = useState<string | null>(null);
  const url = (d: LoadDocumentDto, download = false) => `/api/loads/${loadId}/documents/${d.id}${download ? "?download=1" : ""}`;

  async function upload(file: File) {
    setBusy("up");
    try {
      const fd = new FormData();
      fd.set("itemKey", type);
      fd.set("file", file);
      const res = await fetch(`/api/loads/${loadId}/documents`, { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? "Upload failed");
      onChange(body);
      toast.success(inPacketByDefault(type) ? "Added to the load packet. Only your team can see it; turn off “In packet” to leave it out." : "Added. Only your team can see it.");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  async function act(d: LoadDocumentDto, init: { method: "PATCH"; json?: unknown }) {
    setBusy(d.id);
    try {
      onChange(await api<LoadPaperworkDto>(`/api/loads/${loadId}/documents/${d.id}`, init));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  /** To the 30-day trash, with Undo on the toast. */
  async function moveToTrash(d: LoadDocumentDto, reason: DeleteReason | null) {
    const label = d.label ?? "Company document";
    onChange(await api<LoadPaperworkDto>(`/api/loads/${loadId}/documents/${d.id}`, { method: "DELETE", json: reason ? { reason } : {} }));
    onTrashChange?.();
    undoToast(label, async () => {
      onChange(await api<LoadPaperworkDto>(`/api/loads/${loadId}/documents/${d.id}/restore`, { method: "POST" }));
      onTrashChange?.();
    });
  }

  return (
    <section className="grid gap-2.5 rounded-xl border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 text-sm font-bold">Company documents</h3>
        <span className="inline-flex h-5 items-center gap-1 rounded-full bg-primary-soft px-2 text-2xs font-semibold text-primary">
          <Lock className="size-3" aria-hidden="true" /> Not shown to the driver
        </span>
      </div>
      <p className="m-0 text-xs text-muted-foreground">Rate confirmation, invoice and other office files. A rate confirmation goes in the load packet you send; use “In packet” to add or leave out any file.</p>
      {docs.length > 0 && (
        <DocumentList className="gap-1.5">
          {docs.map((d) => (
            <DocumentRow
              key={d.id}
              title={d.label ?? d.fileName ?? "Document"}
              meta={`${d.fileName} · ${t.dateTime(d.at)}${d.byName ? ` · ${d.byName}` : ""}`}
              viewHref={url(d)}
              downloadHref={url(d, true)}
              extra={
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Switch checked={d.includeInPacket === true} disabled={!canWrite || busy === d.id} onCheckedChange={(v) => void act(d, { method: "PATCH", json: { includeInPacket: v } })} label={`Include ${d.label} in the load packet`} />
                  In packet
                </span>
              }
              thumbnail={d.contentType.startsWith("image/") && d.contentType !== "image/heic" ? url(d) : null}
              onRemove={canDelete ? (reason) => moveToTrash(d, reason) : undefined}
              trash={{ contentType: d.contentType, by: d.byName ? `Added by ${d.byName}` : null, at: d.at }}
            />
          ))}
        </DocumentList>
      )}
      {!docs.length && <p className="m-0 rounded-lg border border-dashed border-border bg-background px-3 py-3 text-center text-xs text-muted-foreground">No company documents on this load yet.</p>}
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Type of document" value={type} onChange={(e) => setType(e.target.value)} className="h-8 w-auto min-w-44 flex-1 text-ui sm:flex-none">
            {TYPES.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="secondary" loading={busy === "up"} onClick={() => fileRef.current?.click()}>
            <Upload aria-hidden="true" /> Add document
          </Button>
          <span className="text-2xs text-muted-foreground">PDF or photo, up to 15 MB</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/heic,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
        </div>
      )}
    </section>
  );
}

/** The same list as its own card (Edit load page). */
export function CompanyDocumentsCard({ loadId, canWrite }: { loadId: string; canWrite: boolean }) {
  const [pw, setPw] = useState<LoadPaperworkDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<LoadPaperworkDto>(`/api/loads/${loadId}/paperwork`)
      .then((r) => (setPw(r), setError(null)))
      .catch((e) => setError(errorMessage(e)));
  }, [loadId]);
  useEffect(load, [load]);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary">
            <FileText className="size-4" aria-hidden="true" />
          </span>
          Documents
        </CardTitle>
      </CardHeader>
      <CardContent>
        {error && <p className="m-0 text-sm text-danger">{error}</p>}
        {!pw && !error && <Skeleton className="h-28" />}
        {pw && <CompanyDocuments loadId={loadId} docs={pw.office ?? []} canWrite={canWrite} onChange={setPw} />}
      </CardContent>
    </Card>
  );
}
