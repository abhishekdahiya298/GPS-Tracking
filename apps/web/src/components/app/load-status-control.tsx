"use client";
import { manualStageChoices, type LoadManualStage, type LoadStatus } from "@rio-gps/core/loads";
import { ChevronDown, PackageCheck } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";

/**
 * The status pill of a load on a list ("Heading to pickup", "In transit"…), as a control: for
 * people who can change loads, a click opens a short menu of the stages with the load's own stage
 * ticked, plus "Mark as delivered". Picking one sets it (POST /api/loads/:id/status) and tells the
 * list to refresh. For everyone else, and for loads whose stage can't be set by hand (ended, not
 * accepted yet, core manualStageChoices) or when `plain` is set, it is the same pill as plain text.
 *
 * `className` carries the pill's look (size, colours), `children` its words; both stay the list's own.
 */
export function LoadStatusControl({
  load,
  canWrite,
  plain = false,
  className,
  children,
  onChanged
}: {
  load: { id: string; reference: string; status: LoadStatus };
  canWrite: boolean;
  /** Keep a plain pill whatever the status (e.g. the pill says "Needs a driver", not a stage). */
  plain?: boolean;
  className?: string;
  children: ReactNode;
  /** After a change was saved: refresh the row. */
  onChanged?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const choices = canWrite && !plain ? manualStageChoices(load.status) : [];
  if (!choices.length) return <span className={className}>{children}</span>;

  async function setStage(stage: LoadManualStage) {
    if (stage === load.status) return;
    setBusy(true);
    try {
      await api(`/api/loads/${load.id}/status`, { method: "POST", json: { action: "stage", stage } });
      toast.success(`Load ${load.reference} is now ${choices.find((c) => c.stage === stage)!.label.toLowerCase()}.`);
      onChanged?.();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function delivered() {
    try {
      await api(`/api/loads/${load.id}/status`, { method: "POST", json: { action: "delivered" } });
      toast.success(`Load ${load.reference} marked delivered. Tracking has stopped.`);
      onChanged?.();
    } catch (err) {
      toast.error(errorMessage(err));
      throw err; // keeps the confirmation open
    }
  }

  return (
    // The menu and the confirmation render outside the row; their clicks must not open the row.
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={busy}
            aria-label={`Change status of load ${load.reference}`}
            title="Change status"
            className={cn(className, "cursor-pointer border-0 hover:brightness-95 disabled:cursor-wait disabled:opacity-60 dark:hover:brightness-125")}
          >
            {children}
            <ChevronDown className="-mr-0.5 size-3 shrink-0" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[210px]">
          <DropdownMenuLabel className="text-2xs uppercase tracking-wide text-muted-foreground">Status of {load.reference}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={load.status} onValueChange={(v) => void setStage(v as LoadManualStage)}>
            {choices.map((c) => (
              <DropdownMenuRadioItem key={c.stage} value={c.stage}>
                {c.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setConfirm(true)} className="pl-2.5">
            <PackageCheck aria-hidden="true" /> Mark as delivered
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Mark load ${load.reference} delivered?`}
        description="Tracking stops and the driver's app stops sending locations for this load. This can't be undone."
        confirmLabel="Mark delivered"
        onConfirm={delivered}
      />
    </span>
  );
}
