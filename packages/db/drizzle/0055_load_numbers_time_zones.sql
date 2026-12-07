ALTER TABLE "loads" ADD COLUMN IF NOT EXISTS "delivery_number" text;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN IF NOT EXISTS "pickup_time_zone" text;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN IF NOT EXISTS "delivery_time_zone" text;