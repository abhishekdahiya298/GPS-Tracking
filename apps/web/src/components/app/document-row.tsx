"use client";
import { documentExpiry, documentExpiryText, type DocumentExpiryState } from "@rio-gps/core/renewals";
import type { DeleteReason } from "@rio-gps/core/document-trash";
import { CalendarCheck, CalendarClock, CalendarX, FileText } from "lucide-react";
import { useState, type ReactNode } from "react";
import { FileMenu, TrashDialog, type TrashTarget } from "@/components/app/document-trash";
import { useTime } from "@/components/app/time-context";
import { cn } from "@/lib/cn";

const EXPIRY_STYLE: Record<DocumentExpiryState, { className: string; icon: typeof CalendarCheck }> = {
  valid: { className: "bg-success-soft text-success", icon: CalendarCheck },
  expiring: { className: "bg-warning-soft text-warning", icon: CalendarClock },
  expired: { className: "bg-danger-soft text-danger", icon: CalendarX }
};

/** "Valid until Dec 2027" / "Expires in 12 days" / "Expired", in the company's zone and date format. */
export function ExpiryPill({ expiresOn, className }: { expiresOn: string; className?: string }) {
  const t = useTime();
  const expiry = documentExpiry(expiresOn, t.dayKey(Date.now()));
  const { className: tone, icon: Icon } = EXPIRY_STYLE[expiry.state];
  const full = t.date(`${expiresOn}T12:00:00Z`);
  return (
    <span title={`${expiry.state === "expired" ? "Expired" : "Expires"} ${full}`} className={cn("inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-2xs font-bold", tone, className)}>
      <Icon className="size-3" aria-hidden="true" />
      {documentExpiryText(expiry, t.month(expiresOn.slice(0, 7)))}
    </span>
  );
}

/**
 * One kept document (vehicle paperwork, driver documents, company documents on a load, service
 * records): a file icon or photo, its name, "type · details", the expiry pill, and a "⋯" menu with
 * View, Download and Move to trash. Moving asks first (preview, who, when, reason) and goes to the
 * 30-day trash: there is no one-click delete.
 */
export function DocumentRow({
  title,
  meta,
  expiresOn,
  viewHref,
  downloadHref,
  thumbnail,
  extra,
  onEdit,
  onRemove,
  trash
}: {
  title: string;
  /** "Registration · PDF · 312 KB": plain words under the title. */
  meta?: ReactNode;
  /** Local day key "YYYY-MM-DD". */
  expiresOn?: string | null;
  /** Left out for a record with no file (a service record without a receipt): no View / Download. */
  viewHref?: string;
  downloadHref?: string;
  /** Image URL for photos; PDFs show a file icon. */
  thumbnail?: string | null;
  /** Controls between the text and the menu (e.g. "In packet" switch). */
  extra?: ReactNode;
  /** "Edit details" in the ⋯ menu; omit when the person can't edit. */
  onEdit?: () => void;
  /** Omit when the person can't move files to the trash (documents.delete). Rejects to keep the dialog open. */
  onRemove?: (reason: DeleteReason | null) => Promise<unknown>;
  /** What the confirmation shows about the file. */
  trash?: Omit<TrashTarget, "label" | "previewHref">;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-background px-3 py-2.5">
      {viewHref ? (
        <a href={viewHref} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true" className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-primary-soft text-primary">
          {thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <FileText className="size-5" />
          )}
        </a>
      ) : (
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          <FileText className="size-5" />
        </span>
      )}
      <div className="grid min-w-0 flex-1 basis-32 gap-0.5">
        {viewHref ? (
          <a href={viewHref} target="_blank" rel="noreferrer" className="truncate text-sm font-semibold text-foreground no-underline hover:underline" title={`View ${title}`}>
            {title}
          </a>
        ) : (
          <b className="truncate text-sm font-semibold" title={title}>
            {title}
          </b>
        )}
        {(meta || expiresOn) && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {meta && <span className="min-w-0 truncate">{meta}</span>}
            {expiresOn && <ExpiryPill expiresOn={expiresOn} />}
          </span>
        )}
      </div>
      {extra}
      <span className="ml-auto flex shrink-0 items-center">
        <FileMenu title={title} viewHref={viewHref} downloadHref={downloadHref} onEdit={onEdit} onTrash={onRemove ? () => setConfirming(true) : undefined} />
      </span>
      {onRemove && (
        <TrashDialog
          target={confirming ? { label: title, contentType: trash?.contentType ?? null, previewHref: thumbnail ?? null, by: trash?.by, at: trash?.at, thing: trash?.thing } : null}
          onOpenChange={setConfirming}
          onConfirm={onRemove}
        />
      )}
    </li>
  );
}

/** The list around DocumentRow items. */
export function DocumentList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("m-0 grid list-none gap-2 p-0", className)}>{children}</ul>;
}

/** "(optional)" after a label: the same muted words on every form. */
export function Optional() {
  return <span className="font-normal text-muted-foreground"> (optional)</span>;
}
