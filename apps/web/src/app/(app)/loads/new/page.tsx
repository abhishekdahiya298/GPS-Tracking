import { contextHasModule, contextHasPermission } from "@rio-gps/core";
import { LoadAllowanceNotice } from "@/components/app/load-allowance-notice";
import { loadAllowanceNotice } from "@/lib/plans";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";
import { requireTenantPage } from "@/lib/request-context";
import { inviteTextsEnabled } from "@/lib/sms";
import { listVehicles } from "@/lib/vehicles";
import { LoadForm } from "../load-form";
import { NewLoadPage as CompactNewLoad } from "./new-load-page";
import { listDriversPage, DriverListQuery } from "@/lib/drivers";
import type { NewLoadDriver } from "../new-load-dialog";
import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

/** The organization's vehicles with a tracker, for "track with one of our vehicles". */
async function loadVehicleOptions(organizationId: string) {
  return (await listVehicles(organizationId)).filter((v) => v.devices.length > 0).map((v) => ({ id: v.id, name: v.name }));
}
export const metadata = { title: "New load · RIO GPS" };

export default async function NewLoadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const driverId = typeof sp.driver === "string" && /^[0-9a-f-]{36}$/i.test(sp.driver) ? sp.driver : null;
  const rc = await requireTenantPage("/loads/new");
  if (!contextHasPermission(rc.ctx, "loads.write")) redirect("/loads");
  const fleet = contextHasModule(rc.ctx, "gps");
  const [vehicles, allowance] = await Promise.all([fleet ? loadVehicleOptions(rc.ctx.organizationId) : Promise.resolve([]), loadAllowanceNotice(rc.ctx.organizationId)]);
  // "+ New load for Maria" (live map, drivers): the driver is looked up here, in this organization,
  // so no name or phone number travels in the URL.
  const [d] = driverId
    ? await getDb()
        .select({ name: schema.drivers.name, phone: schema.drivers.phone, vehicleId: schema.drivers.vehicleId })
        .from(schema.drivers)
        .where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, rc.ctx.organizationId)))
    : [];
  const prefill = d ? { driverName: d.name, driverPhone: d.phone ?? undefined, vehicleId: d.vehicleId ?? undefined } : undefined;
  const notice = <LoadAllowanceNotice allowance={allowance} planLink={contextHasPermission(rc.ctx, "billing.read")} />;
  // The full form (arrival areas, carrier, any tracker): "Use the full form" on the compact page.
  if (sp.full === "1")
    return (
      <>
        <PageHeader title={d ? `New load for ${d.name}` : "New load"} description="The driver gets the load in the RIO GPS app; tracking starts when they accept and stops when the load is delivered." breadcrumbs={[{ label: "Loads", href: "/loads" }, { label: "New load" }]} />
        <LoadForm prefill={prefill} smsAvailable={inviteTextsEnabled()} vehicles={vehicles} fleet={fleet} notice={notice} />
      </>
    );
  // A50 §6: your own drivers to pick from (carriers); brokers enter the driver's mobile number.
  const own = fleet && contextHasPermission(rc.ctx, "vehicles.read") ? (await listDriversPage(rc.ctx.organizationId, DriverListQuery.parse({ state: "active", pageSize: 100, sort: "driving" }))).items : [];
  const drivers: NewLoadDriver[] = own
    .filter((x) => x.link.state === "active")
    .map((x) => ({
      id: x.id,
      name: x.name,
      phone: x.phone,
      vehicle: x.vehicle ? { id: x.vehicle.id, name: x.vehicle.name } : null,
      hasTracker: Boolean(x.vehicle?.deviceId),
      hasApp: x.app.state !== "no_app" && x.app.state !== "signed_out",
      position: x.where ? { latitude: x.where.latitude, longitude: x.where.longitude } : null,
      status: x.vehicle?.moving ? "driving" : x.load ? `on ${x.load.reference}` : x.request ? `request sent for ${x.request.reference}` : "free now"
    }));
  return (
    <>
      <PageHeader title="New load" breadcrumbs={[{ label: "Loads", href: "/loads" }, { label: "New load" }]} />
      <CompactNewLoad drivers={drivers} initialDriverId={driverId} orgName={rc.orgName} notice={notice} fleet={fleet} />
    </>
  );
}
