CREATE TABLE "driver_mile_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"organization_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"load_id" uuid,
	"load_reference" text NOT NULL,
	"kind" text NOT NULL,
	"from_load_id" uuid,
	"from_load_reference" text,
	"action" text NOT NULL,
	"meters" integer,
	"entered_value" integer,
	"entered_unit" text,
	"original_meters" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_mile_adjustments_kind" CHECK ("driver_mile_adjustments"."kind" in ('loaded', 'empty')),
	CONSTRAINT "driver_mile_adjustments_action" CHECK ("driver_mile_adjustments"."action" in ('set', 'remove', 'restore')),
	CONSTRAINT "driver_mile_adjustments_meters" CHECK (("driver_mile_adjustments"."action" = 'set') = ("driver_mile_adjustments"."meters" is not null) and ("driver_mile_adjustments"."meters" is null or "driver_mile_adjustments"."meters" >= 0))
);
--> statement-breakpoint
CREATE TABLE "driver_mile_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"from_at" timestamp with time zone NOT NULL,
	"to_at" timestamp with time zone NOT NULL,
	"legs" jsonb NOT NULL,
	"loaded_m" integer NOT NULL,
	"empty_m" integer NOT NULL,
	"loads" integer NOT NULL,
	"unit_system" text NOT NULL,
	"time_zone" text NOT NULL,
	"note" text,
	"closed_by" uuid,
	"closed_by_name" text,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_by" uuid,
	"reopened_by_name" text,
	"reopened_at" timestamp with time zone,
	"reopen_reason" text,
	CONSTRAINT "driver_mile_periods_range" CHECK ("driver_mile_periods"."from_at" < "driver_mile_periods"."to_at")
);
--> statement-breakpoint
ALTER TABLE "driver_mile_adjustments" ADD CONSTRAINT "driver_mile_adjustments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_adjustments" ADD CONSTRAINT "driver_mile_adjustments_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_adjustments" ADD CONSTRAINT "driver_mile_adjustments_load_id_loads_id_fk" FOREIGN KEY ("load_id") REFERENCES "public"."loads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_adjustments" ADD CONSTRAINT "driver_mile_adjustments_from_load_id_loads_id_fk" FOREIGN KEY ("from_load_id") REFERENCES "public"."loads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_adjustments" ADD CONSTRAINT "driver_mile_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_periods" ADD CONSTRAINT "driver_mile_periods_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_periods" ADD CONSTRAINT "driver_mile_periods_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_periods" ADD CONSTRAINT "driver_mile_periods_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_mile_periods" ADD CONSTRAINT "driver_mile_periods_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_mile_adjustments_leg_idx" ON "driver_mile_adjustments" USING btree ("organization_id","driver_id","load_id","kind","seq");--> statement-breakpoint
CREATE INDEX "driver_mile_periods_driver_idx" ON "driver_mile_periods" USING btree ("organization_id","driver_id","from_at");