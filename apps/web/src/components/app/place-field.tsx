"use client";
import { Label } from "@/components/ui/label";
import { Building2, Check, History, Loader2, MapPin, PenLine, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { GeocodeResult } from "@/lib/geocode";
import type { SavedPlace } from "@/lib/load-places";

export interface Place {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Picked from Google search (Google package). */
  googlePlaceId?: string | null;
}

/** A Google suggestion (Google package): no position until it is picked. */
interface GoogleOption {
  googlePlaceId: string;
  label: string;
  name?: string | null;
  kind?: GeocodeResult["kind"];
}

const newSession = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

interface Option {
  key: string;
  kind: "saved" | "address" | "google" | "search" | "typed";
  googlePlaceId?: string;
  /** For suggestions: a town, a street address or a business. */
  what?: GeocodeResult["kind"];
  name: string | null;
  label: string;
  latitude?: number;
  longitude?: number;
}

/**
 * A load stop: type and pick. While typing it suggests this company's own places from earlier
 * loads, then street addresses (when a type-ahead service is set up; otherwise Enter searches).
 * "Use as typed" keeps your words as the stop's name and pins the best address match. Once a
 * place is picked its name stays editable (e.g. "Costco DC, dock 4"); the map spot stays put.
 */
export function PlaceField({ id, label, value, onChange, invalid, placeholder = "Company, street and city…", near }: { id: string; label: string; value: Place | null; onChange: (p: Place | null) => void; invalid?: boolean; placeholder?: string; /** Look here first (the driver, the other stop); else around your saved places. */ near?: { latitude: number; longitude: number } | null }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<SavedPlace[]>([]);
  const [found, setFound] = useState<GeocodeResult[] | null>(null);
  const [google, setGoogle] = useState<GoogleOption[]>([]);
  // One Google search session per stop pick (typing + the pick are billed as one).
  const session = useRef(newSession());
  const [live, setLive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  // Where to look first: the given spot, else around the company's own places.
  const home = useRef<{ latitude: number; longitude: number } | null>(null);
  if (!home.current && saved[0]) home.current = { latitude: saved[0].latitude, longitude: saved[0].longitude };
  const nearRef = useRef(near);
  nearRef.current = near;

  // Suggestions while typing (no place picked yet).
  useEffect(() => {
    if (value || !open) return;
    const s = q.trim();
    const n = ++seq.current;
    const t1 = setTimeout(() => {
      api<{ places: SavedPlace[] }>(`/api/loads/places?q=${encodeURIComponent(s)}`)
        .then((r) => n === seq.current && setSaved(r.places))
        .catch(() => n === seq.current && setSaved([]));
    }, 150);
    let t2: ReturnType<typeof setTimeout> | undefined;
    let t3: ReturnType<typeof setTimeout> | undefined;
    const bias = nearRef.current ?? home.current;
    const ask = (again: number) =>
      api<{ live: boolean; results: GeocodeResult[]; google?: GoogleOption[] }>(`/api/geocode?suggest=1&q=${encodeURIComponent(s)}&session=${session.current}${bias ? `&near=${bias.latitude.toFixed(1)},${bias.longitude.toFixed(1)}` : ""}`)
        .then((r) => {
          if (n !== seq.current) return;
          setLive(r.live);
          setFound(r.live ? r.results : null);
          setGoogle(r.google ?? []);
          if (r.google?.length) return;
          // Only towns so far (the street service was slow): it is still looking, so ask once more.
          if (again > 0 && s.length >= 3 && r.results.every((x) => x.kind === "town")) t3 = setTimeout(() => void ask(again - 1), 2_500);
        })
        .catch(() => n === seq.current && setFound(null))
        .finally(() => n === seq.current && setBusy(false));
    if (s.length >= 2 && live) {
      t2 = setTimeout(() => {
        setBusy(true);
        void ask(2);
      }, 250);
    } else {
      setFound(null);
      setGoogle([]);
    }
    return () => {
      clearTimeout(t1);
      if (t2) clearTimeout(t2);
      if (t3) clearTimeout(t3);
    };
  }, [q, open, value, live]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [open]);

  const s = q.trim();
  // A pasted map link is not something to "search" or "use as typed": the place read from it is the only choice.
  const link = /^https?:\/\//i.test(s);
  const options: Option[] = [
    ...saved.map((p, i) => ({ key: `s${i}`, kind: "saved" as const, name: p.name, label: p.address, latitude: p.latitude, longitude: p.longitude })),
    ...(found ?? []).filter((r) => !saved.some((p) => p.address === r.label)).map((r, i) => ({ key: `a${i}`, kind: "address" as const, what: r.kind, name: r.name ?? null, label: r.label, latitude: r.latitude, longitude: r.longitude })),
    ...google.filter((g) => !saved.some((p) => p.address === g.label)).map((g, i) => ({ key: `g${i}`, kind: "google" as const, what: g.kind, name: g.name ?? null, label: g.label, googlePlaceId: g.googlePlaceId })),
    // Search the full address (like pressing Enter) when type-ahead has no street for it, e.g. a
    // house number the suggestion index doesn't know ("6300 kennedy rd").
    ...(s.length >= 3 && !link && !google.length && (!live || (!busy && !(found ?? []).some((r) => r.kind !== "town"))) ? [{ key: "search", kind: "search" as const, name: null, label: s }] : []),
    ...(s.length >= 3 && !link ? [{ key: "typed", kind: "typed" as const, name: s, label: s }] : [])
  ];

  function pickPlace(p: Place) {
    onChange(p);
    setQ("");
    setOpen(false);
    setFound(null);
    setGoogle([]);
    setErr(null);
    session.current = newSession();
  }

  /** A Google suggestion: its position comes now (ends the search session). */
  async function pickGoogle(o: Option) {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ place: { label: string; latitude: number; longitude: number } }>(`/api/geocode/place?id=${encodeURIComponent(o.googlePlaceId!)}&session=${session.current}`);
      pickPlace({ name: o.name ?? "", address: r.place.label || o.label, latitude: r.place.latitude, longitude: r.place.longitude, googlePlaceId: o.googlePlaceId });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  /** Full address search (Enter, "Search addresses", or "Use as typed"). */
  async function search(keepName: boolean) {
    if (s.length < 3) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ results: GeocodeResult[] }>(`/api/geocode?q=${encodeURIComponent(s)}`);
      if (keepName && r.results[0]) {
        const best = r.results[0];
        pickPlace({ name: s, address: best.label, latitude: best.latitude, longitude: best.longitude });
      } else if (r.results.length === 1) {
        const one = r.results[0]!;
        pickPlace({ name: one.name ?? "", address: one.label, latitude: one.latitude, longitude: one.longitude });
      } else {
        setFound(r.results);
        setOpen(true);
        setActive(saved.length);
        if (r.results.length === 0) setErr(keepName ? "No address matches. Add the street or city, or paste the place's Google Maps link." : "No match. Add the city, or paste the place's Google Maps link.");
      }
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function choose(o: Option) {
    if (o.kind === "search") return void search(false);
    if (o.kind === "typed") return void search(true);
    if (o.kind === "google") return void pickGoogle(o);
    pickPlace({ name: o.name ?? "", address: o.label, latitude: o.latitude!, longitude: o.longitude! });
  }

  // ---- picked: the name is editable, the address shows under it ----
  if (value) {
    return (
      <div className="grid min-w-0 gap-0.5">
        <Label htmlFor={id} className="sr-only">
          {label} name
        </Label>
        <div className="relative">
          <PenLine className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id={id} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value.slice(0, 120) })} placeholder={value.address.split(",")[0]} className="pl-8 pr-9 font-semibold" autoComplete="off" title="Name on the load. Change it freely; the map spot stays." />
          <button
            type="button"
            aria-label={`Change ${label.toLowerCase()} place`}
            onClick={() => {
              onChange(null);
              setOpen(true);
              setTimeout(() => input.current?.focus(), 0);
            }}
            className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="m-0 flex min-w-0 items-start gap-1 text-2xs text-muted-foreground">
          <Check className="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />
          {/* The whole address, wrapped: a cut-off street or postal code is how wrong stops get booked. */}
          <span className="min-w-0 break-words" title={value.address}>
            {value.address}
          </span>
        </p>
      </div>
    );
  }

  return (
    <div ref={box} className="relative grid min-w-0 gap-0.5">
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <div className="relative">
        {busy ? <Loader2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden="true" /> : <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />}
        <Input
          ref={input}
          id={id}
          value={q}
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${id}-${options[active]!.key}` : undefined}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
            setErr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, options.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const o = open ? options[active] : undefined;
              if (o && (o.kind === "saved" || o.kind === "address")) choose(o);
              else void search(false);
            } else if (e.key === "Escape" && open) {
              e.stopPropagation();
              setOpen(false);
            }
          }}
          onPaste={(e) => {
            // A stop copied from a rate confirmation comes on several lines; a text box would glue them
            // together ("TEB32651 Oldmans…"), so the lines are kept apart with commas.
            const text = e.clipboardData.getData("text");
            if (!/[\r\n]/.test(text)) return;
            e.preventDefault();
            const joined = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(", ");
            setQ(joined.slice(0, 2_000));
            setOpen(true);
            setActive(0);
          }}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          className="pl-9"
          autoComplete="off"
        />
      </div>
      {err && <p className="m-0 text-2xs text-danger">{err}</p>}
      {open && options.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label={`${label} suggestions`} className="absolute left-0 right-0 top-11 z-20 m-0 max-h-72 list-none overflow-auto rounded-xl border border-border bg-background p-1 shadow-pop">
          {options.map((o, i) => {
            const head = (o.kind === "saved" && i === 0) || ((o.kind === "address" || o.kind === "google") && options[i - 1]?.kind !== o.kind);
            return (
              <li key={o.key} role="presentation">
                {head && <p className="m-0 px-2.5 pb-0.5 pt-1.5 text-2xs font-bold uppercase tracking-wide text-muted-foreground">{o.kind === "saved" ? "Your places" : "Places"}</p>}
                {(o.kind === "search" || o.kind === "typed") && options[i - 1] && (o.kind === "search" || options[i - 1]!.kind !== "search") && <hr className="my-1 border-0 border-t border-border" />}
                <button
                  id={`${id}-${o.key}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(o)}
                  className={cn("flex w-full cursor-pointer items-start gap-2 rounded-lg border-0 px-2.5 py-1.5 text-left text-ui", i === active ? "bg-primary-soft" : "bg-transparent")}
                >
                  {o.kind === "saved" ? <History className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /> : o.kind === "search" ? <Search className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /> : o.kind === "typed" ? <PenLine className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /> : o.what === "town" ? <Building2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <MapPin className="mt-0.5 size-4 shrink-0 text-status-stopped" aria-hidden="true" />}
                  <span className="min-w-0 flex-1">
                    {o.kind === "search" ? (
                      <span className="block font-semibold text-primary">Search addresses for “{o.label}”</span>
                    ) : o.kind === "typed" ? (
                      <>
                        <span className="block font-semibold text-primary">Use “{o.label}” as typed</span>
                        <span className="block text-2xs text-muted-foreground">Keeps your words as the name, pins the best address match</span>
                      </>
                    ) : (
                      <TwoLines o={o} q={s} />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
          {google.length > 0 && (
            <li role="presentation" className="px-2.5 pb-1 pt-1.5 text-right text-2xs text-muted-foreground">
              Powered by Google
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Bold the letters that were typed, like a map app ("**Mississ**auga"). Accents and case ignored. */
function Marked({ text, q }: { text: string; q: string }): ReactNode {
  const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = fold(q).split(/[\s,]+/).filter((w) => w.length >= 2);
  if (!words.length) return text;
  const hay = fold(text);
  // Folding keeps one character per character for Latin text, so positions line up.
  if (hay.length !== text.length) return text;
  const marks = new Array<boolean>(text.length).fill(false);
  for (const w of words) {
    let at = hay.indexOf(w);
    while (at >= 0) {
      if (at === 0 || /[^a-z0-9]/.test(hay[at - 1]!)) {
        for (let i = at; i < at + w.length; i++) marks[i] = true;
        break;
      }
      at = hay.indexOf(w, at + 1);
    }
  }
  const out: ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    const on = marks[i];
    let j = i;
    while (j < text.length && marks[j] === on) j++;
    out.push(on ? <b key={i} className="font-bold text-foreground">{text.slice(i, j)}</b> : text.slice(i, j));
    i = j;
  }
  return <>{out}</>;
}

/** Main line and grey second line: "Mississauga" / "City · ON, Canada"; "6300 Kennedy Rd" / "Mississauga, ON…". */
function TwoLines({ o, q }: { o: Option; q: string }) {
  const parts = o.label.split(", ");
  const main = o.name ?? parts[0] ?? o.label;
  const rest = o.name ? o.label : o.what === "town" ? `City · ${parts.slice(1).join(", ")}` : parts.slice(1).join(", ");
  return (
    <>
      <span className="block truncate font-medium text-foreground/90">
        <Marked text={main} q={q} />
      </span>
      {rest && <span className="block break-words text-2xs text-muted-foreground">{rest}</span>}
    </>
  );
}
