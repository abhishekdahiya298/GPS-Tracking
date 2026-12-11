import { useLocalSearchParams } from "expo-router";
import { ServiceFormScreen } from "@/docs/ServiceFormScreen";

/** Driver app (N7b): add a repair, service or receipt for the truck the driver drives. */
export default function AddTruckService() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  return <ServiceFormScreen side="driver" vehicleId={id} vehicleName={name || "your truck"} />;
}
