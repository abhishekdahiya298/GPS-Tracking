import { RENEWAL_TYPE_LABEL, renewalDueText, type RenewalType } from "@rio-gps/core/renewals";
import { dateFormatter, zoneLabel, type TimeFormat } from "@rio-gps/core/timezones";
import { units, type UnitSystem } from "@rio-gps/core";
import { stopClockText, viewerTime } from "@rio-gps/core/stop-time";
import { getServerEnv } from "./env";
import { logger } from "./logger";

/**
 * Transactional email via Resend's REST API (no SDK dependency).
 * - Never logs message bodies, links or tokens; only the template and the
 *   recipient's domain.
 * - A test transport can be installed with setEmailTransportForTests().
 */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Template name for logs/metrics only. */
  template: string;
  /** Attachments: text (e.g. CSV, base64-encoded on send) or binary (e.g. a PDF). */
  attachments?: { filename: string; content: string | Buffer }[];
}

type Transport = (msg: EmailMessage) => Promise<void>;
let testTransport: Transport | null = null;

export function setEmailTransportForTests(t: Transport | null) {
  testTransport = t;
}

export function isEmailEnabled(): boolean {
  return Boolean(testTransport) || Boolean(getServerEnv().RESEND_API_KEY);
}

export class EmailNotConfiguredError extends Error {}

export async function sendEmail(msg: EmailMessage): Promise<void> {
  const domain = msg.to.split("@")[1] ?? "?";
  if (testTransport) return testTransport(msg);
  const env = getServerEnv();
  if (!env.RESEND_API_KEY) throw new EmailNotConfiguredError("Email is not configured");

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10_000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(msg.attachments?.length
          ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: (typeof a.content === "string" ? Buffer.from(a.content, "utf8") : a.content).toString("base64") })) }
          : {})
      }),
      signal: ac.signal
    });
    if (!res.ok) {
      // Resend error bodies contain no secrets; keep only the status and error name.
      const body = (await res.json().catch(() => null)) as { name?: string } | null;
      logger.error("email.send_failed", { template: msg.template, toDomain: domain, status: res.status, errorName: body?.name ?? null });
      throw new Error(`Email provider returned ${res.status}`);
    }
    logger.info("email.sent", { template: msg.template, toDomain: domain });
  } catch (err) {
    if (!(err instanceof Error && err.message.startsWith("Email provider"))) {
      logger.error("email.send_failed", { template: msg.template, toDomain: domain }, err);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, bodyHtml: string, ignoreNote = true) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1b1f24">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:10px;padding:28px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 4px;font-weight:600;color:#3056d3">RIO GPS</p>
<h1 style="font-size:20px;margin:0 0 16px">${esc(title)}</h1>
${bodyHtml}
${ignoreNote ? `<p style="margin:24px 0 0;font-size:12px;color:#6b7280">If you didn't expect this email, you can ignore it.</p>` : ""}
</td></tr></table></td></tr></table></body></html>`;
}

function button(url: string, label: string) {
  return `<p style="margin:20px 0"><a href="${esc(url)}" style="display:inline-block;background:#3056d3;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:600">${esc(label)}</a></p>
<p style="font-size:12px;color:#6b7280;word-break:break-all">Or paste this link into your browser:<br>${esc(url)}</p>`;
}

/** "30 minutes", "1 hour", "24 hours", "2 days": how long a link lasts, in plain words. */
export function durationText(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (m % 1440 === 0 && m > 1440) return plural(m / 1440, "day");
  if (m % 60 === 0) return plural(m / 60, "hour");
  return plural(m, "minute");
}

/** "45 min", "1 h 27 min", "3 h": a delay in plain words. */
export function delayText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** A map link with coordinates rounded to 6 decimals (about 10 cm), never 42.00438179606597. */
export function mapLink(latitude: number, longitude: number): string {
  const lat = Number(latitude.toFixed(6));
  const lng = Number(longitude.toFixed(6));
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
}

/** A calendar day ("2026-10-31") as the app shows it ("Oct 31, 2026"), with no zone shift. */
export function calendarDay(day: string): string {
  return dateFormatter("UTC").date(`${day.slice(0, 10)}T12:00:00Z`);
}

export function passwordResetEmail(to: string, name: string, url: string, expiresMinutes: number): EmailMessage {
  const lasts = durationText(expiresMinutes);
  return {
    to,
    template: "password_reset",
    subject: "Reset your RIO GPS password",
    html: layout(
      "Reset your password",
      `<p>Hi ${esc(name || "there")},</p><p>Someone asked to reset the password for your RIO GPS account. The link works once and expires in ${lasts}.</p>${button(url, "Choose a new password")}`
    ),
    text: `Hi ${name || "there"},\n\nReset your RIO GPS password (link works once, expires in ${lasts}):\n${url}\n\nIf you didn't ask for this, ignore this email.`
  };
}

