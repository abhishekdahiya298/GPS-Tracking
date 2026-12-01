"use client";
import { Cctv, Lock, Send, Truck } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";

/**
 * Cameras (A49), first version: a tile per truck ("No camera yet" until one is connected) and a
 * short form that tells RIO GPS which dash cams the company uses, so we connect the brands
 * customers really have. Nothing here pretends a camera is live.
 */
export function CamerasView({ vehicles }: { vehicles: { id: string; name: string }[] }) {
  const [brand, setBrand] = useState("");
  const [trucks, setTrucks] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!brand.trim()) return setError("Enter the camera brand (the name on the camera or its app).");
    setBusy(true);
    setError(null);
    try {
      await api("/api/upgrade-request", { method: "POST", json: { needs: ["cameras"], contactWay: "phone", trucks: trucks || undefined, message: [`Camera brand: ${brand.trim()}`, notes.trim()].filter(Boolean).join("\n") } });
      setSent(true);
      toast.success("Sent. We'll reply within one working day.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader icon={Cctv} title="Cameras" description={vehicles.length ? `Dash cams on your trucks, next to the live map. 0 of ${vehicles.length} connected.` : "Dash cams on your trucks, next to the live map."} />
      <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-[13.5px] text-warning">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-background/70" aria-hidden="true">
          <Lock className="size-4" />
        </span>
        <span className="min-w-0 text-foreground/85">
          <b className="block text-warning">Cameras are locked for now.</b>
          This feature switches on once your dash cams are connected. Tell us which cameras you use and we&apos;ll set it up with you.
        </span>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-label="Trucks" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {vehicles.length === 0 && (
            <Card className="p-5 text-sm text-muted-foreground sm:col-span-2 xl:col-span-3">Add your trucks in Vehicles first; each one gets a camera tile here.</Card>
          )}
          {vehicles.slice(0, 12).map((v) => (
            <Card key={v.id} className="grid gap-2 p-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary" aria-hidden="true">
                  <Truck className="size-4" />
                </span>
                <b className="min-w-0 flex-1 truncate text-sm">{v.name}</b>
              </div>
              <div className="grid h-28 place-items-center content-center gap-1.5 rounded-lg border-[1.5px] border-dashed border-border bg-muted/40 text-[12.5px] text-muted-foreground">
                <Cctv className="size-5" aria-hidden="true" />
                No camera yet
              </div>
            </Card>
          ))}
          {vehicles.length > 12 && <p className="m-0 text-xs text-muted-foreground sm:col-span-2 xl:col-span-3">And {vehicles.length - 12} more trucks.</p>}
        </section>

        <Card className="p-4">
          {sent ? (
            <div className="grid gap-2 text-sm">
              <b className="text-base text-[#0a2463] dark:text-foreground">Thanks, we have it.</b>
              <p className="m-0 text-muted-foreground">We&apos;ll contact you within one working day to connect your cameras.</p>
              <Button variant="secondary" size="sm" className="justify-self-start" onClick={() => setSent(false)}>
                Send another
              </Button>
            </div>
          ) : (
            <form onSubmit={send} noValidate className="grid gap-3">
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1849c6,#0a2463)] text-white" aria-hidden="true">
                  <Cctv className="size-5" />
                </span>
                <span className="min-w-0">
                  <b className="block text-[15px] text-[#0a2463] dark:text-foreground">Connect your dash cams</b>
                  <span className="block text-[12.5px] text-muted-foreground">Tell us which cameras you use; we connect them to your trucks.</span>
                </span>
              </div>
              <div className="grid gap-1">
                <label htmlFor="cam-brand" className="text-[13px] font-semibold">
                  Camera brand
                </label>
                <Input id="cam-brand" value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={80} placeholder="The name on the camera or its app" aria-invalid={(!!error && !brand.trim()) || undefined} />
              </div>
              <div className="grid gap-1">
                <label htmlFor="cam-trucks" className="text-[13px] font-semibold">
                  Trucks with a camera
                </label>
                <Input id="cam-trucks" type="number" min={1} inputMode="numeric" value={trucks} onChange={(e) => setTrucks(e.target.value)} placeholder={vehicles.length ? String(vehicles.length) : "6"} />
              </div>
              <div className="grid gap-1">
                <label htmlFor="cam-notes" className="text-[13px] font-semibold">
                  Anything else? <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Input id="cam-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="Front and driver-facing cameras" />
              </div>
              {error && (
                <p role="alert" className="m-0 text-[12.5px] text-danger">
                  {error}
                </p>
              )}
              <Button type="submit" loading={busy}>
                <Send /> Send to RIO GPS
              </Button>
              <p className="m-0 text-[11.5px] text-muted-foreground">We reply within one working day.</p>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
