import { MapPinOff } from "lucide-react";
import Link from "next/link";

export const metadata = { title: "Page not found · RIO GPS" };

/** Any address that doesn't exist (or a record that was deleted): readable in light and dark. */
export default function NotFound() {
  return (
    <main className="grid min-h-[60dvh] place-items-center bg-background p-6 text-foreground">
      <div className="grid max-w-md justify-items-center gap-3 text-center">
        <span aria-hidden="true" className="grid size-14 place-items-center rounded-2xl bg-[linear-gradient(135deg,#1d4fb8,#0a2463)] text-white shadow-card">
          <MapPinOff className="size-7" />
        </span>
        <h1 className="m-0 text-2xl font-bold tracking-tight text-[#0a2463] dark:text-foreground">Page not found</h1>
        <p className="m-0 text-sm text-muted-foreground">This page doesn&apos;t exist, or what it showed was deleted.</p>
        <Link href="/dashboard" className="mt-1 inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground no-underline hover:opacity-90">
          Go to the dashboard
        </Link>
      </div>
    </main>
  );
}
