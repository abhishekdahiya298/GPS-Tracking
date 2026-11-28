-- The plan catalog from the 2026-11-28 design (C22): RIO Fleet (carrier), RIO Loads (broker) and
-- RIO Complete (both), each with a free version. Prices are the examples from the plan design (C20);
-- they're edited in the console and never shown to customers as numbers (customers see "Talk to us").
-- Customers already on the older plans keep their terms; those plans just stop being offered.
INSERT INTO "plans" ("name", "modules", "included_loads", "locked_features", "limits", "visibility", "sort_order", "options", "monthly_fee_cents", "per_tracker_cents", "per_trailer_cents", "per_driver_cents", "extra_load_cents")
VALUES
  ('RIO Fleet Free', '{gps,loads}', 10,
   '{alerts,broker_dashboard,emailed_reports,gps_trackers,load_paperwork,loads_map,maintenance,reports,send_any_driver,shipper_links,zones}',
   '{"vehicles":2,"drivers":3,"trackers":0,"loadsPerMonth":10,"historyDays":3}'::jsonb, 'offered', 10, '{"menu":"carrier","loadsInMenu":false}'::jsonb, 0, 0, 0, 0, 0),
  ('RIO Fleet', '{gps,loads}', 100,
   '{broker_dashboard,loads_map,send_any_driver,shipper_links}',
   '{"historyDays":365}'::jsonb, 'offered', 11, '{"menu":"carrier","loadsInMenu":false}'::jsonb, 0, 1999, 1499, 500, 150),
  ('RIO Loads Free', '{loads}', 10,
   '{carrier_requests,emailed_reports,gps_trackers,live_map,load_paperwork,maintenance,reports,shipper_links,vehicles,zones}',
   '{"loadsPerMonth":10,"historyDays":30}'::jsonb, 'offered', 12, '{"menu":"broker","loadsInMenu":true}'::jsonb, 0, 0, 0, 0, 0),
  ('RIO Loads', '{loads}', 50,
   '{carrier_requests,gps_trackers,live_map,maintenance,vehicles,zones}',
   '{"historyDays":365}'::jsonb, 'offered', 13, '{"menu":"broker","loadsInMenu":true}'::jsonb, 4900, 0, 0, 0, 150),
  ('RIO Complete', '{gps,loads}', 100,
   '{}',
   '{"historyDays":730}'::jsonb, 'offered', 14, '{"menu":"full","loadsInMenu":true}'::jsonb, 0, 1799, 1499, 500, 100)
ON CONFLICT (lower("name")) DO NOTHING;
--> statement-breakpoint
-- The older paid plans stop being offered to new customers (their customers keep them).
-- Free Basic stays: it is the public sign-up plan until Sign-up & upgrades points elsewhere.
UPDATE "plans" SET "active" = false
WHERE lower("name") IN ('gps', 'loads starter', 'loads pro', 'loads pay as you go', 'gps + loads');
