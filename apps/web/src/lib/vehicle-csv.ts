import { csvFile, csvTime, csvZone, statusWord, VEHICLE_STATUS_WORD } from "@rio-gps/core/csv";
import { deviceDisplayName } from "./device-name";
import type { VehicleRow } from "./fleet-list";

/** The Vehicles list as CSV: status words as on screen, "Last seen" in the company's zone (24-hour). */
export function vehiclesCsv(list: VehicleRow[], timeZone: string): string {
  return csvFile(
    ["Vehicle", "Plate", "VIN", "Model", "Status", "Driver", "Tracker", "IMEI", "Last seen", "Time zone"],
    list.map((v) => [
      v.name,
      v.licensePlate,
      v.vin,
      [v.modelYear, v.make, v.model].filter(Boolean).join(" "),
      v.state === "phone" && v.phoneState ? `Driver's phone · ${statusWord(VEHICLE_STATUS_WORD, v.phoneState)}` : statusWord(VEHICLE_STATUS_WORD, v.state),
      v.driver?.name,
      v.device ? deviceDisplayName(v.device.name, v.device.model) : "",
      v.device?.imei,
      csvTime(v.lastSeenAt, timeZone),
      v.lastSeenAt ? csvZone(timeZone, v.lastSeenAt) : ""
    ])
  );
}
