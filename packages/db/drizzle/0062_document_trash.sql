ALTER TABLE "driver_documents" ADD COLUMN "deleted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD COLUMN "deleted_by_driver_id" uuid;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD COLUMN "delete_reason" text;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "load_documents" ADD COLUMN "deleted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "load_documents" ADD COLUMN "deleted_by_driver_id" uuid;--> statement-breakpoint
ALTER TABLE "load_documents" ADD COLUMN "delete_reason" text;--> statement-breakpoint
ALTER TABLE "load_documents" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vehicle_documents" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vehicle_documents" ADD COLUMN "deleted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicle_documents" ADD COLUMN "delete_reason" text;--> statement-breakpoint
ALTER TABLE "vehicle_documents" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD COLUMN "deleted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD COLUMN "deleted_by_driver_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD COLUMN "delete_reason" text;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_deleted_by_driver_id_drivers_id_fk" FOREIGN KEY ("deleted_by_driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "load_documents" ADD CONSTRAINT "load_documents_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "load_documents" ADD CONSTRAINT "load_documents_deleted_by_driver_id_drivers_id_fk" FOREIGN KEY ("deleted_by_driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_documents" ADD CONSTRAINT "vehicle_documents_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD CONSTRAINT "vehicle_service_records_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_service_records" ADD CONSTRAINT "vehicle_service_records_deleted_by_driver_id_drivers_id_fk" FOREIGN KEY ("deleted_by_driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_documents_trash_idx" ON "driver_documents" USING btree ("deleted_at") WHERE "driver_documents"."deleted_at" is not null and "driver_documents"."purged_at" is null;--> statement-breakpoint
CREATE INDEX "load_documents_trash_idx" ON "load_documents" USING btree ("deleted_at") WHERE "load_documents"."deleted_at" is not null and "load_documents"."purged_at" is null;--> statement-breakpoint
CREATE INDEX "vehicle_documents_trash_idx" ON "vehicle_documents" USING btree ("deleted_at") WHERE "vehicle_documents"."deleted_at" is not null and "vehicle_documents"."purged_at" is null;--> statement-breakpoint
CREATE INDEX "vehicle_service_records_trash_idx" ON "vehicle_service_records" USING btree ("deleted_at") WHERE "vehicle_service_records"."deleted_at" is not null and "vehicle_service_records"."purged_at" is null;--> statement-breakpoint
-- Documents removed before the trash existed had their files erased at once: mark them purged so
-- they never show in "Recently deleted" (nothing to restore). Idempotent; only already-deleted rows.
UPDATE "load_documents" SET "purged_at" = "deleted_at" WHERE "deleted_at" IS NOT NULL AND "purged_at" IS NULL;--> statement-breakpoint
UPDATE "driver_documents" SET "purged_at" = "deleted_at" WHERE "deleted_at" IS NOT NULL AND "purged_at" IS NULL;--> statement-breakpoint
UPDATE "vehicle_service_records" SET "purged_at" = "deleted_at" WHERE "deleted_at" IS NOT NULL AND "purged_at" IS NULL;
