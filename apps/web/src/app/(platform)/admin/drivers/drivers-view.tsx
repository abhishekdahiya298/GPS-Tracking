"use client";
import { Ban, MapPin, Package, Smartphone, UserCheck, UserRound, Users, WifiOff } from "lucide-react";
import { useState } from "react";
import { FilterTiles } from "@/components/app/list-kit";
import { Pagination } from "@/components/app/pagination";
import { Sheet, SheetContent } from "@/components/ui/dialog";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { RelativeTime } from "@/components/app/local-time";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { displayPhone } from "@rio-gps/core/phone";
import { cn } from "@/lib/cn";
import type { listPlatformDrivers, PlatformDriverRow } from "@/lib/platform-drivers";
import { placeText, useAddressState } from "@/lib/use-address";
import { DriverAvatar } from "@/app/(app)/drivers/drivers-view";

type Data = Awaited<ReturnType<typeof listPlatformDrivers>>;
const APP: Record<PlatformDriverRow["app"], { label: string; cls: string }> = {
  on: { label: "App on", cls: "bg-success-soft text-success" },
  location_off: { label: "Location off", cls: "bg-danger-soft text-danger" },
  signed_out: { label: "Signed out", cls: "bg-muted text-muted-foreground" },
  not_joined: { label: "Not joined", cls: "bg-warning-soft text-warning" }
};

function Where({ d }: { d: PlatformDriverRow }) {
  const a = useAddressState(d.latitude, d.longitude, false);
  if (d.latitude == null || d.longitude == null) return <span className="text-xs text-muted-foreground">No location shared</span>;
  return (
    <span className="grid min-w-0 text-xs">
      <span className="flex items-start gap-1">
        <MapPin className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden="true" />
        <span className="line-clamp-2">{placeText(a, d.latitude, d.longitude)}</span>
      </span>
      {d.lastAt && (
        <span className="text-[11px] text-muted-foreground">
          Phone · <RelativeTime iso={d.lastAt} />
        </span>
      )}
    </span>
  );
}

