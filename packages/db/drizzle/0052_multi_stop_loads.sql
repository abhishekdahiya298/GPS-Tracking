ALTER TABLE "loads" ADD COLUMN "intermediate_stops" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "stop_index" integer DEFAULT 0 NOT NULL;