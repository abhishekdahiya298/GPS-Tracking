"use client";
import { DELETE_REASONS, removedByText, trashBody, trashLeftText, trashThing, trashTitle, trashToast, UNDO_MS, type DeleteReason, type TrashThing } from "@rio-gps/core/document-trash";
import { ChevronDown, Download, Eye, FileText, MoreHorizontal, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { TrashItemDto } from "@/lib/document-trash";

/**
 * Safe document removal, the same on every page (load paperwork, driver and vehicle documents,
 * service records): no one-click trash icon. Each file has a "⋯" menu (View, Download, Move to
 * trash); moving asks first with a preview, then a toast offers Undo; "Recently deleted" keeps
 * files 30 days with Restore. Rules and words: @rio-gps/core/document-trash.
 */

const isPicture = (contentType: string | null | undefined) => !!contentType?.startsWith("image/") && contentType !== "image/heic";

/** A small picture of the file: the photo itself, or a file icon for PDFs and iPhone photos. */
export function FilePreview({ href, contentType, className, label }: { href?: string | null; contentType: string | null | undefined; className?: string; label?: string }) {
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-muted/50 text-muted-foreground", className)}>
      {href && isPicture(contentType) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={href} alt={label ?? ""} loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span className="grid place-items-center gap-0.5 text-2xs font-semibold">
          <FileText className="size-5" aria-hidden="true" />
          {contentType === "application/pdf" ? "PDF" : contentType ? "Photo" : "No file"}
        </span>
      )}
    </span>
  );
}