/** A company admin reset a team member's password from Settings → Team. */
export function adminPasswordResetEmail(to: string, name: string, orgName: string, url: string, expiresMinutes: number): EmailMessage {
  const lasts = durationText(expiresMinutes);
  return {
    to,
    template: "admin_password_reset",
    subject: `Set a new password for ${orgName} on RIO GPS`,
    html: layout(
      "Set a new password",
      `<p>Hi ${esc(name || "there")},</p><p>An administrator at <strong>${esc(orgName)}</strong> reset your RIO GPS password. Your old password no longer works. Choose a new one to sign in. The link works once and expires in ${lasts}.</p>${button(url, "Choose a new password")}<p style="font-size:13px;color:#5b6475">If you weren't expecting this, contact your company's RIO GPS administrator.</p>`,
      false
    ),
    text: `Hi ${name || "there"},\n\nAn administrator at ${orgName} reset your RIO GPS password. Your old password no longer works. Choose a new one (the link works once and expires in ${lasts}):\n${url}\n\nIf you weren't expecting this, contact your company's RIO GPS administrator.`
  };
}

/** The driver app's "Forgot password" link (a driver account, not a team member). */
export function driverPasswordResetEmail(to: string, url: string, expiresMinutes: number): EmailMessage {
  const lasts = durationText(expiresMinutes);
  return {
    to,
    template: "driver_password_reset",
    subject: "Reset your RIO GPS password",
    html: layout("Reset your password", `<p>Someone asked to reset the password for your RIO GPS driver account. The link works for ${lasts}.</p>${button(url, "Choose a new password")}`),
    text: `Someone asked to reset the password for your RIO GPS driver account.\n\nChoose a new password: ${url}\n\nThe link works for ${lasts}. If it wasn't you, you can ignore this email.`
  };
}

/** The load packet (or one part of it) emailed from a load. */
export function loadPacketEmail(to: string, p: { reference: string; what: string; loadUrl: string; attached: boolean }): EmailMessage {
  const lead = `The ${p.what} for load ${p.reference} is ${p.attached ? "attached" : "too large to attach. Open the load to download it"}.`;
  return {
    to,
    template: "load_packet",
    subject: `Load ${p.reference}: ${p.what}`,
    html: layout(`Load ${p.reference}: ${p.what}`, `<p>${esc(lead)}</p>${button(p.loadUrl, "Open the load in RIO GPS")}`, false),
    text: `${lead}\n\nOpen the load: ${p.loadUrl}`
  };
}

export type LeadKind = "pricing" | "signup" | "upgrade";
const LEAD_TITLE: Record<LeadKind, { subject: string; heading: string }> = {
  pricing: { subject: "Pricing request", heading: "New pricing request" },
  signup: { subject: "New sign-up", heading: "New sign-up" },
  upgrade: { subject: "Upgrade request", heading: "Upgrade request" }
};

/**
 * To platform admins: a pricing request from the public site, a new self-service sign-up, or an
 * in-app upgrade request. Each kind has its own title; empty values are left out. Every value is escaped.
 */
