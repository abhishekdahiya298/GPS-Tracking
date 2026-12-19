import { driver } from "@/driver/api";
import { MilesView } from "@/driver/MilesView";

/** My miles: the driver's own loaded and empty miles by period. */
export default function MyMiles() {
  return <MilesView fetchMiles={driver.miles} />;
}
