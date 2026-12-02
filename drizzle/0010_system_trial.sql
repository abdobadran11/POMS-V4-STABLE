-- Office trial release: devices and login history, TOTP second factor, remote-access / update settings, idempotent retries, update log.
-- Additive only: no existing table or row is changed except three nullable/defaulted columns on "sessions".
CREATE TABLE "sys_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL
);--> statement-breakpoint
CREATE TABLE "sys_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"employee_id" text NOT NULL,
	"employee_uid" text NOT NULL,
	"key_hash" text NOT NULL UNIQUE,
	"name" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'pc' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_ip" text DEFAULT '' NOT NULL,
	"last_via" text DEFAULT 'local' NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"approved_by" text DEFAULT '' NOT NULL,
	"approved_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text DEFAULT '' NOT NULL,
	CONSTRAINT "sys_devices_kind_chk" CHECK ("kind" IN ('pc','phone','tablet','other')),
	CONSTRAINT "sys_devices_via_chk" CHECK ("last_via" IN ('local','remote'))
);--> statement-breakpoint
CREATE INDEX "sys_devices_employee_idx" ON "sys_devices" ("employee_id");--> statement-breakpoint
CREATE TABLE "sys_login_log" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"username" text DEFAULT '' NOT NULL,
	"employee_id" text DEFAULT '' NOT NULL,
	"device_id" text DEFAULT '' NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"via" text DEFAULT 'local' NOT NULL,
	"result" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL
);--> statement-breakpoint
CREATE INDEX "sys_login_log_at_idx" ON "sys_login_log" ("at" DESC);--> statement-breakpoint
CREATE TABLE "sys_totp" (
	"employee_id" text PRIMARY KEY NOT NULL,
	"secret_enc" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"confirmed_at" timestamp with time zone,
	"recovery_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_counter" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "sys_idempotency" (
	"employee_id" text NOT NULL,
	"key" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("employee_id", "key")
);--> statement-breakpoint
CREATE INDEX "sys_idempotency_created_idx" ON "sys_idempotency" ("created_at");--> statement-breakpoint
CREATE TABLE "sys_update_log" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"from_version" text DEFAULT '' NOT NULL,
	"to_version" text DEFAULT '' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"result" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"backup_ref" text DEFAULT '' NOT NULL,
	"actor" text DEFAULT '' NOT NULL
);--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "device_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "via" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "totp_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
INSERT INTO "sys_settings" ("key","value") VALUES
 ('remote_access','{"enabled":false,"requireTotp":true,"requireDeviceApproval":true,"mode":"tailscale"}'),
 ('update','{"repo":"abdobadran11/POMS-Enterprise","channel":"prerelease","autoCheck":false,"windowStart":"01:00","windowEnd":"05:00"}'),
 ('device_policy','{"requireApprovalLocal":false,"alertNewDevice":true}')
ON CONFLICT DO NOTHING;