export function leadEmail(
  to: string,
  lead: { name: string; company: string; email: string; phone: string | null; fleetSize: string; country: string; message: string | null; plan?: string | null },
  kind: LeadKind = "pricing"
): EmailMessage {
  const fleet = lead.fleetSize.trim();
  const rows: [string, string][] = (
    [
      ["Name", lead.name],
      ["Company", lead.company],
      ["Plan", lead.plan ?? ""],
      ["Email", lead.email],
      ["Phone", lead.phone ?? ""],
      ["Fleet size", fleet && fleet !== "-" ? `${fleet} ${fleet === "1" ? "vehicle" : "vehicles"}` : ""],
      ["Country", lead.country === "CA" ? "Canada" : lead.country === "US" ? "United States" : ""],
      ["Message", lead.message ?? ""]
    ] as [string, string][]
  ).filter(([, v]) => v.trim() !== "" && v.trim() !== "-");
  const t = LEAD_TITLE[kind];
  return {
    to,
    template: kind === "pricing" ? "lead" : `lead_${kind}`,
    subject: `${t.subject}: ${lead.company.slice(0, 80)}`,
    html: layout(t.heading, `<table cellpadding="4">${rows.map(([k, v]) => `<tr><td style="color:#5b6472;vertical-align:top">${k}</td><td style="white-space:pre-line">${esc(v)}</td></tr>`).join("")}</table><p>Open Leads in RIO GPS to mark it contacted.</p>`, false),
    text: `${t.heading}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}`
  };
}

export function inviteEmail(to: string, name: string, orgName: string, url: string, expiresHours: number): EmailMessage {
  return {
    to,
    template: "invite",
    subject: `You've been invited to ${orgName} on RIO GPS`,
    html: layout(
      `Join ${orgName} on RIO GPS`,
      `<p>Hi ${esc(name || "there")},</p><p>You've been given access to <strong>${esc(orgName)}</strong> on RIO GPS. Set your password to sign in. The link expires in ${expiresHours} hours.</p>${button(url, "Set your password")}`
    ),
    text: `Hi ${name || "there"},\n\nYou've been given access to ${orgName} on RIO GPS. Set your password (link expires in ${expiresHours} hours):\n${url}`
  };
}

export function signupCodeEmail(to: string, name: string, code: string, expiresMinutes: number): EmailMessage {
  return {
    to,
    template: "signup_code",
    subject: `${code} is your RIO GPS code`,
    html: layout(
      "Confirm your email",
      `<p>Hi ${esc(name || "there")},</p><p>Use this code to finish creating your RIO GPS account. It expires in ${expiresMinutes} minutes.</p><p style="font-size:30px;font-weight:700;letter-spacing:8px;margin:20px 0;color:#0a2463">${esc(code)}</p><p style="color:#5b6475;font-size:13px">If you didn't ask for this, you can ignore this email.</p>`
    ),
    text: `Hi ${name || "there"},\n\n${code} is your RIO GPS code. It expires in ${expiresMinutes} minutes.\n\nIf you didn't ask for this, you can ignore this email.`
  };
}

export function accessGrantedEmail(to: string, name: string, orgName: string, loginUrl: string): EmailMessage {
  return {
    to,
    template: "access_granted",
    subject: `You now have access to ${orgName} on RIO GPS`,
    html: layout(`Access to ${orgName}`, `<p>Hi ${esc(name || "there")},</p><p>You've been added to <strong>${esc(orgName)}</strong>. Sign in with your existing RIO GPS account.</p>${button(loginUrl, "Sign in")}`),
    text: `Hi ${name || "there"},\n\nYou've been added to ${orgName} on RIO GPS. Sign in with your existing account: ${loginUrl}`
  };
}

