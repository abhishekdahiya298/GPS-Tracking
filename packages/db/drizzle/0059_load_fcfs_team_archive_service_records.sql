CREATE TABLE "vehicle_service_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"serviced_on" date NOT NULL,
	"cost_cents" integer,
	"currency" text DEFAULT 'CAD' NOT NULL,
	"vendor" text,
	"odometer_km" integer,
	"note" text,
	"file_key" text,
	"file_name" text,
	"content_type" text,
	"bytes" integer,
	"driver_id" uuid,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "photo_key" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "photo_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "co_driver_name" text;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "co_driver_phone" text;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "pickup_fcfs" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "pickup_window_end_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "delivery_fcfs" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "delivery_window_end_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD CONSTRAINT "vehicle_service_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD CONSTRAINT "vehicle_service_records_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD CONSTRAINT "vehicle_service_records_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD CONSTRAINT "vehicle_service_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vehicle_service_records_vehicle_idx" ON "vehicle_service_records" USING btree ("organization_id","vehicle_id","serviced_on");--> statement-breakpoint
CREATE INDEX "vehicle_service_records_driver_idx" ON "vehicle_service_records" USING btree ("driver_id") WHERE "vehicle_service_records"."driver_id" is not null;--> statement-breakpoint
CREATE INDEX "loads_open_co_driver_phone_idx" ON "loads" USING btree ("organization_id","co_driver_phone") WHERE "loads"."co_driver_phone" is not null and "loads"."status" not in ('delivered', 'cancelled', 'declined');