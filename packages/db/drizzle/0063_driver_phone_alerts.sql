ALTER TYPE "public"."alert_type" ADD VALUE IF NOT EXISTS 'driver_location_off';--> statement-breakpoint
ALTER TYPE "public"."alert_type" ADD VALUE IF NOT EXISTS 'driver_no_signal';--> statement-breakpoint
ALTER TYPE "public"."alert_type" ADD VALUE IF NOT EXISTS 'driver_low_battery';--> statement-breakpoint
CREATE TABLE "driver_alert_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "driver_app_status" ADD COLUMN "no_signal_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "push_devices" ADD COLUMN "drivers" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "driver_alert_settings" ADD CONSTRAINT "driver_alert_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_alert_settings" ADD CONSTRAINT "driver_alert_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;