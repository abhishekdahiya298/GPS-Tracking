-- Plans v2 (A46–A48, owner decision 2026-11-30): two plans for sale, RIO Fleet (carriers) and
-- RIO Broker, each with a Free version that a company drops to after a 30-day free trial.
-- Prices are hidden from customers ("Ask for price"); every number stays editable in the console.
-- Companies on any other plan move to RIO Fleet or RIO Broker (no trial).

-- 1. Names: RIO Loads -> RIO Broker.
UPDATE "plans" SET "name" = 'RIO Broker', "updated_at" = now()
WHERE lower("name") = 'rio loads' AND NOT EXISTS (SELECT 1 FROM "plans" WHERE lower("name") = 'rio broker');
--> statement-breakpoint
UPDATE "plans" SET "name" = 'RIO Broker Free', "updated_at" = now()
WHERE lower("name") = 'rio loads free' AND NOT EXISTS (SELECT 1 FROM "plans" WHERE lower("name") = 'rio broker free');
--> statement-breakpoint
-- The four plans exist even on a fresh database.
INSERT INTO "plans" ("name", "modules", "visibility", "sort_order", "options")
VALUES
  ('RIO Fleet', '{gps,loads}', 'offered', 1, '{"menu":"carrier","loadsInMenu":false}'::jsonb),
  ('RIO Broker', '{loads}', 'offered', 2, '{"menu":"broker","loadsInMenu":true}'::jsonb),
  ('RIO Fleet Free', '{gps,loads}', 'offered', 3, '{"menu":"carrier","loadsInMenu":false}'::jsonb),
  ('RIO Broker Free', '{loads}', 'offered', 4, '{"menu":"broker","loadsInMenu":true}'::jsonb)
ON CONFLICT (lower("name")) DO NOTHING;
--> statement-breakpoint
-- 2. Terms. Paid: 365 days of history; Free: 90 days, nothing else capped (drivers, vehicles and
-- loads can always be added); alerts, zones, reports, maintenance and cameras locked.
UPDATE "plans" SET "active" = true, "visibility" = 'offered', "sort_order" = 1, "modules" = '{gps,loads}',
  "monthly_fee_cents" = 5000, "per_tracker_cents" = 0, "per_trailer_cents" = 0, "per_driver_cents" = 0, "included_loads" = 0, "extra_load_cents" = 0,
  "locked_features" = '{broker_dashboard,send_any_driver}', "limits" = '{"historyDays":365}'::jsonb,
  "options" = coalesce("options", '{}'::jsonb) || '{"menu":"carrier","loadsInMenu":false,"showPrice":false}'::jsonb, "updated_at" = now()
WHERE lower("name") = 'rio fleet';
--> statement-breakpoint
UPDATE "plans" SET "active" = true, "visibility" = 'offered', "sort_order" = 2, "modules" = '{loads}',
  "monthly_fee_cents" = 10000, "per_tracker_cents" = 0, "per_trailer_cents" = 0, "per_driver_cents" = 0, "included_loads" = 0, "extra_load_cents" = 0,
  "locked_features" = '{cameras,carrier_requests,gps_trackers,live_map,maintenance,vehicles,zones}', "limits" = '{"historyDays":365}'::jsonb,
  "options" = coalesce("options", '{}'::jsonb) || '{"menu":"broker","loadsInMenu":true,"showPrice":false}'::jsonb, "updated_at" = now()
WHERE lower("name") = 'rio broker';
--> statement-breakpoint
UPDATE "plans" SET "active" = true, "visibility" = 'offered', "sort_order" = 3, "modules" = '{gps,loads}',
  "monthly_fee_cents" = 0, "per_tracker_cents" = 0, "per_trailer_cents" = 0, "per_driver_cents" = 0, "included_loads" = 0, "extra_load_cents" = 0,
  "locked_features" = '{alerts,broker_dashboard,cameras,emailed_reports,maintenance,reports,send_any_driver,zones}', "limits" = '{"historyDays":90}'::jsonb,
  "options" = coalesce("options", '{}'::jsonb) || '{"menu":"carrier","loadsInMenu":false}'::jsonb, "updated_at" = now()
