"use client";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** A new version went live while this page was open: the piece it asked for is gone. */
export function isStaleBuild(error: Error | null | undefined): boolean {
  if (!error) return false;
  return error.name === "ChunkLoadError" || /Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(error.message ?? "");
}

const RELOAD_KEY = "rio:crash-reload";

/** Tell the server what broke (message, place, browser), so a crash on a customer's screen can be found and fixed. */
export function reportCrash(error: Error & { digest?: string }, where: string) {
  try {
    const body = JSON.stringify({
      message: String(error?.message ?? error).slice(0, 500),
      name: String(error?.name ?? "Error").slice(0, 80),
      stack: String(error?.stack ?? "").slice(0, 4000),
      digest: error?.digest ?? null,
      where,
      url: location.pathname + location.search
    });
    void fetch("/api/client-errors", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch {
    // Reporting must never be the thing that fails.
  }
}

/**
 * What a page shows when it crashes, instead of a blank screen. After a deploy the page reloads
 * itself once (the new version has what it needs); any other error offers Try again and Reload.
 */
export function CrashScreen({ error, reset, where }: { error: Error & { digest?: string }; reset?: () => void; where: string }) {
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    reportCrash(error, where);
    if (isStaleBuild(error)) {
      let last = 0;
      try {
        last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      } catch {
        // Private mode: no storage, so no reload guard either; still reload once below.
      }
      // At most once a minute, so a real outage can't reload forever.
      if (Date.now() - last > 60_000) {
        try {
          sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
        } catch {
          // As above.
        }
        setReloading(true);
        location.reload();
      }
    }
  }, [error, where]);

  const stale = isStaleBuild(error);
  return (
    <main role="alert" className="grid min-h-[60dvh] place-items-center p-6 text-foreground">
      <div className="grid max-w-md justify-items-center gap-3 rounded-2xl border border-border bg-background p-6 text-center shadow-card">
        <span aria-hidden="true" className="grid size-12 place-items-center rounded-2xl bg-warning-soft text-warning">
          <TriangleAlert className="size-6" />
        </span>
        <h1 className="m-0 text-xl font-bold tracking-tight text-navy dark:text-foreground">{stale ? "RIO GPS was just updated" : "This page hit a problem"}</h1>
        <p className="m-0 text-sm text-muted-foreground">
          {reloading ? "Loading the new version…" : stale ? "Reload to get the new version. Nothing you saved is lost." : "Nothing you saved is lost. Try again, or reload the page. We've been told about it."}
        </p>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {reset && !stale && (
            <Button type="button" onClick={reset}>
              <RotateCcw aria-hidden="true" /> Try again
            </Button>
          )}
          <Button type="button" variant={reset && !stale ? "secondary" : "primary"} onClick={() => location.reload()}>
            Reload page
          </Button>
        </div>
        {error.digest && <p className="m-0 text-2xs text-muted-foreground">Ref {error.digest}</p>}
      </div>
    </main>
  );
}
