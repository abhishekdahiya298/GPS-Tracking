"use client";
import { CrashScreen } from "@/components/app/crash-screen";

/** A crash inside the signed-in app shows a message with Try again (menu still there), never a blank page. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <CrashScreen error={error} reset={reset} where="app" />;
}
