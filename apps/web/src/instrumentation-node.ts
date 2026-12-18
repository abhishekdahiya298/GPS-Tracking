/** Node.js-only startup work (imported from instrumentation.ts only in the nodejs runtime). */
import { startAlertScheduler } from "./lib/alerts";
import { startDailyStatsScheduler } from "./lib/daily-stats";
import { getServerEnv } from "./lib/env";
import { startHologramSyncScheduler } from "./lib/hologram";
import { startLoadScheduler } from "./lib/load-tracking";
import { startPlacesScheduler } from "./lib/load-places";
import { startMapUsageScheduler } from "./lib/map-usage";
import { startTruckRouteScheduler } from "./lib/truck-routes";
import { startGoogleRefsScheduler } from "./lib/google-place-refs";
import { startUsageScheduler } from "./lib/plans";
import { logger } from "./lib/logger";
import { startMaintenanceScheduler } from "./lib/maintenance";
import { startReportScheduler } from "./lib/report-schedules";
import { startPaperworkScheduler } from "./lib/paperwork";
import { startDocumentPurgeScheduler } from "./lib/document-trash";
import { startTrackerWatch } from "./lib/tracker-watch";

export function startNode() {
  try {
    const env = getServerEnv();
    logger.info("startup.config_valid", { nodeEnv: env.NODE_ENV });
    if (env.ALERTS_SCHEDULER_ENABLED) {
      startAlertScheduler();
      startLoadScheduler();
      startReportScheduler();
      startMaintenanceScheduler();
      startDailyStatsScheduler();
      startHologramSyncScheduler();
      startUsageScheduler();
      startPaperworkScheduler();
      startDocumentPurgeScheduler();
      startPlacesScheduler();
      startMapUsageScheduler();
      startTruckRouteScheduler();
      startGoogleRefsScheduler();
      startTrackerWatch();
      // Road miles for multi-stop loads made before the route went through every stop (2026-12-18).
      setTimeout(() => {
        void import("./lib/road-distance").then((m) => m.backfillMultiStopRoadDistance()).catch((err) => logger.error("road_distance.backfill_failed", {}, err));
      }, 60_000).unref();
    }
  } catch (err) {
    logger.error("startup.config_invalid", {}, err);
    process.exit(1);
  }
}
