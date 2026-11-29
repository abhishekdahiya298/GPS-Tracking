-- A hired driver's paperwork kept by the carrier (driver page › Documents).
CREATE TABLE IF NOT EXISTS "driver_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "driver_id" uuid NOT NULL REFERENCES "drivers"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "title" text,
  "file_key" text NOT NULL,
  "file_name" text,
  "content_type" text NOT NULL,
  "bytes" integer NOT NULL,
  "expires_on" text,
  "user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "driver_documents_driver_idx" ON "driver_documents" ("organization_id", "driver_id");
--> statement-breakpoint
-- Plans v2 follow-up (owner, 30 Nov): carriers never get the Live loads map; Cameras shows (with a
-- lock, until a company's cameras are connected) right after Live map on carrier menus.
UPDATE "plans" SET "options" = jsonb_set(jsonb_set(coalesce("options", '{}'::jsonb), '{menuLayout}', coalesce("options"->'menuLayout', '{}'::jsonb), true), '{menuLayout,loads_map}', '"off"', true)
  || jsonb_build_object('menuLayout', jsonb_set(coalesce("options"->'menuLayout', '{}'::jsonb), '{loads_map}', '"off"', true) || '{"cameras":"top"}'::jsonb),
  "locked_features" = (SELECT array_agg(DISTINCT f ORDER BY f) FROM unnest("locked_features" || '{loads_map}'::text[]) f),
  "updated_at" = now()
WHERE coalesce("options"->>'menu', '') = 'carrier';
--> statement-breakpoint
UPDATE "subscriptions" s SET "locked_features" = (SELECT array_agg(DISTINCT f ORDER BY f) FROM unnest(s."locked_features" || '{loads_map}'::text[]) f)
FROM "plans" p
WHERE p."id" = s."plan_id" AND s."ended_at" IS NULL AND coalesce(p."options"->>'menu', '') = 'carrier';
