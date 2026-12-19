"use client";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { packetDocuments, PACKET_PART_META, type PacketPart } from "@rio-gps/core/packet";
import { Bell, Camera, Check, Download, Eye, FileText, Fuel, Mail, Send, TriangleAlert, Upload } from "lucide-react";
import type { DeleteReason } from "@rio-gps/core/document-trash";
import { FileMenu, RecentlyDeleted, TrashDialog, undoToast, useTrash } from "@/components/app/document-trash";
import { useCan } from "@/components/app/permissions-context";
import { useCallback, useEffect, useRef, useState } from "react";
import { RelativeTime } from "@/components/app/local-time";
import { useTime } from "@/components/app/time-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { LoadDocumentDto, LoadPaperworkDto } from "@/lib/paperwork";
import { CompanyDocuments } from "./company-documents";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSingleFlight } from "@/lib/client/single-flight";
import { uploadChoices } from "@/lib/paperwork-upload-model";

/**
 * Load details → Paperwork (A40): what was sent at pickup and delivery, what's missing, the team's
 * upload, and the load packet (one PDF) to preview or email.
 */
export function PaperworkPanel({
  loadId,
  canWrite,
  reference,
  compact = false,
  dialog = false,
  onTimelineChange
}: {
  loadId: string;
  canWrite: boolean;
  reference: string;
  /** A narrow column: one column of cards, two tiles a row. Default (the load page): full width, large thumbnails, the packet beside. */
  compact?: boolean;
  /** Inside the Paperwork dialog: two columns, pickup and delivery side by side, smaller tiles, so the whole dialog and "Send now" fit 1366×768 without scrolling (U-1). */
  dialog?: boolean;
  /** A file went to the trash or came back: the load page reloads its timeline. */
  onTimelineChange?: () => void;
}) {
  const [pw, setPw] = useState<LoadPaperworkDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [addresses, setAddresses] = useState<string | null>(null);
  const recipientText = addresses ?? pw?.packet.recipients.join(", ") ?? "";
  const recipients = [...new Set(recipientText.split(/[,;\s]+/).filter(Boolean).map(e => e.toLowerCase()))];
  const fileRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<string>("");
  // What to send: the whole packet, one stop's paperwork, or files picked one by one.
  const [part, setPart] = useState<PacketPart>("all");
  const [picked, setPicked] = useState<string[]>([]);
  const t = useTime();
  const sending = useSingleFlight();

  const load = useCallback(() => {
    api<LoadPaperworkDto>(`/api/loads/${loadId}/paperwork`)
      .then((r) => (setPw(r), setError(null)))
      .catch((e) => setError(errorMessage(e)));
  }, [loadId]);
  useEffect(() => {
    load();
    const id = setInterval(() => document.visibilityState === "visible" && load(), 30_000);
    return () => clearInterval(id);
  }, [load]);

  async function upload(file: File, itemKey: string) {
    setBusy(`up:${itemKey}`);
    try {
      const fd = new FormData();
      fd.set("itemKey", itemKey);
      fd.set("file", file);
      const res = await fetch(`/api/loads/${loadId}/documents`, { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? "Upload failed");
      setPw(body);
      toast.success("Added to the load");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  // Moving to the trash (documents.delete: admins and fleet managers) asks first; Undo restores.
  const canDelete = useCan("documents.delete") && canWrite;
  const trash = useTrash(canDelete ? `/api/loads/${loadId}/documents/trash` : null);
  const [trashing, setTrashing] = useState<{ doc: LoadDocumentDto; label: string } | null>(null);
  // Many fuel receipts (a long haul): the newest six, then "Show all".
  const [allFuel, setAllFuel] = useState(false);
  const restore = useCallback(async (id: string) => {
    setPw(await api<LoadPaperworkDto>(`/api/loads/${loadId}/documents/${id}/restore`, { method: "POST" }));
    trash.reload();
    onTimelineChange?.();
  }, [loadId, trash, onTimelineChange]);
  async function moveToTrash(d: LoadDocumentDto, label: string, reason: DeleteReason | null) {
    setPw(await api<LoadPaperworkDto>(`/api/loads/${loadId}/documents/${d.id}`, { method: "DELETE", json: reason ? { reason } : {} }));
    trash.reload();
    onTimelineChange?.();
    undoToast(label, () => restore(d.id));
  }
  const sentBy = (d: LoadDocumentDto) => (d.by === "driver" ? `Sent by ${d.byName ?? "the driver"}` : `Added by ${d.byName ?? "your team"}`);
  // Every file on the load that can go in a packet, with its stop, for the choice below.
  const labelOf = (d: LoadDocumentDto) => d.label ?? pw?.items.find((i) => i.key === d.itemKey)?.label ?? "Other document";
  const allDocs = pw ? [...(pw.office ?? []), ...pw.items.flatMap((i) => i.docs), ...pw.other] : [];
  const chosen = packetDocuments(allDocs, part, picked);
  const counts = { all: packetDocuments(allDocs, "all").length, pickup: packetDocuments(allDocs, "pickup").length, delivery: packetDocuments(allDocs, "delivery").length };
  const empty = part !== "all" && chosen.length === 0;
  const packetQuery = (download = false) => {
    const q = new URLSearchParams();
    if (part !== "all") q.set("part", part);
    if (part === "custom") q.set("docs", picked.join(","));
    if (download) q.set("download", "1");
    const s = q.toString();
    return `/api/loads/${loadId}/packet${s ? `?${s}` : ""}`;
  };
  const fileName = `${reference.replace(/[^\w.-]+/g, "-")}-${PACKET_PART_META[part].file}.pdf`;

  async function sendPacket() {
    if (!recipients.length || recipients.length > 11 || recipients.some(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) {
      return toast.error("Enter 1 to 11 valid email addresses, separated by commas.");
    }
    // One send per click: a second click while this one runs is ignored (the server also refuses an identical repeat).
    await sending.run(async () => {
      setBusy("send");
      try {
        const r = await api<{ sentTo: string[]; paperwork: LoadPaperworkDto }>(`/api/loads/${loadId}/packet`, { method: "POST", json: { to: recipients, part, ...(part === "custom" ? { documentIds: picked } : {}) } });
        setPw(r.paperwork);
        toast.success(`${PACKET_PART_META[part].label} sent to ${r.sentTo.join(", ")}`);
      } catch (e) {
        toast.error(errorMessage(e));
      } finally {
        setBusy(null);
      }
    });
  }

  const docUrl = (d: LoadDocumentDto, download = false) => `/api/loads/${loadId}/documents/${d.id}${download ? "?download=1" : ""}`;
  const tile = dialog ? "h-16" : compact ? "h-24" : "h-36";
  const stops = (["pickup", "delivery"] as const).map((s) => ({ s, items: pw?.items.filter((i) => i.stop === s) ?? [] })).filter((x) => x.items.length);

  return (
    <div className={compact ? "grid gap-3" : dialog ? "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]" : "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] 2xl:grid-cols-[minmax(0,1fr)_440px]"}>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center gap-2">
          <CardTitle className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary">
              <FileText className="size-4" aria-hidden="true" />
            </span>
            Paperwork
          </CardTitle>
          {pw && (
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", pw.missing ? "bg-danger-soft text-danger" : "bg-muted text-muted-foreground")}>
              {pw.missing ? `${pw.missing} missing` : `${pw.requiredDone} of ${pw.requiredCount} required in`}
            </span>
          )}
          {canWrite && pw && (
            <span className="ml-auto flex flex-wrap gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="secondary" loading={busy?.startsWith("up:")}>
                    <Upload aria-hidden="true" /> Upload
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="max-h-80 overflow-y-auto">
                  <DropdownMenuLabel>What is this file?</DropdownMenuLabel>
                  {uploadChoices(pw.items).map((c) => (
                    <DropdownMenuItem key={c.key} onSelect={() => (setTarget(c.key), fileRef.current?.click())}>
                      <span className="flex-1">{c.label}</span>
                      {c.hint && <span className="text-xs text-muted-foreground">{c.hint}</span>}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button asChild size="sm" variant="secondary">
                <a href={`/api/loads/${loadId}/packet?download=1`} title="The whole packet. Choose a part in Load packet.">
                  <Download aria-hidden="true" /> Download packet
                </a>
              </Button>
            </span>
          )}
        </CardHeader>
        <CardContent className="grid gap-4">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/heic,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f, target);
            }}
          />
          {error && <p className="m-0 text-sm text-danger">{error}</p>}
          {!pw && !error && <Skeleton className="h-40" />}
          {pw?.fuelReceipts && dialog && !pw.fuelReceipts.length ? (
            <p className="m-0 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <strong className="text-sm text-foreground">Fuel receipts · Carrier only:</strong> none yet. Kept apart from the shipment packet.
            </p>
          ) : pw?.fuelReceipts && (
            <section className="grid gap-2 rounded-xl border border-border bg-muted/40 p-3">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <strong className="text-sm">Fuel receipts ({pw.fuelReceipts.length}) · Carrier only</strong>
                <span className="text-xs text-muted-foreground">Separate from the shipment packet. Newest first.</span>
              </div>
              {!pw.fuelReceipts.length && <span className="text-sm">No fuel receipts yet.</span>}
              {(() => {
                const newest = [...pw.fuelReceipts].sort((a, b) => b.at.localeCompare(a.at));
                const shown = allFuel ? newest : newest.slice(0, 6);
                // By day, so a week of receipts reads like the trip.
                const days: { day: string; docs: typeof shown }[] = [];
                for (const d of shown) {
                  const day = t.date(d.at);
                  const last = days[days.length - 1];
                  if (last && last.day === day) last.docs.push(d);
                  else days.push({ day, docs: [d] });
                }
                return (
                  <>
                    {days.map((g) => (
                      <div key={g.day} className="grid gap-1.5">
                        {days.length > 1 || newest.length > 6 ? <span className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{g.day}</span> : null}
                        <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0 sm:grid-cols-4 2xl:grid-cols-6">
                          {g.docs.map((d) => {
                            const n = newest.length - newest.indexOf(d);
                            return (
                              <li key={d.id} className="group relative min-w-0 overflow-hidden rounded-lg border border-border bg-background">
                                <a href={docUrl(d)} target="_blank" rel="noreferrer" className="block" aria-label={`Open fuel receipt ${n}`}>
                                  {d.contentType.startsWith("image/") && d.contentType !== "image/heic" ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={docUrl(d)} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                                  ) : (
                                    <span className="grid aspect-[4/3] place-items-center bg-muted/50 text-xs font-semibold text-muted-foreground">
                                      <Fuel className="size-5" aria-hidden="true" />
                                    </span>
                                  )}
                                </a>
                                <span className="absolute right-1 top-1">
                                  <FileMenu title={`Fuel receipt ${n}`} viewHref={docUrl(d)} downloadHref={docUrl(d, true)} onTrash={canDelete ? () => setTrashing({ doc: d, label: "Fuel receipt" }) : undefined} triggerClassName="size-7 bg-background/90 shadow-card hover:bg-background" />
                                </span>
                                <span className="block truncate px-1.5 py-1 text-2xs tabular-nums text-muted-foreground">
                                  #{n} · {t.time(d.at)}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                    {newest.length > 6 && (
                      <Button type="button" size="sm" variant="ghost" className="w-fit" onClick={() => setAllFuel((v) => !v)}>
                        {allFuel ? "Show the newest 6" : `Show all ${newest.length} receipts`}
                      </Button>
                    )}
                  </>
                );
              })()}
            </section>
          )}
          {pw && pw.items.length === 0 && <p className="m-0 text-sm text-muted-foreground">No paperwork is asked for this load. Change the list in Settings → Load paperwork.</p>}
          {stops.length > 0 && (
            <div className={dialog ? "grid gap-4 sm:grid-cols-2" : "contents"}>
              {stops.map(({ s, items }) => (
                <section key={s} className="grid content-start gap-2">
                  <h3 className="m-0 flex items-center gap-2 text-sm font-bold">
                    <i className={cn("size-2.5 rounded-full", s === "pickup" ? "bg-stop-pickup" : "bg-stop-delivery")} aria-hidden="true" />
                    {s === "pickup" ? "Pickup" : "Delivery"}
                    <span className="text-xs font-normal text-muted-foreground">
                      {items.filter((i) => i.docs.length).length} of {items.length} in
                    </span>
                  </h3>
                  <ul className={compact ? "m-0 grid list-none grid-cols-2 gap-2.5 p-0" : dialog ? "m-0 grid list-none grid-cols-3 gap-2 p-0" : "m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 2xl:grid-cols-4"}>
                    {items.map((i) => (
                      <li key={i.key} className="grid min-w-0 content-start gap-1.5">
                        {i.docs.length ? (
                          <div className="grid gap-1.5">
                            {i.docs.map((d) => (
                              <div key={d.id} className="group relative overflow-hidden rounded-xl border border-border bg-background transition-shadow hover:shadow-card">
                                <a href={docUrl(d)} target="_blank" rel="noreferrer" className="block" aria-label={`Open ${i.label}`}>
                                  {d.contentType.startsWith("image/") && d.contentType !== "image/heic" ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={docUrl(d)} alt={i.label} loading="lazy" className={cn(tile, "w-full object-cover")} />
                                  ) : (
                                    <span className={cn(tile, "grid place-items-center bg-muted/50 text-xs font-semibold text-muted-foreground")}>
                                      <FileText className="size-6" aria-hidden="true" />
                                      {d.contentType === "application/pdf" ? "PDF" : "Photo"}
                                    </span>
                                  )}
                                </a>
                                <span className="absolute right-1 top-1">
                                  <FileMenu
                                    title={i.label}
                                    viewHref={docUrl(d)}
                                    downloadHref={docUrl(d, true)}
                                    onTrash={canDelete ? () => setTrashing({ doc: d, label: i.label }) : undefined}
                                    triggerClassName="size-7 bg-background/90 shadow-card hover:bg-background"
                                  />
                                </span>
                                <span className="flex items-center gap-1 px-2 py-1 text-2xs text-success">
                                  <Check className="size-3" aria-hidden="true" />
                                  {d.method === "scan" ? "Scanned" : d.method === "camera" ? <Camera className="size-3" aria-hidden="true" /> : null} {t.time(d.at)}
                                  {d.by === "team" && <span className="text-muted-foreground"> · team</span>}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={!canWrite}
                            onClick={() => (setTarget(i.key), fileRef.current?.click())}
                            className={cn(tile, "grid place-items-center rounded-xl border-2 border-dashed text-xs font-semibold transition-colors", i.missing ? "border-danger/50 bg-danger-soft text-danger" : "border-border bg-muted/30 text-muted-foreground", canWrite && "cursor-pointer hover:border-primary/60")}
                          >
                            {i.missing ? "Missing" : i.mode === "required" ? (i.due ? "Missing" : "Required") : "Optional"}
                          </button>
                        )}
                        <b className="truncate text-ui" title={i.label}>{i.label}</b>
                        {i.missing && <span className="text-2xs font-semibold text-danger">Required</span>}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          {pw?.office && <CompanyDocuments loadId={loadId} docs={pw.office} canWrite={canWrite} onChange={setPw} onTrashChange={trash.reload} />}
          {canDelete && (
            <RecentlyDeleted
              items={trash.items}
              previewHref={(item) => `/api/loads/${loadId}/documents/${item.id}?trash=1`}
              onRestore={(item) => restore(item.id)}
              note="Removed files stay here for 30 days. Restore puts them back on the load and in the packet."
            />
          )}
          <TrashDialog
            target={trashing && { label: trashing.label, contentType: trashing.doc.contentType, previewHref: docUrl(trashing.doc), by: sentBy(trashing.doc), at: trashing.doc.at }}
            onOpenChange={(o) => !o && setTrashing(null)}
            onConfirm={(reason) => moveToTrash(trashing!.doc, trashing!.label, reason)}
          />
          {pw && pw.missing > 0 && (
            <p className="m-0 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
              <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden="true" />
              <span>
                <b>{pw.items.filter((i) => i.missing).map((i) => i.label).join(", ")} missing.</b> The driver gets a reminder in the app. You can also upload it yourself if it was emailed to you.
              </span>
            </p>
          )}
        </CardContent>
      </Card>
      <Card className="self-start">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary">
              <Mail className="size-4" aria-hidden="true" />
            </span>
            Load packet
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {pw && (
            <div className="grid gap-1.5">
              <span className="text-xs font-semibold text-muted-foreground">What to send</span>
              <Segmented
                label="What to send"
                size="sm"
                fill
                value={part}
                onChange={setPart}
                options={[
                  { value: "all", label: "Whole" },
                  { value: "pickup", label: `Pickup${counts.pickup ? ` · ${counts.pickup}` : ""}`, disabled: !counts.pickup },
                  { value: "delivery", label: `Delivery${counts.delivery ? ` · ${counts.delivery}` : ""}`, disabled: !counts.delivery },
                  { value: "custom", label: "Choose", disabled: !allDocs.length }
                ]}
              />
              {part === "custom" && (
                <fieldset className="m-0 grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-border p-2">
                  <legend className="sr-only">Files to send</legend>
                  {allDocs.map((d) => (
                    <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-xs hover:bg-muted/50">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={picked.includes(d.id)}
                        onChange={(e) => setPicked((p) => (e.target.checked ? [...p, d.id] : p.filter((x) => x !== d.id)))}
                      />
                      <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{labelOf(d)}</span>
                      <span className="shrink-0 text-muted-foreground">{d.stop === "pickup" ? "Pickup" : d.stop === "delivery" ? "Delivery" : "Company"} · {t.time(d.at)}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              <span className="text-xs text-muted-foreground">
                {part === "all"
                  ? "Shipment details, every pickup and delivery document, and company documents marked In packet."
                  : part === "custom"
                    ? `${chosen.length} of ${allDocs.length} file${allDocs.length === 1 ? "" : "s"} chosen, with the shipment details page.`
                    : `Shipment details and the ${part} documents only (${chosen.length}). Company documents are left out.`}
              </span>
            </div>
          )}
          <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-2.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-danger-soft text-danger">
              <FileText className="size-5" aria-hidden="true" />
            </span>
            <span className="grid min-w-0 flex-1">
              <b className="break-all">{fileName}</b>
              <span className="text-xs text-muted-foreground">
                {PACKET_PART_META[part].title} · {part === "all" ? counts.all : chosen.length} document{(part === "all" ? counts.all : chosen.length) === 1 ? "" : "s"}
              </span>
            </span>
            {empty ? (
              <Button size="sm" variant="secondary" disabled>
                <Eye aria-hidden="true" /> Preview
              </Button>
            ) : (
              <Button asChild size="sm" variant="secondary">
                <a href={packetQuery()} target="_blank" rel="noreferrer">
                  <Eye aria-hidden="true" /> Preview
                </a>
              </Button>
            )}
          </div>
          {pw && (
            <div className="grid gap-1 text-xs leading-5 text-muted-foreground">
              <b className="text-foreground">{pw.packet.sendWhen === "manual" ? "Manual sending only" : pw.packet.sendWhen === "complete" ? "Automatic email when paperwork is complete" : "Automatic email on delivery"}</b>
              {pw.packet.sendWhen !== "manual" && !pw.packet.sentAt && (
                <span className="break-all">{pw.packet.recipients.length ? `To ${pw.packet.recipients.join(", ")}` : "No automatic recipients configured."}</span>
              )}
              {pw.fuelReceipts && <span>Fuel receipts are never included.</span>}
            </div>
          )}
          {pw && canWrite && (
            <Label className="grid gap-1.5">
              Send {part === "all" ? "this packet" : PACKET_PART_META[part].label.toLowerCase()} to
              <textarea rows={2} className="w-full resize-y rounded-lg border border-border bg-background p-2 text-sm font-normal text-foreground"
                placeholder="billing@example.com, customer@example.com" value={recipientText}
                onChange={e => setAddresses(e.target.value)} />
              <span className="text-xs font-normal text-muted-foreground">{dialog ? "Only these addresses get it. Separate them with commas." : "Only the addresses above will receive this email. Separate addresses with commas."}</span>
            </Label>
          )}
          {pw?.packet.sentAt ? (
            <p className="m-0 flex items-center gap-1.5 text-success">
              <Check className="size-4" aria-hidden="true" /> Sent <RelativeTime iso={pw.packet.sentAt} />
            </p>
          ) : (
            <p className="m-0 text-xs text-muted-foreground">Not sent yet.</p>
          )}
          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={!pw || !recipients.length || empty} onClick={sendPacket} loading={busy === "send"}>
                <Send aria-hidden="true" /> {part !== "all" ? `Send ${PACKET_PART_META[part].label.toLowerCase()}` : pw?.packet.sentAt ? "Send again" : "Send now"}
              </Button>
              {!empty && (
                <Button asChild variant="secondary">
                  <a href={packetQuery(true)}>
                    <Download aria-hidden="true" /> Download
                  </a>
                </Button>
              )}
              {/* The dialog already says so in the missing-paperwork note on the left. */}
              {pw && pw.missing > 0 && !dialog && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Bell className="size-3.5" aria-hidden="true" /> Driver reminders are sent in the app
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
