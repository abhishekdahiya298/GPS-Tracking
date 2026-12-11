import { useLocalSearchParams } from "expo-router";
import { ServiceFormScreen } from "@/docs/ServiceFormScreen";
import { useFleet } from "@/fleet/FleetProvider";

/** Owner app (N6b): add a repair or service to one of the company's vehicles. */
export default function AddVehicleService() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { timeZone } = useFleet();
  return <ServiceFormScreen side="owner" vehicleId={id} vehicleName={name || "the vehicle"} timeZone={timeZone} />;
}
