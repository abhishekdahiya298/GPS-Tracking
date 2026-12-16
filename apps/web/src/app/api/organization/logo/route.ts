import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { companyLogoResponse, removeCompanyLogo, setCompanyLogo } from "@/lib/company-logo";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { requestMeta } from "@/lib/request-meta";
import { readUpload } from "@/lib/upload";

export const dynamic = "force-dynamic";

/** The caller's own company logo (any member; the top bar and the phone app). 404 when there is none. */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    return await companyLogoResponse(ctx.organizationId);
  } catch (err) {
    return errorResponse(err, { route: "organization.logo_get" });
  }
}

/** Sets or replaces the logo: multipart form, field "file", PNG or JPG up to 1 MB. Company admins only. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "organization.manage");
    const { data } = await readUpload(request);
    return NextResponse.json(await setCompanyLogo(ctx, data, requestMeta(request)), { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "organization.logo_set" });
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "organization.manage");
    await removeCompanyLogo(ctx, requestMeta(request));
    return NextResponse.json({ logoUrl: null });
  } catch (err) {
    return errorResponse(err, { route: "organization.logo_remove" });
  }
}
