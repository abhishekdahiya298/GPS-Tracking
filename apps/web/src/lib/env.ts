import { z } from "zod";

/**
 * Server-side configuration, validated once at startup (see src/instrumentation.ts)
 * so a misconfigured deployment fails immediately instead of half-working.
 * Only settings that genuinely differ between environments live here; everything
 * else is a code-level default.
 */
const secret = (name: string) =>
  z.string({ required_error: `${name} is required` }).min(32, `${name} must be at least 32 characters`);

const ServerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  RIO_DATABASE_URL: z.string().url("RIO_DATABASE_URL must be a postgres:// URL"),
  REDIS_URL: z.string().url("REDIS_URL must be a redis:// URL"),
  TRACCAR_WEBHOOK_SECRET: secret("TRACCAR_WEBHOOK_SECRET"),
  AUTH_SECRET: secret("AUTH_SECRET"),
  AUTH_URL: z.string().url("AUTH_URL must be the public base URL, e.g. https://gps.example.com"),
  /**
   * Other public addresses that serve the same app (comma-separated URLs), e.g. the old domain
   * during a domain move. Sign-in and form posts are accepted from these too; links in emails
   * always use AUTH_URL.
   */
  AUTH_ALIAS_URLS: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.string().url("AUTH_ALIAS_URLS must be comma-separated https:// URLs"))),
  /** A device is "online" if RIO received data from it within this many seconds. */
  GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3_900),
  /**
   * Silence allowed for a parked tracker. RIO's standard configs report every 4 h while parked,
   * so the effective threshold is the larger of this and GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS
   * (see offlineThresholdSeconds). A driving tracker is flagged sooner ("No signal", 15 min).
   */
  GPS_PARKED_OFFLINE_SECONDS: z.coerce.number().int().min(60).max(172_800).default(16_200),
  /** Where load paperwork files are kept (a Docker volume in production). */
  DOCUMENTS_DIR: z.string().min(1).default(process.env.NODE_ENV === "production" ? "/data/documents" : "./.data/documents"),
  /** Upper bound on a single location-history query window. */
  MAX_HISTORY_RANGE_DAYS: z.coerce.number().int().min(1).max(366).default(31),
  /** Interval between SSE keep-alive comments. */
  SSE_HEARTBEAT_SECONDS: z.coerce.number().int().min(5).max(120).default(15),
  /** How often an open stream re-validates its session (revoked sessions are cut off). */
  SSE_SESSION_RECHECK_SECONDS: z.coerce.number().int().min(2).max(3_600).default(60),
  /** Streams are closed after this long; EventSource reconnects and re-authenticates. */
  SSE_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3_600),
  /** Concurrent streams per user per web instance. */
  SSE_MAX_STREAMS_PER_USER: z.coerce.number().int().min(1).max(100).default(10),
  /** Resend API key. Optional: without it, email features fall back to admin-issued temporary passwords. */
  RESEND_API_KEY: z
    .string()
    .regex(/^re_[A-Za-z0-9_]{16,}$/, "RESEND_API_KEY must look like re_…")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  /** Sender; the domain must be verified in Resend. */
  EMAIL_FROM: z.string().min(3).default("RIO GPS <no-reply@riocaliforniainc.com>"),
  /**
   * Twilio, for sending load-tracking invites to drivers by SMS. Optional: without all three,
   * the broker copies the driver link and sends it themselves.
   */
  TWILIO_ACCOUNT_SID: z
    .string()
    .regex(/^AC[0-9a-fA-F]{32}$/, "TWILIO_ACCOUNT_SID must look like AC…")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  TWILIO_AUTH_TOKEN: z.string().min(16).optional().or(z.literal("").transform(() => undefined)),
  /** Sender: an E.164 number (+1…) or a Messaging Service SID (MG…). */
  TWILIO_FROM: z
    .string()
    .regex(/^(\+[1-9]\d{6,14}|MG[0-9a-fA-F]{32})$/, "TWILIO_FROM must be +1… or MG…")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  /**
   * Sign-in codes by text: "twilio" (our number sends our code) or "firebase" (Google sends and checks
   * the code on /phone-check; the server checks Google's signed proof). Unset: Twilio when it is set
   * up, else Firebase when it is set up.
   */
  SMS_CODES_VIA: z.enum(["twilio", "firebase"]).optional().or(z.literal("").transform(() => undefined)),
  /** Firebase project for phone codes (public web config values, not secrets). */
  FIREBASE_PROJECT_ID: z.string().regex(/^[a-z0-9-]{4,40}$/, "FIREBASE_PROJECT_ID looks wrong").optional().or(z.literal("").transform(() => undefined)),
  FIREBASE_WEB_API_KEY: z.string().min(20).optional().or(z.literal("").transform(() => undefined)),
  /** Defaults to <project>.firebaseapp.com. */
  FIREBASE_AUTH_DOMAIN: z.string().optional().or(z.literal("").transform(() => undefined)),
  /**
   * "1" lets dispatchers text drivers their load / app links from the Twilio number. Off by default:
   * the toll-free number is verified for sign-in codes only (drivers must opt in themselves for
   * anything else), so invites go out from the dispatcher's own phone (Share link).
   */
  RIO_SMS_INVITES: z.enum(["0", "1"]).optional(),
  /**
   * "1" makes the demo driver numbers (+1 xxx 555-01xx) get their sign-in code back in the API
   * answer. On by default outside production; in production only when set to "1" (the platform's
   * "Test driver numbers" list keeps working either way, e.g. for store review).
   */
  RIO_DEMO_DRIVER_CODES: z.enum(["0", "1"]).optional().or(z.literal("").transform(() => undefined)),
  /**
   * Hologram (the SIM carrier), read-only: SIM status, plan and which tracker each SIM is in are
   * synced into the SIM cards page every 6 hours. Optional; without a key the page is kept by hand.
   */
  HOLOGRAM_API_KEY: z.string().min(16).optional().or(z.literal("").transform(() => undefined)),
  HOLOGRAM_ORG_ID: z
    .string()
    .regex(/^\d+$/, "HOLOGRAM_ORG_ID is a number")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  /** Runs the 60 s device-offline alert check in this process (single-runner via advisory lock). */
  ALERTS_SCHEDULER_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true")
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cached: ServerEnv | null = null;

export class ConfigurationError extends Error {}

/** Parses process.env once; throws ConfigurationError listing every problem (never the values). */
export function getServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  if (cached && source === process.env) {
    return cached;
  }
  const result = ServerEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new ConfigurationError(`Invalid server configuration:\n  - ${problems.join("\n  - ")}`);
  }
  if (source === process.env) {
    cached = result.data;
  }
  return result.data;
}

/**
 * Seconds of silence before a tracker counts as not reporting: the larger of the two env values,
 * so an older server .env that still sets GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS=3900 cannot flag
 * parked trucks (which report every 4 h) as offline.
 */
export function offlineThresholdSeconds(env: ServerEnv = getServerEnv()): number {
  return Math.max(env.GPS_DEVICE_OFFLINE_THRESHOLD_SECONDS, env.GPS_PARKED_OFFLINE_SECONDS);
}