const ALERT_LABEL: Record<string, string> = {
  geofence_enter: "entered a zone",
  geofence_exit: "left a zone",
  speeding: "is speeding",
  ignition_on: "ignition turned on",
  ignition_off: "ignition turned off",
  device_offline: "device went offline",
  load_late: "is running late",
  load_no_signal: "has no recent location",
  load_paused: "driver paused location sharing",
  load_arrived: "arrived",
  load_delivered: "was delivered",
  load_location_off: "driver turned location off",
  load_low_battery: "driver's phone battery is low",
  driver_location_off: "turned location off while driving",
  driver_no_signal: "stopped sharing while driving",
  driver_low_battery: "has a low phone battery while driving"
};

export function alertEmail(
  to: string,
  name: string,
  ev: { type: string; ruleName: string; vehicleName: string | null; occurredAt: string; latitude: number | null; longitude: number | null; details: Record<string, unknown> | null },
  alertsUrl: string,
  unitSystem: UnitSystem = "metric",
  /** The recipient's effective zone and clock. */
  time: { timeZone: string; timeFormat: TimeFormat } = { timeZone: "UTC", timeFormat: "24h" }
): EmailMessage {
  const u = units(unitSystem);
  const ref = typeof ev.details?.reference === "string" ? ev.details.reference : null;
  const who = ref ? `Load ${ref}` : (ev.vehicleName ?? "A device");
  const target = typeof ev.details?.target === "string" ? ev.details.target : "";
  const missed = ev.type === "load_late" && ev.details?.missed === true;
  const what = missed ? `missed its ${target ? `${target} ` : ""}appointment` : (ALERT_LABEL[ev.type] ?? ev.type);
  const extra: string[] = [];
  if (ev.details?.stop) extra.push(`At: ${String(ev.details.stop)}`);
  // The appointment in the stop's own zone with its abbreviation, the reader's clock only as a second note.
  const appt = typeof ev.details?.appointmentAt === "string" ? ev.details.appointmentAt : null;
  const apptZone = typeof ev.details?.timeZone === "string" ? ev.details.timeZone : null;
  if (appt && apptZone) {
    const place = { timeZone: apptZone };
    const yours = viewerTime(place, appt, time.timeZone, time.timeFormat);
    extra.push(`Appointment: ${stopClockText(place, appt, { format: time.timeFormat, now: ev.occurredAt })}${yours ? ` (${yours})` : ""}`);
  }
  if (missed && typeof ev.details?.minutesAgo === "number") extra.push(`The appointment passed ${delayText(ev.details.minutesAgo)} ago and the ${target || "stop"} isn't reached yet.`);
  else if (typeof ev.details?.lateByMinutes === "number") extra.push(`About ${delayText(ev.details.lateByMinutes)} after the ${target} appointment`.replace(" the  appointment", " the appointment"));
  if (ev.details?.geofence) extra.push(`Zone: ${String(ev.details.geofence)}`);
  if (typeof ev.details?.speedKph === "number") extra.push(`Speed: ${u.fmtSpeed(ev.details.speedKph)} (limit ${u.fmtSpeed(Number(ev.details.limitKph))})`);
  const when = dateFormatter(time.timeZone, time.timeFormat).full(ev.occurredAt); // e.g. "Sep 25, 2026, 3:52:07 PM EDT"
  const map = ev.latitude !== null && ev.longitude !== null ? mapLink(ev.latitude, ev.longitude) : null;
  return {
    to,
    template: `alert_${ev.type}`,
    subject: `RIO GPS alert: ${who} ${what}`,
    html: layout(
      `${who} ${what}`,
      `<p>Hi ${esc(name || "there")},</p><p>${ref ? `${esc(who)} ${esc(what)} at ${esc(when)}.` : `Rule <strong>${esc(ev.ruleName)}</strong> fired at ${esc(when)}.`}</p>${extra.map((e) => `<p>${esc(e)}</p>`).join("")}${map ? `<p><a href="${esc(map)}">View location</a></p>` : ""}${button(alertsUrl, ref ? "Open load" : "Open alerts")}`
    ),
    text: `${who} ${what}\n${ref ? "" : `Rule: ${ev.ruleName}\n`}Time: ${when}\n${extra.join("\n")}${map ? `\nLocation: ${map}` : ""}\n\n${alertsUrl}`
  };
}

