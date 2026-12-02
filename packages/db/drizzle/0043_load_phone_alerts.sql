-- Alerts on phone-tracked loads: the driver turned location off, or the phone battery is low.
ALTER TYPE "alert_type" ADD VALUE IF NOT EXISTS 'load_location_off';
--> statement-breakpoint
ALTER TYPE "alert_type" ADD VALUE IF NOT EXISTS 'load_low_battery';
