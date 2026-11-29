"use client";
import { ArrowUpCircle, Building2, CalendarCheck, CheckCircle2, Hourglass, Inbox, Trophy, Mail, MessageSquare, Phone, UserPlus, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FilterTiles } from "@/components/app/list-kit";
import { LocalTime, RelativeTime } from "@/components/app/local-time";
import { Pagination } from "@/components/app/pagination";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent } from "@/components/ui/dialog";
import { Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { LeadDto } from "@/lib/leads";
import { LEAD_STATUSES, type LeadStatus } from "@/lib/schemas/lead";

const TONE: Record<LeadStatus, "primary" | "success" | "neutral" | "warning" | "info" | "danger"> = { new: "primary", contacted: "info", demo_booked: "warning", trial: "warning", won: "success", lost: "danger", closed: "neutral" };
const LABEL: Record<LeadStatus, string> = { new: "New", contacted: "Contacted", demo_booked: "Demo booked", trial: "Trial", won: "Won", lost: "Lost", closed: "Closed" };
/** Pipeline order for the stage stepper (closed is older data, shown as Lost's neighbour). */
const STAGES: LeadStatus[] = ["new", "contacted", "demo_booked", "trial", "won"];
const SOURCE: Record<string, { label: string; tone: "info" | "warning" | "neutral" }> = {
  website: { label: "Website", tone: "neutral" },
  upgrade: { label: "Upgrade request", tone: "warning" },
  signup: { label: "Sign-up", tone: "info" }
};
type View = "all" | LeadStatus | "upgrade";
const AVATAR = ["#1d4ed8", "#0f766e", "#6d28d9", "#9a3412", "#be185d", "#0369a1", "#15803d"];
const avatar = (name: string) => AVATAR[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0) % AVATAR.length];
const initials = (name: string) => {
  const w = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w[1]?.[0] ?? w[0]?.[1] ?? "")).toUpperCase();
};

/**
 * Leads (C04): pipeline tiles, a searchable table with pages, and a details panel that slides
 * in from the right. Status changes save at once.
 */
