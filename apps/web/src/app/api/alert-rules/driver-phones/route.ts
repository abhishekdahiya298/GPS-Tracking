import { DEFAULT_DRIVER_ALERT_SETTINGS } from "@rio-gps/core";
import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { DriverAlertSettingsInput, getDriverAlertSettings, saveDriverAlertSettings } from "@/lib/driver-phone-alerts";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

/** GET: the company's driver phone alert choices (and the RIO GPS defaults). */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "alerts.read");
    return NextResponse.json({ settings: await getDriverAlertSettings(ctx.organizationId), defaults: DEFAULT_DRIVER_ALERT_SETTINGS }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "driver_alerts.settings_get" });
  }
}

/** PUT: change them (same people who change alert rules). */
export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "alerts.write");
    const settings = await saveDriverAlertSettings(ctx, parseOrThrow(DriverAlertSettingsInput, await readJson(request)), requestMeta(request));
    return NextResponse.json({ settings });
  } catch (err) {
    return errorResponse(err, { route: "driver_alerts.settings_put" });
  }
}
