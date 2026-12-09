import { contextHasModule, contextHasPermission, isLoadEnded } from "@rio-gps/core";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/app/page-header";
import { AppError } from "@/lib/errors";
import { getLoad } from "@/lib/loads";
import { requireTenantPage } from "@/lib/request-context";
import { inviteTextsEnabled } from "@/lib/sms";
import { listVehicles } from "@/lib/vehicles";
import { LoadForm } from "../../load-form";
import { CompanyDocumentsCard } from "../company-documents";
import { EditLoadPage } from "./edit-load-page";

export const dynamic = "force-dynamic";

/** The organization's vehicles with a tracker, for "track with one of our vehicles". */
async function loadVehicleOptions(organizationId: string) {
  return (await listVehicles(organizationId)).filter((v) => v.devices.length > 0).map((v) => ({ id: v.id, name: v.name }));
}
export const metadata = { title: "Edit load · RIO GPS" };

export default async function EditLoadRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const full = (await searchParams).full === "1";
  const rc = await requireTenantPage(`/loads/${id}/edit`);
  if (!contextHasPermission(rc.ctx, "loads.write")) redirect(`/loads/${id}`);
  const load = await getLoad(rc.ctx.organizationId, id).catch((err) => {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  });
  if (isLoadEnded(load.status)) redirect(`/loads/${id}`);
  // Same compact form as the Edit load popup; the long form (arrival areas, stop names) is "All fields".
  if (!full)
    return (
      <>
        <PageHeader title={`Edit load ${load.reference}`} breadcrumbs={[{ label: "Loads", href: "/loads" }, { label: load.reference, href: `/loads/${id}` }, { label: "Edit" }]} />
        <EditLoadPage load={load} />
      </>
    );
  return (
    <>
      <PageHeader title={`Edit load ${load.reference}`} breadcrumbs={[{ label: "Loads", href: "/loads" }, { label: load.reference, href: `/loads/${id}` }, { label: "Edit" }]} />
      {/* The form on the left; the office's own files for this load beside it (under it on small screens). */}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <LoadForm initial={load} smsAvailable={inviteTextsEnabled()} fleet={contextHasModule(rc.ctx, "gps")} vehicles={contextHasModule(rc.ctx, "gps") ? await loadVehicleOptions(rc.ctx.organizationId) : []} />
        <div className="xl:sticky xl:top-4">
          <CompanyDocumentsCard loadId={id} canWrite />
        </div>
      </div>
    </>
  );
}
