"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { LoadDetailDto } from "@/lib/loads";

/**
 * Edit details of a finished load (v3.1): load number, customer, carrier, pickup and delivery
 * numbers, notes. Its stops, times, driver and truck are the record of the trip and stay as they
 * happened (core ENDED_LOAD_EDITABLE); every change goes on the load's timeline.
 */
export function EndedLoadDialog({ load, broker, onClose, onSaved }: { load: LoadDetailDto; broker: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ reference: load.reference, customerName: load.customerName ?? "", carrierName: load.carrierName ?? "", pickupNumber: load.pickupNumber ?? "", deliveryNumber: load.deliveryNumber ?? "", notes: load.notes ?? "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  async function save() {
    const patch: Record<string, unknown> = { version: load.version };
    const was = { reference: load.reference, customerName: load.customerName ?? "", carrierName: load.carrierName ?? "", pickupNumber: load.pickupNumber ?? "", deliveryNumber: load.deliveryNumber ?? "", notes: load.notes ?? "" };
    for (const k of Object.keys(f) as (keyof typeof f)[]) if (f[k].trim() !== was[k]) patch[k] = k === "reference" ? f[k].trim() : f[k].trim() || null;
    if (Object.keys(patch).length === 1) return onClose();
    if (!f.reference.trim()) return toast.error("Enter a load number.");
    setBusy(true);
    try {
      await api(`/api/loads/${load.id}`, { method: "PATCH", json: patch });
      toast.success(`Load ${f.reference.trim()} saved.`);
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const field = (id: keyof typeof f, label: string, placeholder?: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`ended-${id}`}>{label}</Label>
      <Input id={`ended-${id}`} value={f[id]} onChange={set(id)} placeholder={placeholder} maxLength={id === "reference" || id.endsWith("Number") ? 40 : 120} />
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Edit details · ${load.reference}`} description={`This load is ${load.status === "delivered" ? "delivered" : "cancelled"}. Its stops, times, driver and truck stay as they happened. Changes are kept in the load's timeline; the driver is not notified.`}>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("reference", "Load #")}
          {field("customerName", "Customer", "Who the load is for")}
          {broker ? field("carrierName", "Carrier", "Company that hauled it") : null}
          {field("pickupNumber", "Pickup #", "PO, pickup #")}
          {field("deliveryNumber", "Delivery #", "Delivery #, appt #")}
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ended-notes">Notes</Label>
            <textarea id="ended-notes" value={f.notes} onChange={set("notes")} maxLength={1000} rows={3} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} loading={busy}>Save changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