export function LeadsView({ leads }: { leads: LeadDto[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<View>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [openId, setOpenId] = useState<string | null>(null);

  const counts = useMemo(
    () => ({
      all: leads.length,
      new: leads.filter((l) => l.status === "new").length,
      contacted: leads.filter((l) => l.status === "contacted").length,
      demo_booked: leads.filter((l) => l.status === "demo_booked").length,
      trial: leads.filter((l) => l.status === "trial").length,
      won: leads.filter((l) => l.status === "won").length,
      lost: leads.filter((l) => l.status === "lost" || l.status === "closed").length,
      closed: 0,
      upgrade: leads.filter((l) => l.source === "upgrade" && !["closed", "won", "lost"].includes(l.status)).length
    }),
    [leads]
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter(
      (l) =>
        (view === "all" || (view === "upgrade" ? l.source === "upgrade" && !["closed", "won", "lost"].includes(l.status) : view === "lost" ? l.status === "lost" || l.status === "closed" : l.status === view)) &&
        (!q || [l.company, l.name, l.email, l.phone ?? "", l.message ?? ""].some((t) => t.toLowerCase().includes(q)))
    );
  }, [leads, view, search]);
  const shown = filtered.slice((page - 1) * pageSize, page * pageSize);
  const open = leads.find((l) => l.id === openId) ?? null;

  const [notes, setNotes] = useState<Record<string, string>>({});
  async function saveNotes(id: string) {
    setBusy(id);
    try {
      await api(`/api/admin/leads/${id}`, { method: "PATCH", json: { notes: notes[id] ?? "" } });
      toast.success("Notes saved");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }
  async function setStatus(id: string, status: LeadStatus) {
    setBusy(id);
    try {
      await api(`/api/admin/leads/${id}`, { method: "PATCH", json: { status } });
      toast.success(`Moved to ${LABEL[status]}`);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (leads.length === 0) {
    return (
      <Card>
        <EmptyState icon={Inbox} title="No requests yet" description="Get pricing requests from the public site, customers’ upgrade requests and new sign-ups appear here, and are emailed to platform admins." />
      </Card>
    );
  }
  return (
    <>
      <FilterTiles<View>
        label="Show leads"
        value={view}
        onChange={(v) => {
          setView(v);
          setPage(1);
        }}
        options={[
          { value: "all", label: "All", count: counts.all, icon: Inbox, color: "#0a2463" },
          { value: "new", label: "New", count: counts.new, icon: MessageSquare, color: "#1d4ed8" },
          { value: "upgrade", label: "Upgrade requests", count: counts.upgrade, icon: ArrowUpCircle, color: "#b45309" },
          { value: "contacted", label: "Contacted", count: counts.contacted, icon: Phone, color: "#0369a1" },
          { value: "demo_booked", label: "Demo booked", count: counts.demo_booked, icon: CalendarCheck, color: "#6d28d9" },
          { value: "trial", label: "Trial", count: counts.trial, icon: Hourglass, color: "#b45309" },
          { value: "won", label: "Won", count: counts.won, icon: Trophy, color: "#15803d" },
          { value: "lost", label: "Lost", count: counts.lost, icon: XCircle, color: "#526079" }
        ]}
      />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search company, contact, email, phone…"
            label="Search leads"
            className="sm:w-80"
          />
          <span className="ml-auto text-xs text-muted-foreground">{filtered.length} shown · newest first</span>
        </div>
        {shown.length === 0 ? (
          <EmptyState icon={Inbox} title="No leads match" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5">Company · contact</th>
                  <th className="px-3 py-2.5">Phone</th>
                  <th className="px-3 py-2.5">Fleet</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Received</th>
                  <th className="px-3 py-2.5">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody className="stagger-in">
                {shown.map((l) => {
                  const src = SOURCE[l.source] ?? { label: l.source, tone: "neutral" as const };
                  return (
                    <tr
                      key={l.id}
                      onClick={() => setOpenId(l.id)}
                      className={cn("cursor-pointer border-t border-border transition-colors hover:bg-primary-soft/30", openId === l.id && "bg-primary-soft/40 shadow-[inset_3px_0_0_var(--color-primary)]")}
                    >
                      <td className="px-4 py-2.5">
                        <span className="flex min-w-0 items-center gap-3">
                          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white" style={{ background: avatar(l.company) }}>
                            {initials(l.company)}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">{l.company}</span>
                            <span className="block truncate text-xs text-muted-foreground">{l.name}</span>
                          </span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">{l.phone ?? <span className="text-muted-foreground">—</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{l.fleetSize ? `${l.fleetSize} vehicles` : "—"}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge tone={src.tone} label={l.planName && l.source !== "website" ? `${src.label} · ${l.planName}` : src.label} />
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge tone={TONE[l.status]} label={LABEL[l.status]} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">
                        <RelativeTime iso={l.createdAt} />
                      </td>
                      <td className="w-0 px-3 py-2.5 text-right">
                        <Button size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), setOpenId(l.id))}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={page}
          pageSize={pageSize}
          total={filtered.length}
          onPageChange={setPage}
          onPageSizeChange={(n) => {
            setPageSize(n);
            setPage(1);
          }}
        />
      </Card>

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        {open && (
          <SheetContent title={open.company} description={`${open.name}${open.country === "CA" ? " · Canada" : open.country === "US" ? " · United States" : ""}`}>
            <div className="grid gap-4 p-4">
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge tone={TONE[open.status]} label={LABEL[open.status]} />
                <StatusBadge tone={(SOURCE[open.source] ?? SOURCE.website!).tone} label={(SOURCE[open.source] ?? SOURCE.website!).label} />
                {open.planName && <StatusBadge tone="info" label={`Plan: ${open.planName}`} />}
              </div>
              <dl className="m-0 grid grid-cols-2 gap-2 text-sm">
                {[
                  ["Email", <a key="e" href={`mailto:${open.email}`} className="inline-flex items-center gap-1 break-all"><Mail className="size-3.5" aria-hidden="true" /> {open.email}</a>],
                  ["Phone", open.phone ? <a key="p" href={`tel:${open.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1"><Phone className="size-3.5" aria-hidden="true" /> {open.phone}</a> : "—"],
                  ["Fleet", open.fleetSize ? `${open.fleetSize} vehicles` : "—"],
                  ["Best way", open.contactWay ?? "—"]
                ].map(([k, v]) => (
                  <div key={k as string} className="rounded-lg border border-border px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="m-0 font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              {open.needs.length > 0 && (
                <div>
                  <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Needs</p>
                  <div className="flex flex-wrap gap-1.5">
                    {open.needs.map((n) => (
                      <StatusBadge key={n} tone="neutral" label={n} />
                    ))}
                  </div>
                </div>
              )}
              {open.message && (
                <div>
                  <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">What they asked</p>
                  <p className="m-0 whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2.5 text-sm">{open.message}</p>
                </div>
              )}
              <p className="m-0 text-xs text-muted-foreground">
                Received <LocalTime iso={open.createdAt} />
              </p>
              <div>
                <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Stage</p>
                <ol className="m-0 grid list-none grid-cols-5 gap-1 p-0" aria-label="Pipeline stage">
                  {STAGES.map((st, i) => {
                    const at = STAGES.indexOf(open.status);
                    const done = at >= 0 && i <= at;
                    return (
                      <li key={st}>
                        <button
                          type="button"
                          disabled={busy === open.id}
                          aria-current={open.status === st ? "step" : undefined}
                          onClick={() => void setStatus(open.id, st)}
                          className={cn("grid w-full cursor-pointer justify-items-center gap-1 rounded-lg border-0 px-1 py-1.5 text-[11px] font-semibold transition-colors", done ? (st === "won" ? "bg-success text-white" : "bg-primary text-primary-foreground") : "bg-muted text-muted-foreground hover:bg-primary-soft")}
                        >
                          <span className="grid size-5 place-items-center rounded-full bg-white/25 text-[10px] tabular-nums">{i + 1}</span>
                          {LABEL[st]}
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <div className="mt-2 flex items-center gap-2">
                  <Select aria-label={`Stage of ${open.company}`} value={open.status} disabled={busy === open.id} onChange={(e) => void setStatus(open.id, e.target.value as LeadStatus)} className="h-9 flex-1">
                    {LEAD_STATUSES.filter((x) => x !== "closed" || open.status === "closed").map((x) => (
                      <option key={x} value={x}>
                        {LABEL[x]}
                      </option>
                    ))}
                  </Select>
                  {open.status !== "lost" && (
                    <Button size="sm" variant="secondary" disabled={busy === open.id} onClick={() => void setStatus(open.id, "lost")}>
                      <XCircle /> Lost
                    </Button>
                  )}
                </div>
              </div>
              <div className="grid gap-1.5">
                <label htmlFor={`notes-${open.id}`} className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  Notes
                </label>
                <Textarea id={`notes-${open.id}`} rows={4} maxLength={4000} value={notes[open.id] ?? open.notes ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [open.id]: e.target.value }))} placeholder="What was said, the next step and when" />
                {notes[open.id] !== undefined && notes[open.id] !== (open.notes ?? "") && (
                  <Button size="sm" className="w-fit" loading={busy === open.id} onClick={() => void saveNotes(open.id)}>
                    Save notes
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {open.organizationId ? (
                  <Button asChild>
                    <Link href={`/admin/customers/${open.organizationId}`}>
                      <Building2 /> Open customer
                    </Link>
                  </Button>
                ) : (
                  <Button asChild>
                    <Link href={`/admin/customers?new=1`}>
                      <UserPlus /> Create customer
                    </Link>
                  </Button>
                )}
                {open.status === "new" && (
                  <Button variant="secondary" loading={busy === open.id} onClick={() => void setStatus(open.id, "contacted")}>
                    <CheckCircle2 /> Mark contacted
                  </Button>
                )}
              </div>
            </div>
          </SheetContent>
        )}
      </Sheet>
    </>
  );
}
