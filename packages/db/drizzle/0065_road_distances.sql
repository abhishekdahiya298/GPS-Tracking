CREATE TABLE "road_distances" (
	"pair_key" text PRIMARY KEY NOT NULL,
	"meters" integer NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
