import { platformWrite } from "@/lib/admin-route";
import { OrgMapSettingsInput, setOrgMapSettings } from "@/lib/org-map-settings";

export const dynamic = "force-dynamic";

/** A customer's map package, add-ons, caps and add-on prices (platform admins only). */
export const PUT = platformWrite("admin.customers.maps", OrgMapSettingsInput, ({ user, ids, body, meta }) => setOrgMapSettings(user.userId, ids.id!, body, meta), { notFound: "Customer not found" });
