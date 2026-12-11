ALTER TABLE "loads" ADD COLUMN "delivery_arrived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "loads" ADD COLUMN "version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Delivered loads: the first arrival at the final delivery from the timeline (idempotent; loads is small).
UPDATE "loads" l SET "delivery_arrived_at" = a.at
FROM (
  SELECT e.load_id, min(e.at) AS at
  FROM "load_events" e
  JOIN "loads" l2 ON l2.id = e.load_id
  WHERE e.type = 'arrived_delivery' AND l2.status = 'delivered' AND l2.delivery_arrived_at IS NULL
    AND (jsonb_array_length(l2.intermediate_stops) = 0 OR (e.detail->>'stopIndex')::int = jsonb_array_length(l2.intermediate_stops) + 1)
  GROUP BY e.load_id
) a
WHERE a.load_id = l.id AND l.delivery_arrived_at IS NULL;
