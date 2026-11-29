import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { lockedPageFor } from "@/lib/plan-gate";
import { requireTenantPage } from "@/lib/request-context";
import { listVehicles } from "@/lib/vehicles";
import { CamerasView } from "./cameras-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cameras · RIO GPS" };

/** Cameras (A49): a tile per truck and a short form telling us which dash cams the company uses. */
export default async function CamerasPage() {
  const rc = await requireTenantPage("/cameras");
  const { ctx } = rc;
  const locked = await lockedPageFor(ctx, "cameras", "Cameras", "Dash cam video next to the map");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "vehicles.read")) redirect("/dashboard");
  const vehicles = await listVehicles(ctx.organizationId);
  return <CamerasView vehicles={vehicles.map((v) => ({ id: v.id, name: v.name }))} />;
}
