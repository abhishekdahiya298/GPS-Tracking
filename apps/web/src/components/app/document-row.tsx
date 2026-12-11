"use client";
import { documentExpiry, documentExpiryText, type DocumentExpiryState } from "@rio-gps/core/renewals";
import { CalendarCheck, CalendarClock, CalendarX, Download, Eye, FileText, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { useTime } from "@/components/app/time-context";
import { IconButton } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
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

/** One icon action with a tooltip; its name is read out by screen readers. */
function Action({ label, href, download, danger, disabled, onClick, children }: { label: string; href?: string; download?: boolean; danger?: boolean; disabled?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <Tooltip content={label}>
      {href ? (
        <IconButton asChild label={label} size="icon-sm" variant="ghost">
          <a href={href} {...(download ? {} : { target: "_blank", rel: "noreferrer" })}>
            {children}
          </a>
        </IconButton>
      ) : (
        <IconButton label={label} size="icon-sm" variant="ghost" className={cn(danger && "text-danger hover:bg-danger-soft")} disabled={disabled} onClick={onClick}>
          {children}
        </IconButton>
      )}
    </Tooltip>
  );
}

/**
 * One kept document (vehicle paperwork, driver documents, company documents on a load): a file
 * icon or photo, its name, "type · details", the expiry pill, and the same three actions
 * everywhere: View, Download, Remove (asks first).
 */
export function DocumentRow({
  title,
  meta,
  expiresOn,
  viewHref,
  downloadHref,
  thumbnail,
  extra,
  onRemove,
  removeDescription = "The file is deleted from RIO GPS. Download it first if you still need it.",
  busy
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
  /** Controls between the text and the actions (e.g. "In packet" switch). */
  extra?: ReactNode;
  /** Omit when the person can't remove files. Rejects to keep the confirmation open. */
  onRemove?: () => Promise<unknown>;
  removeDescription?: ReactNode;
  busy?: boolean;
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
        <b className="truncate text-sm font-semibold" title={title}>
          {title}
        </b>
        {(meta || expiresOn) && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {meta && <span className="min-w-0 truncate">{meta}</span>}
            {expiresOn && <ExpiryPill expiresOn={expiresOn} />}
          </span>
        )}
      </div>
      {extra}
      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        {viewHref && (
          <Action label={`View ${title}`} href={viewHref}>
            <Eye aria-hidden="true" />
          </Action>
        )}
        {downloadHref && (
          <Action label={`Download ${title}`} href={downloadHref} download>
            <Download aria-hidden="true" />
          </Action>
        )}
        {onRemove && (
          <Action label={`Remove ${title}`} danger disabled={busy} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden="true" />
          </Action>
        )}
      </span>
      {onRemove && confirming && (
        <ConfirmDialog open title={`Remove ${title}?`} description={removeDescription} confirmLabel="Remove" destructive onOpenChange={setConfirming} onConfirm={onRemove} />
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
