import { useLocalSearchParams, useRouter } from "expo-router";
import { SetPassword } from "@/driver/SetPassword";

export { PW_LATER_KEY, PW_LATER_MS, PW_RESET_KEY } from "@/driver/SetPassword";

/** Set or change the driver's password (V6); also "Choose a new password" after Forgot password. */
export default function DriverPassword() {
  const router = useRouter();
  const reset = useLocalSearchParams<{ reset?: string }>().reset === "1";
  return <SetPassword reset={reset} onDone={() => router.back()} />;
}
