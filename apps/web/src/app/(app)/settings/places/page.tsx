import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { listPlaces } from "@/lib/load-places";
import { lockedPageFor } from "@/lib/plan-gate";
import { requireTenantPage } from "@/lib/request-context";
import { PlacesView } from "./places-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Places · RIO GPS" };

/** Settings → Places: the company's address book for load stops (shippers, receivers, yards). */
export default async function PlacesPage() {
  const rc = await requireTenantPage("/settings/places");
  const { ctx } = rc;
  const locked = await lockedPageFor(ctx, "loads", "Places", "Save your shippers, receivers and yards once, pick them on every load");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "loads.read")) redirect("/dashboard");
  return <PlacesView places={await listPlaces(ctx.organizationId)} canWrite={contextHasPermission(ctx, "loads.write")} />;
}
