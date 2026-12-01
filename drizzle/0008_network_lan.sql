-- LAN mode (opt-in). Default = isolated: the server answers on this computer only. The server reads this row every few seconds, so the
-- toggle takes effect without a restart. Only the two flags are stored; addresses are always discovered at runtime (never saved).
CREATE TABLE "network_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"lan_enabled" boolean DEFAULT false NOT NULL,
	"https_enabled" boolean DEFAULT true NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
INSERT INTO "network_settings" ("id") VALUES (1);
