"use client";
import { ImageUp, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { errorMessage } from "@/lib/client/api";

const MAX_BYTES = 1024 * 1024;
const MAX_SIDE = 1200;

/**
 * Makes any picture the browser can show (PNG, JPG, WebP) into a PNG or JPG the server accepts:
 * a small PNG or JPG goes as it is; anything else is redrawn no larger than 1200 px a side.
 */
async function prepareLogo(file: File): Promise<Blob> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPG or WebP picture.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That picture can't be read. Try another file."));
      i.src = url;
    });
    const fits = file.type !== "image/webp" && file.size <= MAX_BYTES && img.naturalWidth <= MAX_SIDE && img.naturalHeight <= MAX_SIDE;
    if (fits) return file;
    const scale = Math.min(1, MAX_SIDE / img.naturalWidth, MAX_SIDE / img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const toBlob = (type: string, quality?: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
    // PNG keeps a see-through background; a photo that stays too big goes out as a JPG instead.
    const png = await toBlob("image/png");
    if (png && png.size <= MAX_BYTES) return png;
    const jpg = await toBlob("image/jpeg", 0.9);
    if (jpg && jpg.size <= MAX_BYTES) return jpg;
    throw new Error("That picture is too large. Choose a smaller one.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Settings → Company → Company logo: upload, replace or remove. Shown in the top bar and on invoices. */
export function LogoCard({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(logoUrl);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", await prepareLogo(file), "logo");
      const res = await fetch("/api/organization/logo", { method: "POST", body: fd });
      const body = (await res.json().catch(() => null)) as { logoUrl?: string; error?: { message?: string } } | null;
      if (!res.ok || !body?.logoUrl) throw new Error(body?.error?.message ?? "The logo could not be saved. Try again.");
      setUrl(body.logoUrl);
      toast.success("Logo saved. Your team sees it in the top bar.");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <div>
          <CardTitle>Company logo</CardTitle>
          <CardDescription>Shown to everyone in your company in the top bar, and printed on your invoices.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {(["On white (invoices)", "In the top bar"] as const).map((label, i) => (
            <figure key={label} className="m-0 grid gap-1.5">
              <div className={i === 0 ? "grid h-24 place-items-center rounded-xl border border-border bg-white p-3" : "flex h-24 items-center rounded-xl border border-border bg-background px-4"}>
                {url ? (
                  i === 0 ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a private, signed-in file route
                    <img src={url} alt={`${name} logo`} className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="flex min-w-0 items-center gap-2.5 text-sm text-muted-foreground">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a private, signed-in file route */}
                      <img src={url} alt="" className="h-8 max-w-[120px] shrink-0 rounded-md bg-white object-contain p-0.5 ring-1 ring-border" />
                      <span className="truncate">{name}</span>
                    </span>
                  )
                ) : (
                  <span className={i === 0 ? "text-sm text-slate-500" : "truncate text-sm text-muted-foreground"}>{i === 0 ? "No logo yet" : name}</span>
                )}
              </div>
              <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
            </figure>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button loading={busy} onClick={() => fileRef.current?.click()}>
            <ImageUp aria-hidden="true" /> {url ? "Replace logo" : "Upload logo"}
          </Button>
          {url && (
            <Button variant="ghost" className="text-danger" disabled={busy} onClick={() => setRemoving(true)}>
              <Trash2 aria-hidden="true" /> Remove
            </Button>
          )}
          <span className="text-xs text-muted-foreground">PNG, JPG or WebP. A wide logo on a white or see-through background looks best.</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
        </div>
      </CardContent>
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(false)}
          title="Remove the company logo?"
          description="The top bar goes back to your company name. Invoices you already made keep the logo they were made with."
          confirmLabel="Remove logo"
          destructive
          onConfirm={async () => {
            try {
              const res = await fetch("/api/organization/logo", { method: "DELETE" });
              if (!res.ok) throw new Error("The logo could not be removed. Try again.");
              setUrl(null);
              toast.success("Logo removed");
              router.refresh();
            } catch (e) {
              toast.error(errorMessage(e));
              throw e;
            }
          }}
        />
      )}
    </Card>
  );
}
