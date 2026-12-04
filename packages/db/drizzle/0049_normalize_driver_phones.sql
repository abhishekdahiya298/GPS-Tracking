-- Driver numbers saved before every path normalised them (e.g. "4376011067") never matched a
-- lookup by +1 number. Rewrite the North American ones to E.164; leave anything else as it is.
UPDATE "drivers" SET "phone" = '+1' || regexp_replace("phone", '\D', '', 'g'), "updated_at" = now()
WHERE "phone" IS NOT NULL AND "phone" NOT LIKE '+%' AND regexp_replace("phone", '\D', '', 'g') ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$';
--> statement-breakpoint
UPDATE "drivers" SET "phone" = '+' || regexp_replace("phone", '\D', '', 'g'), "updated_at" = now()
WHERE "phone" IS NOT NULL AND "phone" NOT LIKE '+%' AND regexp_replace("phone", '\D', '', 'g') ~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$';
