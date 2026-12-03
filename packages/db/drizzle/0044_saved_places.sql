CREATE TABLE "saved_place_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"place_id" uuid NOT NULL,
	"load_id" uuid NOT NULL,
	"stop" text NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"points" integer NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text,
	"address" text NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"radius_m" integer DEFAULT 500 NOT NULL,
	"source" text DEFAULT 'load' NOT NULL,
	"notes" text,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "saved_place_visits" ADD CONSTRAINT "saved_place_visits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_place_visits" ADD CONSTRAINT "saved_place_visits_place_id_saved_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."saved_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_place_visits" ADD CONSTRAINT "saved_place_visits_load_id_loads_id_fk" FOREIGN KEY ("load_id") REFERENCES "public"."loads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_places" ADD CONSTRAINT "saved_places_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_places" ADD CONSTRAINT "saved_places_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "saved_place_visits_load_stop_unique" ON "saved_place_visits" USING btree ("load_id","stop");--> statement-breakpoint
CREATE INDEX "saved_place_visits_place_idx" ON "saved_place_visits" USING btree ("place_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_places_org_name_address_unique" ON "saved_places" USING btree ("organization_id",lower(coalesce("name", '')),lower("address"));--> statement-breakpoint
CREATE INDEX "saved_places_org_used_idx" ON "saved_places" USING btree ("organization_id","last_used_at");