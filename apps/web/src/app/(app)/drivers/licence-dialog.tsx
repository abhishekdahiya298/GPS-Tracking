"use client";
import { IdCard, Pencil } from "lucide-react";
import Link from "next/link";
import { useNow, useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import type { DriverRow } from "@/lib/drivers";
import { DriverDocsCard } from "./[id]/driver-docs-card";

/** Days until the licence expires (negative once expired), from a yyyy-mm-dd date. */
export function licenseDays(d: string | null, today: string): number | null {
  if (!d) return null;
  // Calendar days between two YYYY-MM-DD keys. `today` is in the company's time zone, so the
  // server (UTC) and the browser agree; parsing "…T23:59:59" as device-local time did not.
  const diff = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(diff) ? diff : null;
}

/**
 * A50 §2: the licence chip on a driver row opens this. Licence status and number on top, then the
 * driver's papers (carriers only), each to view or download, and Add document.
 */
export function LicenceDialog({ driver, docs, canEdit, onEdit, onClose }: { driver: DriverRow; docs: boolean; canEdit: boolean; onEdit: () => void; onClose: () => void }) {
  const t = useTime();
  const now = useNow();
  const days = licenseDays(driver.licenseExpiresOn, t.dayKey(now));
  const when = driver.licenseExpiresOn ? t.date(`${driver.licenseExpiresOn}T12:00:00Z`) : null;
  const tone = days == null ? "muted" : days < 0 ? "danger" : days <= 30 ? "warning" : "success";
  const head = days == null ? (driver.licenseNumber ? "No expiry date on file" : "No licence on file") : days < 0 ? `Licence expired ${when}` : days <= 30 ? `Licence expires in ${days} day${days === 1 ? "" : "s"} · ${when}` : `Licence valid until ${when}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${driver.name} · licence & papers`} description={docs ? "Only your company sees these." : undefined} className="max-w-xl [&>div:last-child]:p-0">
        <div className={cn("mx-5 my-4 flex items-center gap-3 rounded-xl px-4 py-3", tone === "danger" ? "bg-danger-soft" : tone === "warning" ? "bg-warning-soft" : tone === "success" ? "bg-success-soft" : "bg-muted")}>
          <IdCard className={cn("size-5 shrink-0", tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : tone === "success" ? "text-success" : "text-muted-foreground")} aria-hidden="true" />
          <span className="grid min-w-0 flex-1">
            <b className={cn("text-sm", tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-foreground")}>{head}</b>
            <span className="truncate text-xs text-foreground/75">{driver.licenseNumber ? `Number ${driver.licenseNumber}` : "No licence number yet"}</span>
          </span>
          {canEdit && (
            <Button size="sm" variant="secondary" onClick={onEdit}>
              <Pencil /> Edit licence
            </Button>
          )}
        </div>
        {docs && <DriverDocsCard plain driverId={driver.id} driverName={driver.name} canWrite={canEdit} />}
        <div className="flex items-center justify-between gap-2 border-t border-border bg-canvas/40 px-5 py-3">
          <Link href={`/drivers/${driver.id}`} className="text-ui font-semibold text-primary no-underline hover:underline">
            Open driver profile
          </Link>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