/** "⋯" on a file: View, Download, and (for those allowed) Move to trash. */
export function FileMenu({ title, viewHref, downloadHref, onEdit, onTrash, className, triggerClassName }: { title: string; viewHref?: string; downloadHref?: string; /** "Edit details" (name, dates, the file). */ onEdit?: () => void; onTrash?: () => void; className?: string; triggerClassName?: string }) {
  if (!viewHref && !downloadHref && !onEdit && !onTrash) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={`More for ${title}`} title="More" className={triggerClassName}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn("min-w-44", className)}>
        {viewHref && (
          <DropdownMenuItem asChild>
            <a href={viewHref} target="_blank" rel="noreferrer">
              <Eye aria-hidden="true" /> View
            </a>
          </DropdownMenuItem>
        )}
        {downloadHref && (
          <DropdownMenuItem asChild>
            <a href={downloadHref}>
              <Download aria-hidden="true" /> Download
            </a>
          </DropdownMenuItem>
        )}
        {onEdit && (
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil aria-hidden="true" /> Edit details
          </DropdownMenuItem>
        )}
        {onTrash && (
          <>
            {(viewHref || downloadHref || onEdit) && <DropdownMenuSeparator />}
            <DropdownMenuItem destructive onSelect={onTrash}>
              <Trash2 aria-hidden="true" /> Move to trash
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface TrashTarget {
  /** "Seal photo", "Insurance". */
  label: string;
  contentType: string | null;
  /** Shown in the preview (photos); left out for records without a file. */
  previewHref?: string | null;
  /** "Sent by Maria" / "Added by the team". */
  by?: string | null;
  /** When it was sent or added (ISO). */
  at?: string | null;
  /** Override the word: "record" for a service record. */
  thing?: TrashThing;
}

/** "Move this photo to trash?" with a preview, who sent it, when, and optional reason chips. */
export function TrashDialog({ target, onOpenChange, onConfirm }: { target: TrashTarget | null; onOpenChange: (open: boolean) => void; onConfirm: (reason: DeleteReason | null) => Promise<unknown> }) {
  const t = useTime();
  const [reason, setReason] = useState<DeleteReason | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setReason(null), [target]);
  const thing = target?.thing ?? trashThing(target?.contentType);
  return (
    <Dialog open={!!target} onOpenChange={(o) => !busy && onOpenChange(o)}>
      {target && (
        <DialogContent title={trashTitle(thing)} description={trashBody(thing)} size="sm" role="alertdialog">
          <div className="grid gap-4">
            <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-2.5">
              <FilePreview href={target.previewHref} contentType={target.contentType} className="size-20" label={target.label} />
              <div className="grid min-w-0 gap-0.5">
                <b className="truncate text-sm">{target.label}</b>
                {target.by && <span className="truncate text-xs text-muted-foreground">{target.by}</span>}
                {target.at && <span className="text-xs text-muted-foreground">{t.dateTime(target.at)}</span>}
              </div>
            </div>
            <fieldset className="m-0 grid gap-2 border-0 p-0">
              <legend className="mb-2 p-0 text-xs font-semibold text-muted-foreground">Why? (optional)</legend>
              <div className="flex flex-wrap gap-1.5">
                {DELETE_REASONS.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    aria-pressed={reason === r.key}
                    onClick={() => setReason((x) => (x === r.key ? null : r.key))}
                    className={cn(
                      "h-8 cursor-pointer rounded-full border px-3 text-xs font-semibold transition-colors",
                      reason === r.key ? "border-primary bg-primary-soft text-primary" : "border-border bg-background text-foreground hover:bg-muted"
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm(reason);
                  onOpenChange(false);
                } catch (e) {
                  toast.error(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Trash2 aria-hidden="true" /> Move to trash
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

/** "Seal photo moved to trash" with Undo for 10 seconds. */
export function undoToast(label: string, undo: () => Promise<unknown>) {
  toast.success(trashToast(label), {
    duration: UNDO_MS,
    action: {
      label: "Undo",
      onClick: () => {
        undo().then(
          () => toast.success(`${label} restored`),
          (e) => toast.error(errorMessage(e))
        );
      }
    }
  });
}

/** The trash list from a GET …/trash route; null url = not allowed (no request). */
export function useTrash(url: string | null) {
  const [items, setItems] = useState<TrashItemDto[]>([]);
  const reload = useCallback(() => {
    if (!url) return;
    api<{ items: TrashItemDto[] }>(url)
      .then((r) => setItems(r.items))
      .catch(() => undefined);
  }, [url]);
  useEffect(() => reload(), [reload]);
  return useMemo(() => ({ items, reload }), [items, reload]);
}

/**
 * "Recently deleted (2)": collapsed by default; each file with who removed it, why, when, how
 * long it stays, and Restore. Nothing shows when the trash is empty.
 */
export function RecentlyDeleted({ items, previewHref, onRestore, className, note }: { items: TrashItemDto[]; previewHref?: (item: TrashItemDto) => string | null; onRestore: (item: TrashItemDto) => Promise<unknown>; className?: string; note?: ReactNode }) {
  const t = useTime();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <section className={cn("rounded-xl border border-border", className)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full cursor-pointer items-center gap-2 rounded-xl border-0 bg-transparent px-3 py-2.5 text-left text-sm font-semibold text-foreground hover:bg-muted/50">
        <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
        Recently deleted ({items.length})
        <span className="text-xs font-normal text-muted-foreground">Kept 30 days</span>
        <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && (
        <div className="grid gap-2 border-t border-border p-2">
          {note && <p className="m-0 px-1 text-xs text-muted-foreground">{note}</p>}
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-muted/30 px-2.5 py-2">
                <FilePreview href={previewHref?.(item)} contentType={item.contentType} className="size-10 opacity-80" />
                <div className="grid min-w-0 flex-1 basis-40 gap-0.5">
                  <b className="truncate text-sm">{item.label}</b>
                  <span className="truncate text-xs text-muted-foreground">
                    {removedByText(item.by, item.reason)} · {t.dateTime(item.deletedAt)}
                  </span>
                  <span className="text-2xs text-muted-foreground">{trashLeftText(item.deletedAt)}</span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === item.id}
                  onClick={async () => {
                    setBusy(item.id);
                    try {
                      await onRestore(item);
                      toast.success(`${item.label} restored`);
                    } catch (e) {
                      toast.error(errorMessage(e));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  <RotateCcw aria-hidden="true" /> Restore
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
