"use client";
import type { LoadDetailDto } from "@/lib/loads";

/**
 * INVOICE SLOT. The place on the load page for the load's "Invoice" card (make, send and follow an
 * invoice for this load). It sits under Details in the right-hand column of the page's last row
 * (load-detail.tsx), so a card returned here should be a full `<Card>` like its neighbours.
 *
 * Invoicing is built separately; until it is wired in, this renders nothing and the page lays out
 * without it. `canWrite` is the viewer's loads.write permission.
 */
export function LoadInvoiceSlot(_props: { load: LoadDetailDto; canWrite: boolean }) {
  return null;
}
