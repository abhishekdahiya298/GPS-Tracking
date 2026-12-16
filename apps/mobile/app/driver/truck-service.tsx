import { SERVICE_KINDS, type ServiceKind } from "@rio-gps/core/vehicle-service";
import { useLocalSearchParams } from "expo-router";
import { ServiceFormScreen } from "@/docs/ServiceFormScreen";

/**
 * Driver app (N7b): add a repair, service or receipt for the truck the driver drives. "Add fuel
 * receipt" on a broker's load opens it set to Fuel with the load in the note: the receipt goes to
 * the driver's own carrier with the truck's records, never to the broker.
 */
export default function AddTruckService() {
  const { id, name, kind, title, note } = useLocalSearchParams<{ id: string; name?: string; kind?: string; title?: string; note?: string }>();
  const k = (SERVICE_KINDS as readonly string[]).includes(kind ?? "") ? (kind as ServiceKind) : undefined;
  return <ServiceFormScreen side="driver" vehicleId={id} vehicleName={name || "your truck"} initial={{ ...(k ? { kind: k } : {}), ...(title ? { title } : {}), ...(note ? { note } : {}) }} />;
}
