/**
 * What RIO knows how to do with each tracker brand. Traccar decodes 200+ protocols, so any
 * tracker Traccar supports reports positions to RIO; this table adds the extras per brand
 * (remote commands, settings check against a RIO config file). To support a new brand's
 * commands, add a profile here and its command list in tracker-diagnostics-model.ts.
 */
export interface TrackerProfile {
  id: "teltonika" | "kingwo" | "other";
  brand: string;
  /** RIO can send its diagnostic commands (GPRS through Traccar). */
  commands: boolean;
  /** RIO has a standard config file to compare the tracker's settings with. */
  configCheck: boolean;
  /** Shown when commands aren't available. */
  note: string;
}

const PROFILES: { match: (protocol: string, model: string) => boolean; profile: TrackerProfile }[] = [
  {
    match: (p, m) => p === "teltonika" || /^(FM|FT|FMB|FMC|FMM|TAT)\w*\d|RIO GPS (164|880)/i.test(m),
    profile: { id: "teltonika", brand: "Teltonika", commands: true, configCheck: true, note: "" }
  },
  {
    match: (p, m) => p === "upro" || /NT28|kingwo/i.test(m),
    profile: {
      id: "kingwo",
      brand: "Kingwo",
      commands: false,
      configCheck: false,
      note: "Kingwo trackers report positions, power and signal to RIO. Remote commands for Kingwo aren't added to RIO yet: change its settings with Kingwo's own tool or SMS."
    }
  }
];

export function trackerProfile(protocol: string | null, model: string | null): TrackerProfile {
  const p = (protocol ?? "").toLowerCase();
  const m = model ?? "";
  const hit = PROFILES.find((x) => x.match(p, m));
  if (hit) return hit.profile;
  return {
    id: "other",
    brand: protocol ? `${protocol} protocol` : "Unknown brand",
    commands: false,
    configCheck: false,
    note: `This tracker reports to RIO${protocol ? ` over the ${protocol} protocol` : ""}. Remote commands are added per brand; this one has none yet.`
  };
}
