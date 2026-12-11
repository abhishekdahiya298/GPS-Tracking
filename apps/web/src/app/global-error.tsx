"use client";
import "./globals.css";
import { CrashScreen } from "@/components/app/crash-screen";

/** Last line: a crash in the root layout itself. It replaces the whole page, so it brings its own html and body. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="bg-canvas text-foreground antialiased">
        <CrashScreen error={error} reset={reset} where="root" />
      </body>
    </html>
  );
}
