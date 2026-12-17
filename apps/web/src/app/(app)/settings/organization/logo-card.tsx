"use client";
import { ImageUp, RefreshCw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { logoContentBox } from "@/lib/company-logo-model";

const MAX_BYTES = 1024 * 1024;
const MAX_SIDE = 1200;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("That picture can't be read. Try another file."));
    i.src = src;
  });
}

/**
 * Makes any picture the browser can show (PNG, JPG, WebP) into a PNG or JPG the server accepts,
 * no larger than 1200 px a side. With `trim`, empty white or see-through borders are cut off
 * first, so a logo drawn on a big page fills the top bar. A small PNG or JPG with nothing to trim
 * goes as it is.
 */
async function prepareLogo(file: File, trim: boolean): Promise<Blob> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPG or WebP picture.");
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    let box = { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
    if (trim) {
      const probe = document.createElement("canvas");
      probe.width = img.naturalWidth;
      probe.height = img.naturalHeight;
      const ctx = probe.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      box = logoContentBox(ctx.getImageData(0, 0, probe.width, probe.height).data, probe.width, probe.height) ?? box;
    }
    const trimmed = box.width !== img.naturalWidth || box.height !== img.naturalHeight;
    const fits = !trimmed && file.type !== "image/webp" && file.size <= MAX_BYTES && img.naturalWidth <= MAX_SIDE && img.naturalHeight <= MAX_SIDE;
    if (fits) return file;
    const scale = Math.min(1, MAX_SIDE / box.width, MAX_SIDE / box.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(box.width * scale));
    canvas.height = Math.max(1, Math.round(box.height * scale));
    canvas.getContext("2d")!.drawImage(img, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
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

/** The logo as the top bar shows it: a white chip next to the company name (light or dark bar). */
function TopBarPreview({ src, name, dark, className }: { src: string | null; name: string; dark?: boolean; className?: string }) {
  return (
    <div className={cn(className ?? "h-14", "flex items-center gap-2.5 rounded-xl border px-4", dark ? "border-white/10 bg-[#0f1b33] text-white/80" : "border-border bg-background text-muted-foreground")}>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview or a private, signed-in file route
        <img src={src} alt="" className="h-8 w-auto max-w-[160px] shrink-0 rounded-md bg-white object-contain p-0.5 ring-1 ring-border" />
      )}
      <span className="min-w-0 truncate text-sm">{name}</span>
    </div>
  );
}

/** The logo as an invoice prints it: top left on white. */
function InvoicePreview({ src, name }: { src: string | null; name: string }) {
  return (
    <div className="flex h-24 items-center justify-between gap-3 overflow-hidden rounded-xl border border-border bg-white px-4 text-slate-500">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview or a private, signed-in file route
        <img src={src} alt={`${name} logo`} className="h-auto max-h-16 w-auto max-w-[55%] object-contain" />
      ) : (
        <span className="text-sm">No logo yet</span>
      )}
      <span className="shrink-0 text-right text-[11px] font-bold uppercase tracking-widest text-slate-400">Invoice</span>
    </div>
  );
}

/** Settings → Company → Company logo: pick, check how it looks, then save. Shown in the top bar and on invoices. */
export function LogoCard({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(logoUrl);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  // The picture being checked before it is saved: the file, its trimmed and untrimmed previews.
  const [picked, setPicked] = useState<{ file: File; trim: boolean; preview: string | null } | null>(null);

  // Rebuild the preview whenever the file or the trim choice changes.
  useEffect(() => {
    if (!picked) return;
    let gone = false;
    let made: string | null = null;
    prepareLogo(picked.file, picked.trim)
      .then((blob) => {
        if (gone) return;
        made = URL.createObjectURL(blob);
        setPicked((p) => (p && p.file === picked.file && p.trim === picked.trim ? { ...p, preview: made } : p));
      })
      .catch((e) => {
        if (gone) return;
        toast.error(errorMessage(e));
        setPicked(null);
      });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [picked?.file, picked?.trim]); // eslint-disable-line react-hooks/exhaustive-deps -- preview is the effect's own output

  async function save() {
    if (!picked) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", await prepareLogo(picked.file, picked.trim), "logo");
      const res = await fetch("/api/organization/logo", { method: "POST", body: fd });
      const body = (await res.json().catch(() => null)) as { logoUrl?: string; error?: { message?: string } } | null;
      if (!res.ok || !body?.logoUrl) throw new Error(body?.error?.message ?? "The logo could not be saved. Try again.");
      setUrl(body.logoUrl);
      setPicked(null);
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
          <figure className="m-0 grid min-w-0 gap-1.5">
            <TopBarPreview src={url} name={name} className="h-24" />
            <figcaption className="text-xs text-muted-foreground">In the top bar</figcaption>
          </figure>
          <figure className="m-0 grid min-w-0 gap-1.5">
            <InvoicePreview src={url} name={name} />
            <figcaption className="text-xs text-muted-foreground">On invoices</figcaption>
          </figure>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy} onClick={() => fileRef.current?.click()}>
            <ImageUp aria-hidden="true" /> {url ? "Replace logo" : "Upload logo"}
          </Button>
          {url && (
            <Button variant="ghost" className="text-danger" disabled={busy} onClick={() => setRemoving(true)}>
              <Trash2 aria-hidden="true" /> Remove
            </Button>
          )}
          <span className="text-xs text-muted-foreground">PNG, JPG or WebP. You see how it looks before it is saved.</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) setPicked({ file: f, trim: true, preview: null });
            }}
          />
        </div>
      </CardContent>

      <Dialog open={Boolean(picked)} onOpenChange={(o) => !o && !busy && setPicked(null)}>
        {picked && (
          <DialogContent size="lg" title="Check your logo" description="This is how your team and your customers will see it.">
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <span className="text-xs font-semibold text-muted-foreground">Top bar</span>
                <div className="grid gap-2 sm:grid-cols-2">
                  <TopBarPreview src={picked.preview} name={name} />
                  <TopBarPreview src={picked.preview} name={name} dark />
                </div>
              </div>
              <div className="grid gap-1.5">
                <span className="text-xs font-semibold text-muted-foreground">Invoice</span>
                <InvoicePreview src={picked.preview} name={name} />
              </div>
              <div className="flex items-center gap-2.5">
                <Switch
                  checked={picked.trim}
                  onCheckedChange={(trim) => setPicked((p) => (p ? { ...p, trim, preview: null } : p))}
                  label="Trim empty space around the logo"
                />
                <span className="text-sm">
                  Trim empty space around the logo <span className="text-muted-foreground">(recommended)</span>
                </span>
              </div>
            </div>
            <DialogFooter>
              <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
                <RefreshCw aria-hidden="true" /> Choose another
              </Button>
              <Button loading={busy} disabled={!picked.preview} onClick={() => void save()}>
                Save logo
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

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
