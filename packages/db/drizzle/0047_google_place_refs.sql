CREATE TABLE "google_place_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"stop" text NOT NULL,
	"place_id" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "google_place_refs" ADD CONSTRAINT "google_place_refs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "google_place_refs_entity_unique" ON "google_place_refs" USING btree ("entity","entity_id","stop");--> statement-breakpoint
CREATE INDEX "google_place_refs_fetched_idx" ON "google_place_refs" USING btree ("fetched_at");