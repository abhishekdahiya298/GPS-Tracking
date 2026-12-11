"use client";
import { CrashScreen } from "@/components/app/crash-screen";

/** A crash in the platform console shows a message with Try again, never a blank page. */
export default function PlatformError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <CrashScreen error={error} reset={reset} where="platform" />;
}