WHERE lower("name") = 'rio fleet free';
--> statement-breakpoint
UPDATE "plans" SET "active" = true, "visibility" = 'offered', "sort_order" = 4, "modules" = '{loads}',
  "monthly_fee_cents" = 0, "per_tracker_cents" = 0, "per_trailer_cents" = 0, "per_driver_cents" = 0, "included_loads" = 0, "extra_load_cents" = 0,
  "locked_features" = '{cameras,carrier_requests,emailed_reports,gps_trackers,live_map,maintenance,reports,vehicles,zones}', "limits" = '{"historyDays":90}'::jsonb,
  "options" = coalesce("options", '{}'::jsonb) || '{"menu":"broker","loadsInMenu":true}'::jsonb, "updated_at" = now()
WHERE lower("name") = 'rio broker free';
--> statement-breakpoint
-- 3. Every other plan stops being offered (kept for history).
UPDATE "plans" SET "active" = false, "updated_at" = now()
WHERE lower("name") NOT IN ('rio fleet', 'rio broker', 'rio fleet free', 'rio broker free');
--> statement-breakpoint
-- 4. Sign-up: the paid plan of the role, free for 30 days, then its Free plan.
INSERT INTO "platform_settings" ("key", "value") VALUES ('signup', '{}'::jsonb) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
UPDATE "platform_settings" SET "updated_at" = now(), "value" = "value" || jsonb_build_object(
  'trialReminderDays', 5,
  'roles', coalesce("value"->'roles', '{}'::jsonb)
    || jsonb_build_object('fleet', coalesce("value"->'roles'->'fleet', '{}'::jsonb) || jsonb_build_object('planId', (SELECT "id"::text FROM "plans" WHERE lower("name") = 'rio fleet'), 'trialDays', 30))
    || jsonb_build_object('operator', coalesce("value"->'roles'->'operator', '{}'::jsonb) || jsonb_build_object('planId', (SELECT "id"::text FROM "plans" WHERE lower("name") = 'rio fleet'), 'trialDays', 30))
    || jsonb_build_object('broker', coalesce("value"->'roles'->'broker', '{}'::jsonb) || jsonb_build_object('planId', (SELECT "id"::text FROM "plans" WHERE lower("name") = 'rio broker'), 'trialDays', 30))
)
WHERE "key" = 'signup';
--> statement-breakpoint
-- 5. Companies on any other plan (or still on a trial) move to RIO Fleet / RIO Broker, no trial.
CREATE TEMP TABLE "plans_v2_moves" AS
SELECT s."id" AS "sub_id", s."organization_id",
  CASE WHEN coalesce(p."options"->>'menu', '') = 'broker' OR (p."id" IS NULL AND NOT ('gps' = ANY (s."modules"))) OR o."signup_role" = 'broker'
       THEN (SELECT "id" FROM "plans" WHERE lower("name") = 'rio broker')
       ELSE (SELECT "id" FROM "plans" WHERE lower("name") = 'rio fleet') END AS "target"
FROM "subscriptions" s
JOIN "organizations" o ON o."id" = s."organization_id"
LEFT JOIN "plans" p ON p."id" = s."plan_id"
WHERE s."ended_at" IS NULL
  AND (s."trial_ends_at" IS NOT NULL OR p."id" IS NULL OR lower(p."name") NOT IN ('rio fleet', 'rio broker'));
--> statement-breakpoint
UPDATE "subscriptions" SET "ended_at" = now() WHERE "id" IN (SELECT "sub_id" FROM "plans_v2_moves");
--> statement-breakpoint
INSERT INTO "subscriptions" ("organization_id", "plan_id", "plan_name", "modules", "included_loads", "extra_load_cents", "monthly_fee_cents", "per_tracker_cents", "locked_features", "limits", "note")
SELECT m."organization_id", p."id", p."name", p."modules", p."included_loads", p."extra_load_cents", p."monthly_fee_cents", p."per_tracker_cents", p."locked_features", p."limits", 'Plans v2: moved to ' || p."name"
FROM "plans_v2_moves" m JOIN "plans" p ON p."id" = m."target";
--> statement-breakpoint
DROP TABLE "plans_v2_moves";
