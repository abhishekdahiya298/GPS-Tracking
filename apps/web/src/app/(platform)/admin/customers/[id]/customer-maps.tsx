"use client";
import { addonCharges, type MapAccess, type OrgMapSettings } from "@rio-gps/core/map-packages";
import { MAP_ITEM_LABEL, MAP_PROVIDER_LABEL, type UsageTotal } from "@rio-gps/core/map-usage";
import { Map as MapIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";

export interface CustomerMaps {
  settings: OrgMapSettings;
  access: MapAccess;
  /** This month's usage (UTC month) and its last day. */
  usage: UsageTotal[];
  monthLastDay: string;
  /** Platform switch and keys, to explain what "Platform default" means. */
  platformTruckRouting: "all" | "selected" | "off";
  keys: { here: boolean; google: boolean; googleBrowser: boolean };
}

// Caps and per-1,000 prices offered on the card: the items that cost RIO money.
const METERED = [
  { key: "here.truck_route", label: "Truck routes" },
  { key: "google.web_map_load", label: "Google web maps opened" },
  { key: "google.map_tiles", label: "Google map tiles" },
  { key: "google.place_details", label: "Google places picked" }
] as const;

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const toCents = (v: string) => (v.trim() === "" ? undefined : Math.round(Number(v) * 100));
const toInt = (v: string) => (v.trim() === "" ? undefined : Math.round(Number(v)));

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn("h-7 flex-1 cursor-pointer rounded-md border-0 px-2.5 text-[13px] font-semibold", value === o.value ? "bg-background text-foreground shadow-sm" : "bg-transparent text-muted-foreground hover:text-foreground")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Console → Customer → Maps: map package, truck routing, free-until, caps and add-on prices. */
export function CustomerMapsCard({ customerId, maps }: { customerId: string; maps: CustomerMaps }) {
  const router = useRouter();
  const s = maps.settings;
  const [pkg, setPkg] = useState(s.mapPackage);
  const [truck, setTruck] = useState(s.truckRouting);
  const [freeUntil, setFreeUntil] = useState(s.freeUntil ?? "");
  const [caps, setCaps] = useState<Record<string, string>>(Object.fromEntries(METERED.map((m) => [m.key, s.monthlyCaps[m.key] !== undefined ? String(s.monthlyCaps[m.key]) : ""])));
  const [per1000, setPer1000] = useState<Record<string, string>>(Object.fromEntries(METERED.map((m) => [m.key, s.prices[m.key] !== undefined ? String(s.prices[m.key]! / 100) : ""])));
  const [truckFee, setTruckFee] = useState(s.prices.truckRoutingMonthly !== undefined ? String(s.prices.truckRoutingMonthly / 100) : "");
  const [googleFee, setGoogleFee] = useState(s.prices.googleMonthly !== undefined ? String(s.prices.googleMonthly / 100) : "");
  const [busy, setBusy] = useState(false);

  const platformLabel = { all: "on for every customer", selected: "only for selected customers", off: "off" }[maps.platformTruckRouting];
  const charges = addonCharges(s, maps.access, maps.usage, maps.monthLastDay);

  async function save() {
    setBusy(true);
    try {
      const monthlyCaps: Record<string, number> = {};
      const prices: Record<string, number> = {};
      for (const m of METERED) {
        const c = toInt(caps[m.key] ?? "");
        if (c !== undefined && Number.isFinite(c)) monthlyCaps[m.key] = c;
        const p = toCents(per1000[m.key] ?? "");
        if (p !== undefined && Number.isFinite(p)) prices[m.key] = p;
      }
      const tf = toCents(truckFee);
      const gf = toCents(googleFee);
      if (tf !== undefined && Number.isFinite(tf)) prices.truckRoutingMonthly = tf;
      if (gf !== undefined && Number.isFinite(gf)) prices.googleMonthly = gf;
      await api(`/api/admin/customers/${customerId}/maps`, { method: "PUT", json: { mapPackage: pkg, truckRouting: truck, freeUntil: freeUntil || null, monthlyCaps, prices } });
      toast.success("Map settings saved.");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id="maps" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>
          <MapIcon className="size-4" aria-hidden="true" /> Maps
        </CardTitle>
      </CardHeader>
      <div className="grid gap-4 p-4 pt-0">
        <div className="grid gap-1.5">
          <span className="text-sm font-semibold">Map package</span>
          <Choice
            label="Map package"
            value={pkg}
            onChange={setPkg}
            options={[
              { value: "standard", label: "Standard (free)" },
              { value: "google", label: "Google" }
            ]}
          />
          <span className="text-xs text-muted-foreground">
            {pkg === "google"
              ? maps.keys.google && maps.keys.googleBrowser
                ? "Google map and satellite on the web, Google Maps on both phones, Google place search for loads."
                : "Needs RIO_GOOGLE_MAPS_KEY and RIO_GOOGLE_MAPS_BROWSER_KEY on the server; until then the customer keeps Standard."
              : "OpenFreeMap on the web, Apple/Google maps on phones, open-data search and saved places."}
          </span>
        </div>
        <div className="grid gap-1.5">
          <span className="text-sm font-semibold">Truck routes</span>
          <Choice
            label="Truck routes"
            value={truck}
            onChange={setTruck}
            options={[
              { value: "inherit", label: "Platform default" },
              { value: "on", label: "On" },
              { value: "off", label: "Off" }
            ]}
          />
          <span className="text-xs text-muted-foreground">
            Platform default is {platformLabel}. Now: {maps.access.truckRouting ? "on" : maps.access.truckRoutingReason === "no_key" ? "off (RIO_HERE_KEY not set)" : "off"}.
          </span>
        </div>
        <Field id="maps-free-until" label="Add-ons free until" description="Leave empty while they're free for everyone. After this day the prices below apply.">
          <Input id="maps-free-until" type="date" value={freeUntil} onChange={(e) => setFreeUntil(e.target.value)} className="w-48" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="maps-truck-fee" label="Truck routes, monthly ($)">
            <Input id="maps-truck-fee" inputMode="decimal" value={truckFee} onChange={(e) => setTruckFee(e.target.value)} placeholder="e.g. 10" />
          </Field>
          <Field id="maps-google-fee" label="Google package, monthly ($)">
            <Input id="maps-google-fee" inputMode="decimal" value={googleFee} onChange={(e) => setGoogleFee(e.target.value)} placeholder="e.g. 25" />
          </Field>
        </div>
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 font-semibold">This month</th>
              <th className="py-1 text-right font-semibold">Used</th>
              <th className="py-1 font-semibold">Cap</th>
              <th className="py-1 font-semibold">$ / 1,000</th>
            </tr>
          </thead>
          <tbody>
            {METERED.map((m) => {
              const [provider, item] = m.key.split(".") as [UsageTotal["provider"], UsageTotal["item"]];
              const used = maps.usage.find((u) => u.provider === provider && u.item === item)?.count ?? 0;
              return (
                <tr key={m.key} className="border-t border-border">
                  <td className="py-1.5">{m.label}</td>
                  <td className="py-1.5 text-right tabular-nums">{used.toLocaleString("en-US")}</td>
                  <td className="py-1.5 pl-2">
                    <Input aria-label={`${m.label} monthly cap`} inputMode="numeric" value={caps[m.key] ?? ""} onChange={(e) => setCaps({ ...caps, [m.key]: e.target.value })} placeholder="No cap" className="h-8 w-24" />
                  </td>
                  <td className="py-1.5 pl-2">
                    <Input aria-label={`${m.label} price per 1,000`} inputMode="decimal" value={per1000[m.key] ?? ""} onChange={(e) => setPer1000({ ...per1000, [m.key]: e.target.value })} placeholder="—" className="h-8 w-20" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {maps.usage.some((u) => !METERED.some((m) => m.key === `${u.provider}.${u.item}`)) && (
          <p className="m-0 text-xs text-muted-foreground">
            Also this month:{" "}
            {maps.usage
              .filter((u) => !METERED.some((m) => m.key === `${u.provider}.${u.item}`))
              .map((u) => `${MAP_PROVIDER_LABEL[u.provider]} ${MAP_ITEM_LABEL[u.item].toLowerCase()} ${u.count.toLocaleString("en-US")}`)
              .join(" · ")}
          </p>
        )}
        <p className="m-0 text-sm">
          <b>To charge this month:</b> {charges.length ? `${dollars(charges.reduce((a, c) => a + c.cents, 0))} (${charges.map((c) => `${c.label} ${dollars(c.cents)}`).join(", ")})` : "nothing (free or no prices set)"}
        </p>
        <div className="flex justify-end">
          <Button onClick={() => void save()} loading={busy}>
            Save map settings
          </Button>
        </div>
      </div>
    </Card>
  );
}