export interface ReportEmailRow {
  vehicle: string;
  trips: number;
  distanceKm: number;
  drivingMin: number;
  maxSpeedKph: number;
}

const hm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;

export function tripSummaryEmail(
  to: string,
  name: string,
  r: { orgName: string; scheduleName: string; periodLabel: string; timeZone: string; rows: ReportEmailRow[]; reportsUrl: string; csv: string | null; csvName: string; unitSystem?: UnitSystem }
): EmailMessage {
  const u = units(r.unitSystem ?? "metric");
  const tot = r.rows.reduce(
    (a, x) => ({ trips: a.trips + x.trips, km: a.km + x.distanceKm, min: a.min + x.drivingMin, max: Math.max(a.max, x.maxSpeedKph) }),
    { trips: 0, km: 0, min: 0, max: 0 }
  );
  const totDist = u.fmtDist(tot.km);
  const td = 'style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right"';
  const tdl = 'style="padding:6px 8px;border-bottom:1px solid #eee;text-align:left"';
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse">
<tr style="color:#6b7280"><th ${tdl}>Vehicle</th><th ${td}>Trips</th><th ${td}>Distance</th><th ${td}>Driving</th><th ${td}>Top speed</th></tr>
${r.rows.map((x) => `<tr><td ${tdl}>${esc(x.vehicle)}</td><td ${td}>${x.trips}</td><td ${td}>${u.fmtDist(x.distanceKm)}</td><td ${td}>${hm(x.drivingMin)}</td><td ${td}>${u.fmtSpeed(x.maxSpeedKph)}</td></tr>`).join("\n")}
<tr style="font-weight:600"><td ${tdl}>Total</td><td ${td}>${tot.trips}</td><td ${td}>${totDist}</td><td ${td}>${hm(tot.min)}</td><td ${td}>${u.fmtSpeed(tot.max)}</td></tr></table>`;
  const title = `${r.scheduleName}: ${r.periodLabel}`;
  return {
    to,
    template: "trip_summary",
    subject: `RIO GPS report · ${r.orgName} · ${r.periodLabel}`,
    html: layout(
      title,
      `<p>Hi ${esc(name || "there")},</p><p>Trip summary for <strong>${esc(r.orgName)}</strong>, ${esc(r.periodLabel)} (${esc(zoneLabel(r.timeZone))}).</p>${table}${r.csv ? "<p style=\"font-size:13px;color:#6b7280\">Every trip is in the attached CSV.</p>" : ""}${button(r.reportsUrl, "Open reports")}`
    ),
    text:
      `${title}\n${r.orgName} (${zoneLabel(r.timeZone)})\n\n` +
      r.rows.map((x) => `${x.vehicle}: ${x.trips} ${x.trips === 1 ? "trip" : "trips"}, ${u.fmtDist(x.distanceKm)}, ${hm(x.drivingMin)} driving, top ${u.fmtSpeed(x.maxSpeedKph)}`).join("\n") +
      `\nTotal: ${tot.trips} ${tot.trips === 1 ? "trip" : "trips"}, ${totDist}\n\n${r.reportsUrl}`,
    ...(r.csv ? { attachments: [{ filename: r.csvName, content: r.csv }] } : {})
  };
}

export function maintenanceEmail(
  to: string,
  name: string,
  m: { orgName: string; vehicleName: string; itemName: string; state: "due_soon" | "overdue"; status: { kmSinceService: number; kmRemaining: number | null; daysRemaining: number | null; dueDate: string | null } },
  url: string,
  unitSystem: UnitSystem = "metric"
): EmailMessage {
  const u = units(unitSystem);
  // Whole miles or kilometres, and dates as the app shows them ("Oct 31, 2026"), like the renewal email.
  const dist = (km: number) => u.fmtDist(km, 0);
  const what = m.state === "overdue" ? "is overdue" : "is due soon";
  const facts: string[] = [`Driven since last service: ${dist(m.status.kmSinceService)}`];
  if (m.status.kmRemaining !== null) facts.push(m.status.kmRemaining <= 0 ? `Over the distance interval by ${dist(Math.abs(m.status.kmRemaining))}` : `Distance left: ${dist(m.status.kmRemaining)}`);
  if (m.status.daysRemaining !== null && m.status.dueDate) facts.push(`Due date: ${calendarDay(m.status.dueDate)} (${renewalDueText(m.status.daysRemaining)})`);
  const title = `${m.vehicleName}: ${m.itemName} ${what}`;
  return {
    to,
    template: `maintenance_${m.state}`,
    subject: `RIO GPS maintenance: ${title}`,
    html: layout(title, `<p>Hi ${esc(name || "there")},</p><p>${esc(m.orgName)}</p>${facts.map((f) => `<p>${esc(f)}</p>`).join("")}${button(url, "Open maintenance")}`),
    text: `${title}\n${m.orgName}\n${facts.join("\n")}\n\n${url}`
  };
}

export function renewalEmail(
  to: string,
  name: string,
  m: { orgName: string; vehicleName: string | null; title: string; type: RenewalType; state: "due_soon" | "overdue"; dueDate: string; daysRemaining: number },
  url: string
): EmailMessage {
  // The due date is a calendar day, not an instant: format it without any zone shift.
  const due = calendarDay(m.dueDate);
  const what = m.state === "overdue" ? `expired ${renewalDueText(m.daysRemaining)}` : `expires ${renewalDueText(m.daysRemaining)}`;
  const title = `${m.vehicleName ? `${m.vehicleName}: ` : ""}${m.title} ${what}`;
  const facts = [`${RENEWAL_TYPE_LABEL[m.type]}`, `Due date: ${due}`];
  return {
    to,
    template: `renewal_${m.state}`,
    subject: `RIO GPS renewal: ${title}`,
    html: layout(title, `<p>Hi ${esc(name || "there")},</p><p>${esc(m.orgName)}</p>${facts.map((f) => `<p>${esc(f)}</p>`).join("")}${button(url, "Open renewals")}`),
    text: `${title}\n${m.orgName}\n${facts.join("\n")}\n\n${url}`
  };
}

/** Platform admins: every tracker went quiet (GPS server or webhook down), or they came back. */
export function platformOpsEmail(to: string, t: { kind: "down"; since: Date } | { kind: "up"; downSince: Date }, now: Date): EmailMessage {
  const url = `${getServerEnv().AUTH_URL.replace(/\/+$/, "")}/admin`;
  const mins = (d: Date) => Math.max(1, Math.round((now.getTime() - d.getTime()) / 60_000));
  if (t.kind === "down") {
    const facts = [`No tracker has sent a position for ${mins(t.since)} minutes (last one at ${t.since.toISOString().slice(11, 16)} UTC).`, "One quiet truck is a vehicle problem; all of them at once usually means the GPS server (Traccar), its ports or the webhook into RIO is down.", "Check: Console → Overview → System health, then on the server: docker compose ps, and the traccar and web logs."];
    return { to, template: "ops_trackers_silent", subject: "RIO GPS: all trackers silent", html: layout("All trackers are silent", `${facts.map((f) => `<p>${esc(f)}</p>`).join("")}${button(url, "Open the console")}`), text: `${facts.join("\n\n")}\n\n${url}` };
  }
  const text = `Trackers are sending positions again after about ${mins(t.downSince)} minutes of silence.`;
  return { to, template: "ops_trackers_back", subject: "RIO GPS: trackers reporting again", html: layout("Trackers reporting again", `<p>${esc(text)}</p>${button(url, "Open the console")}`), text: `${text}\n\n${url}` };
}
