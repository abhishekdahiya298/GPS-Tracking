import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { MilesView } from "@/driver/MilesView";
import { loadsApi } from "@/loads/api";

/** One driver's miles for the office (owner, 2026-12-19): the same periods and day list the driver sees, with the office's changes. */
export default function DriverMilesScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const fetchMiles = useCallback((range: Parameters<typeof loadsApi.driverStatement>[1], days?: [string, string]) => loadsApi.driverStatement(id, range, days), [id]);
  return (
    <>
      <Stack.Screen options={{ title: name ? `${name.split(" ")[0]}’s miles` : "Miles" }} />
      <MilesView fetchMiles={fetchMiles} office />
    </>
  );
}