/** Console → All drivers (C21): one row per person, every company link shown as a chip. */
export function PlatformDriversView({ data, filter, search, pageSize }: { data: Data; filter: string; search: string; pageSize: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = data.items.find((d) => d.key === openKey) ?? null;
  const go = (next: { filter?: string; q?: string; page?: number; size?: number }) => {
    const sp = new URLSearchParams();
    const f = next.filter ?? filter;
    const q = next.q ?? search;
    const size = next.size ?? pageSize;
    if (f !== "all") sp.set("filter", f);
    if (q) sp.set("q", q);
    if (size !== 25) sp.set("size", String(size));
    if (next.page && next.page > 1) sp.set("page", String(next.page));
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`, { scroll: false });
  };
  const c = data.counts;
  return (
    <>
    <FilterTiles
      label="Show drivers"
      value={filter}
      onChange={(v) => go({ filter: v, page: 1 })}
      options={[
        { value: "all", label: "All", count: c.all, icon: Users, color: "#0a2463" },
        { value: "app_on", label: "App on", count: c.app_on, icon: Smartphone, color: "#15803d" },
        { value: "company", label: "In a company", count: c.company, icon: UserCheck, color: "#1d4ed8" },
        { value: "independent", label: "Independent", count: c.independent, icon: UserRound, color: "#0e7490" },
        { value: "location_off", label: "Location off", count: c.location_off, icon: WifiOff, color: "#b91c1c" },
        { value: "not_joined", label: "Not joined", count: c.not_joined, icon: Ban, color: "#b45309" }
      ]}
    />
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <SearchInput value={search} onChange={(v) => go({ q: v, page: 1 })} placeholder="Search name, phone or company…" label="Search drivers" className="sm:w-80" />
        <span className="ml-auto text-xs text-muted-foreground">{data.total.toLocaleString("en-US")} shown · last active first</span>
      </div>
      {data.items.length === 0 ? (
        <EmptyState icon={Package} title="No drivers here" description="Try another filter or search." />
      ) : (
        <Table className="min-w-[1100px] table-fixed">
          <THead>
            <TR>
              <TH style={{ width: "18%" }}>Driver</TH>
              <TH style={{ width: "20%" }}>Companies</TH>
              <TH style={{ width: "10%" }}>App</TH>
              <TH style={{ width: "10%" }}>Phone</TH>
              <TH style={{ width: "18%" }}>Last location</TH>
              <TH style={{ width: "9%" }}>Vehicle</TH>
              <TH style={{ width: "8%" }}>Load now</TH>
              <TH style={{ width: "7%" }}>Joined</TH>
            </TR>
          </THead>
          <TBody className="stagger-in">
            {data.items.map((d) => (
              <TR key={d.key} onClick={() => setOpenKey(d.key)} className={cn("cursor-pointer", openKey === d.key && "bg-primary-soft/40 shadow-[inset_3px_0_0_var(--color-primary)]")}>
                <TD className="py-2">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <DriverAvatar name={d.name} className="size-8 text-xs" />
                    <span className="grid min-w-0">
                      <b className="truncate text-[13.5px]">{d.name}</b>
                      <span className="text-xs text-muted-foreground">{d.phone ? displayPhone(d.phone) : "No phone"}</span>
                    </span>
                  </span>
                </TD>
                <TD className="py-2">
                  <span className="flex flex-wrap gap-1">
                    {d.companies.map((co) => (
                      <Link key={co.id} href={co.independent ? "#" : `/admin/customers/${co.id}`} className={cn("inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold no-underline", co.independent ? "bg-muted text-muted-foreground" : co.link === "pending" ? "bg-warning-soft text-warning" : "bg-primary-soft text-primary")}>
                        {co.independent ? "Independent" : `${co.name}${co.link === "pending" ? " · invited" : co.link === "left" ? " · left" : ""}`}
                      </Link>
                    ))}
                  </span>
                </TD>
                <TD className="py-2">
                  <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-[11px] font-bold", APP[d.app].cls)}>
                    {APP[d.app].label}
                    {d.app === "on" && d.device?.batteryPct != null ? ` · ${d.device.batteryPct}%` : ""}
                  </span>
                </TD>
                <TD className="py-2 text-xs text-muted-foreground">{deviceText(d)}</TD>
                <TD className="py-2">
                  <Where d={d} />
                </TD>
                <TD className="truncate py-2 text-xs">{d.vehicleName ?? <span className="text-muted-foreground">—</span>}</TD>
                <TD className="py-2 text-xs">{d.load ? <><b className="text-primary">{d.load.reference}</b> <span className="text-muted-foreground">{d.load.status.replace(/_/g, " ")}</span></> : <span className="text-muted-foreground">—</span>}</TD>
                <TD className="whitespace-nowrap py-2 text-xs text-muted-foreground">
                  <RelativeTime iso={d.joinedAt} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={(p) => go({ page: p })} onPageSizeChange={(n) => go({ size: n, page: 1 })} />
    </Card>
    <Sheet open={!!open} onOpenChange={(o) => !o && setOpenKey(null)}>
      {open && (
        <SheetContent title={open.name} description={open.phone ? displayPhone(open.phone) : "No phone"}>
          <div className="grid gap-4 p-4 text-sm">
            <div className="flex flex-wrap gap-1.5">
              <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs font-bold", APP[open.app].cls)}>{APP[open.app].label}</span>
              {open.device && <span className="inline-flex h-6 items-center rounded-full bg-muted px-2.5 text-xs font-semibold text-muted-foreground">{deviceText(open)}</span>}
            </div>
            <div>
              <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Companies ({open.companies.length})</p>
              <ul className="m-0 grid list-none gap-2 p-0">
                {open.companies.map((co) => (
                  <li key={co.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                    <span className="min-w-0 flex-1 truncate font-semibold">{co.independent ? "Independent (no company)" : co.name}</span>
                    <span className="text-xs text-muted-foreground">{co.link === "pending" ? "Invited" : co.link === "left" ? "Left" : "Linked"}</span>
                    {!co.independent && (
                      <Link href={`/admin/customers/${co.id}`} className="text-xs font-semibold">
                        Open
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Now</p>
              <div className="grid gap-1.5 rounded-lg bg-muted px-3 py-2.5">
                <Where d={open} />
                <span className="text-xs">
                  Vehicle: <b>{open.vehicleName ?? "none"}</b> · Load: <b>{open.load ? `${open.load.reference} (${open.load.status.replace(/_/g, " ")})` : "none"}</b>
                </span>
              </div>
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              Joined <RelativeTime iso={open.joinedAt} />. Drivers manage their own app; companies remove a driver from their Drivers page.
            </p>
          </div>
        </SheetContent>
      )}
    </Sheet>
    </>
  );
}

function deviceText(d: PlatformDriverRow): string {
  if (!d.device) return "—";
  const os = d.device.platform === "ios" ? "iPhone" : d.device.platform === "android" ? "Android" : (d.device.platform ?? "");
  return [os, d.device.appVersion].filter(Boolean).join(" · ") || "—";
}

