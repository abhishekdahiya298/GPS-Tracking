"use client";
import { Check, Globe2, KeyRound, MapPinned, Moon, Route, Sun, Map as MapIcon, Smartphone, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/app/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { AddressProvider, MapsSettings, MapStyleChoice } from "@/lib/maps-settings";
import { cn } from "@/lib/cn";
import { iconName } from "@/app/(app)/map/fleet-model";

const PROVIDERS: ReadonlyArray<{ value: AddressProvider; name: string; cost: string; text: string }> = [
  { value: "off", name: "Off", cost: "Free", text: "Screens show GPS coordinates only." },
  { value: "osm", name: "OpenStreetMap", cost: "Free", text: "Good street addresses in the US and Canada. Shared limit of 1 new spot per second, so best for small and medium fleets." },
  { value: "geoapify", name: "Geoapify", cost: "Free up to 3,000 new spots a day, then paid", text: "OpenStreetMap data with higher limits. Needs RIO_GEOAPIFY_KEY on the server." },
  { value: "google", name: "Google Maps", cost: "Paid after Google's monthly free credit", text: "The most complete addresses. Needs RIO_GOOGLE_MAPS_KEY on the server." }
];

type PhoneChoice<T> = { value: T; name: string; cost: string; text: string };

const IOS_CHOICES: ReadonlyArray<PhoneChoice<MapsSettings["iosMap"]>> = [
  { value: "apple", name: "Apple Maps", cost: "Free, no key", text: "The iPhone's own map: smooth, 3D Earth opening, vehicles glide. Recommended." },
  { value: "google", name: "Google Maps", cost: "Free (Google Maps SDK)", text: "Only when the iPhone build carries a Google Maps key (EAS secret GOOGLE_MAPS_IOS_API_KEY); otherwise Apple Maps. Needed with the Google package." },
  { value: "osm", name: "OpenStreetMap", cost: "Free", text: "The same map as the website, with every map style." }
];

const ANDROID_CHOICES: ReadonlyArray<PhoneChoice<MapsSettings["androidMap"]>> = [
  { value: "google", name: "Google Maps", cost: "Free (Google Maps SDK)", text: "The phone's own map: smooth, vehicles glide. Needs the Android build's Google Maps key (EAS secret GOOGLE_MAPS_ANDROID_API_KEY); without it the app shows OpenStreetMap. Recommended." },
  { value: "osm", name: "OpenStreetMap", cost: "Free", text: "The same map as the website, with every map style." }
];

const TRUCK_CHOICES: ReadonlyArray<{ value: MapsSettings["truckRouting"]; name: string; text: string }> = [
  { value: "all", name: "Every customer", text: "On for everyone (free while you build the add-on). A customer can still be switched off." },
  { value: "selected", name: "Selected customers", text: "Only customers you switch on (the paid add-on)." },
  { value: "off", name: "Off", text: "No truck routes anywhere." }
];

const ICON_CHOICES: ReadonlyArray<{ value: MapsSettings["iconStyle"]; label: string }> = [
  { value: "photo", label: "Photo pin" },
  { value: "pin", label: "3D pin" },
  { value: "circle", label: "Circle" },
  { value: "square", label: "Square" },
  { value: "top", label: "Live 3D" }
];

const STYLES: ReadonlyArray<{ value: MapStyleChoice; name: string; icon: typeof Sun }> = [
  { value: "streets", name: "Streets", icon: MapIcon },
  { value: "light", name: "Light", icon: Sun },
  { value: "dark", name: "Dark", icon: Moon }
];

/** Platform console → Maps & addresses. Applies to every customer, in the app and on the website. */
export function MapsSettingsView({ initial, keys, addon = { here: false, google: false, googleBrowser: false } }: { initial: MapsSettings; keys: Record<AddressProvider, boolean>; addon?: { here: boolean; google: boolean; googleBrowser: boolean } }) {
  const router = useRouter();
  const [v, setV] = useState<MapsSettings>(initial);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);

  async function save() {
    setBusy(true);
    try {
      await api("/api/admin/maps", { method: "PUT", json: v });
      toast.success("Maps settings saved. Customers see them within a minute.");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Maps & addresses" description="Choose how tracker positions become street addresses, and the map and vehicle icons customers start with. Applies to the website and the phone app." />
      <div className="mb-4">
        <Alert tone="info" title="How addresses work">
          The server looks each spot up once and remembers it for 90 days, so a parked truck costs one lookup, not one per refresh. Service keys stay on the server and never reach a phone or browser. If the service is down or over its limit, screens show the coordinates instead.
        </Alert>
      </div>
      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle>
              <MapPinned className="size-4" aria-hidden="true" /> Address service
            </CardTitle>
          </CardHeader>
          <div role="radiogroup" aria-label="Address service" className="grid gap-2 p-4 sm:grid-cols-2">
            {PROVIDERS.map((p) => {
              const on = v.addressProvider === p.value;
              const ready = keys[p.value];
              return (
                <button
                  key={p.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={!ready}
                  onClick={() => setV((s) => ({ ...s, addressProvider: p.value }))}
                  className={cn(
                    "flex cursor-pointer flex-col gap-1 rounded-lg border-2 p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                    on ? "border-primary bg-primary-soft" : "border-border bg-background hover:border-input"
                  )}
                >
                  <span className="flex items-center gap-2">
                    {p.value === "off" ? <Globe2 className="size-4 text-muted-foreground" aria-hidden="true" /> : <MapPinned className="size-4 text-primary" aria-hidden="true" />}
                    <span className="flex-1 font-semibold">{p.name}</span>
                    {on && <Check className="size-4 text-primary" aria-hidden="true" />}
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">{p.cost}</span>
                  <span className="text-sm text-muted-foreground">{p.text}</span>
                  {!ready && (
                    <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-warning">
                      <KeyRound className="size-3.5" aria-hidden="true" /> Key not set on the server
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <MapIcon className="size-4" aria-hidden="true" /> Map customers start with
            </CardTitle>
          </CardHeader>
          <div className="grid gap-3 p-4">
            <div role="radiogroup" aria-label="Default map look" className="grid grid-cols-3 gap-2 sm:max-w-md">
              {STYLES.map((st) => {
                const on = v.mapStyle === st.value;
                return (
                  <button
                    key={st.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setV((s) => ({ ...s, mapStyle: st.value }))}
                    className={cn("flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 p-3 text-sm font-semibold", on ? "border-primary bg-primary-soft text-primary" : "border-border bg-background text-muted-foreground hover:border-input")}
                  >
                    <st.icon className="size-5" aria-hidden="true" />
                    {st.name}
                  </button>
                );
              })}
            </div>
            <p className="m-0 text-sm text-muted-foreground">
              Maps are drawn from OpenStreetMap through OpenFreeMap: free, no key, no usage limit. On phones, the Navigate button opens Apple Maps on iPhone and Google Maps on Android for turn-by-turn directions, also free.
            </p>
          </div>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <Smartphone className="size-4" aria-hidden="true" /> Map in the phone app
            </CardTitle>
          </CardHeader>
          <div className="grid gap-4 p-4">
            <PhoneChoices label="iPhone" choices={IOS_CHOICES} value={v.iosMap} onChange={(iosMap) => setV((s) => ({ ...s, iosMap }))} />
            <PhoneChoices label="Android" choices={ANDROID_CHOICES} value={v.androidMap} onChange={(androidMap) => setV((s) => ({ ...s, androidMap }))} />
            <p className="m-0 text-sm text-muted-foreground">Phones switch within a few minutes, with no app update. App versions before 2.4 follow the iPhone choice (phone&apos;s own map or OpenStreetMap).</p>
          </div>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <Route className="size-4" aria-hidden="true" /> Truck routes (HERE)
            </CardTitle>
          </CardHeader>
          <div className="grid gap-3 p-4">
            <div role="radiogroup" aria-label="Truck routes" className="grid gap-2 sm:grid-cols-3">
              {TRUCK_CHOICES.map((c) => {
                const on = v.truckRouting === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setV((s) => ({ ...s, truckRouting: c.value }))}
                    className={cn("flex cursor-pointer flex-col gap-1 rounded-lg border-2 p-3 text-left", on ? "border-primary bg-primary-soft" : "border-border bg-background hover:border-input")}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex-1 font-semibold">{c.name}</span>
                      {on && <Check className="size-4 text-primary" aria-hidden="true" />}
                    </span>
                    <span className="text-sm text-muted-foreground">{c.text}</span>
                  </button>
                );
              })}
            </div>
            {!addon.here && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-warning">
                <KeyRound className="size-3.5" aria-hidden="true" /> RIO_HERE_KEY is not set on the server: truck routes stay off until it is.
              </span>
            )}
            <p className="m-0 text-sm text-muted-foreground">
              Safe routes for a truck&apos;s height, weight, length and hazardous goods (Canada and US). HERE: 5,000 routes a month free, then about €2.20 per 1,000. Turn it on or off per customer, set caps and prices in Customers → a customer → Maps. Usage is in Map usage.
            </p>
          </div>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <Truck className="size-4" aria-hidden="true" /> Default map icons
            </CardTitle>
          </CardHeader>
          <div className="grid gap-3 p-4">
            <div role="radiogroup" aria-label="Default icon style" className="grid grid-cols-5 gap-2 sm:max-w-xl">
              {ICON_CHOICES.map((c) => {
                const on = v.iconStyle === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setV((s) => ({ ...s, iconStyle: c.value }))}
                    className={cn("flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 p-2 text-xs font-semibold", on ? "border-primary bg-primary-soft text-primary" : "border-border bg-background text-muted-foreground hover:border-input")}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- small static icon from /public */}
                    <img src={`/fleet-art/map/icons/${iconName("truck", "moving", { style: c.value, color: v.iconColor })}.png`} alt="" className="h-12 w-auto" />
                    {c.label}
                  </button>
                );
              })}
            </div>
            {v.iconStyle !== "top" && (
              <div role="radiogroup" aria-label="Default icon colour" className="flex gap-2">
                {(["status", "type"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={v.iconColor === c}
                    onClick={() => setV((s) => ({ ...s, iconColor: c }))}
                    className={cn("cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold", v.iconColor === c ? "border-primary bg-primary-soft text-primary" : "border-border bg-background text-muted-foreground")}
                  >
                    {c === "status" ? "Colour by status" : "Colour by vehicle type"}
                  </button>
                ))}
              </div>
            )}
            <p className="m-0 text-sm text-muted-foreground">Everyone starts with these icons on the website and in the app. Each person can still choose their own in My account (website) or Account (app).</p>
          </div>
        </Card>
        <div className="flex justify-end">
          <Button onClick={save} disabled={!dirty || busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </>
  );
}

function PhoneChoices<T extends string>({ label, choices, value, onChange }: { label: string; choices: ReadonlyArray<PhoneChoice<T>>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="grid gap-2">
      <span className="text-sm font-semibold">{label}</span>
      <div role="radiogroup" aria-label={`Map on ${label}`} className="grid gap-2 sm:grid-cols-3">
        {choices.map((c) => {
          const on = value === c.value;
          return (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(c.value)}
              className={cn("flex cursor-pointer flex-col gap-1 rounded-lg border-2 p-3 text-left", on ? "border-primary bg-primary-soft" : "border-border bg-background hover:border-input")}
            >
              <span className="flex items-center gap-2">
                <span className="flex-1 font-semibold">{c.name}</span>
                {on && <Check className="size-4 text-primary" aria-hidden="true" />}
              </span>
              <span className="text-xs font-semibold text-muted-foreground">{c.cost}</span>
              <span className="text-sm text-muted-foreground">{c.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
