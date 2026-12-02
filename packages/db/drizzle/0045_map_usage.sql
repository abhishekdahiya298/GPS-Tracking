CREATE TABLE "map_usage" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "map_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"day" date NOT NULL,
	"organization_id" uuid,
	"user_id" uuid,
	"driver_id" uuid,
	"provider" text NOT NULL,
	"item" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "map_usage" ADD CONSTRAINT "map_usage_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "map_usage_key_unique" ON "map_usage" USING btree ("day",coalesce("organization_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("user_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("driver_id", '00000000-0000-0000-0000-000000000000'::uuid),"provider","item");--> statement-breakpoint
CREATE INDEX "map_usage_org_day_idx" ON "map_usage" USING btree ("organization_id","day");