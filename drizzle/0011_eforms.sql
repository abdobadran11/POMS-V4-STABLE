-- Electronic forms (Google Sheets → POMS). ADDITIVE ONLY: no existing table or column is changed or dropped.
-- Connections read Google Sheets with a READ-ONLY service account; imported rows live in ef_submissions with a stable source key, so re-running a sync never duplicates and a deleted/re-ordered sheet row never deletes a record.
CREATE TABLE "ef_credentials" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"client_email" text NOT NULL,
	"project_id" text DEFAULT '' NOT NULL,
	"encrypted_key" text NOT NULL,
	"key_fingerprint" text NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_verified_at" timestamp with time zone,
	"last_verify_error" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ef_types" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"section" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ef_forms" (
	"id" text PRIMARY KEY NOT NULL,
	"type_id" text NOT NULL REFERENCES "ef_types"("id") ON DELETE RESTRICT,
	"name" text NOT NULL,
	"credential_id" text REFERENCES "ef_credentials"("id") ON DELETE SET NULL,
	"spreadsheet_id" text NOT NULL,
	"sheet_title" text NOT NULL,
	"header_row" integer DEFAULT 1 NOT NULL,
	"mapping" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"id_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"purpose" text DEFAULT '' NOT NULL,
	"consent_text" text DEFAULT '' NOT NULL,
	"consent_field" text DEFAULT '' NOT NULL,
	"require_consent" boolean DEFAULT false NOT NULL,
	"retention_days" integer DEFAULT 0 NOT NULL,
	"interval_minutes" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text DEFAULT '' NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"next_run_at" timestamp with time zone,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ef_forms_type_idx" ON "ef_forms" ("type_id");
--> statement-breakpoint
CREATE TABLE "ef_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL REFERENCES "ef_forms"("id") ON DELETE CASCADE,
	"type_id" text NOT NULL REFERENCES "ef_types"("id") ON DELETE RESTRICT,
	"source_key" text NOT NULL,
	"row_hash" text NOT NULL,
	"source_row" integer DEFAULT 0 NOT NULL,
	"source_ts" text DEFAULT '' NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_text" text DEFAULT '' NOT NULL,
	"consent_ok" boolean,
	"status" text DEFAULT 'new' NOT NULL,
	"review_note" text DEFAULT '' NOT NULL,
	"reviewed_by_uid" text DEFAULT '' NOT NULL,
	"reviewed_by_name" text DEFAULT '' NOT NULL,
	"reviewed_at" timestamp with time zone,
	"changed_after_review" boolean DEFAULT false NOT NULL,
	"missing_from_source" boolean DEFAULT false NOT NULL,
	"missing_since" timestamp with time zone,
	"linked_request_id" text,
	"converted_at" timestamp with time zone,
	"converted_by_uid" text DEFAULT '' NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ef_sub_source_uidx" ON "ef_submissions" ("form_id", "source_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "ef_sub_linked_uidx" ON "ef_submissions" ("linked_request_id") WHERE "linked_request_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "ef_sub_type_status_idx" ON "ef_submissions" ("type_id", "status", "imported_at" DESC);
--> statement-breakpoint
CREATE INDEX "ef_sub_type_imported_idx" ON "ef_submissions" ("type_id", "imported_at" DESC);
--> statement-breakpoint
CREATE INDEX "ef_sub_search_trgm_idx" ON "ef_submissions" USING gin ("search_text" gin_trgm_ops);
--> statement-breakpoint
CREATE TABLE "ef_events" (
	"id" text PRIMARY KEY NOT NULL,
	"submission_id" text NOT NULL REFERENCES "ef_submissions"("id") ON DELETE CASCADE,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_uid" text DEFAULT '' NOT NULL,
	"actor_name" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"from_status" text DEFAULT '' NOT NULL,
	"to_status" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ef_events_sub_idx" ON "ef_events" ("submission_id", "at");
--> statement-breakpoint
CREATE TABLE "ef_sync_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL REFERENCES "ef_forms"("id") ON DELETE CASCADE,
	"trigger" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"rows_read" integer DEFAULT 0 NOT NULL,
	"inserted" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"unchanged" integer DEFAULT 0 NOT NULL,
	"missing" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"duplicates" integer DEFAULT 0 NOT NULL,
	"error_message" text DEFAULT '' NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"by_uid" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ef_runs_form_idx" ON "ef_sync_runs" ("form_id", "started_at" DESC);
--> statement-breakpoint
CREATE TABLE "ef_purged" (
	"form_id" text NOT NULL REFERENCES "ef_forms"("id") ON DELETE CASCADE,
	"source_key" text NOT NULL,
	"purged_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("form_id", "source_key")
);
--> statement-breakpoint
INSERT INTO "ef_types" ("id", "key", "label", "section", "description", "builtin", "sort") VALUES
	('ef_type_graduates', 'graduates', 'تسجيل الخريجين', 'graduates', 'استمارات تسجيل الخريجين: مراجعة البيانات وتحديث حالة الطلب (لا يُنشأ ملف مواطن تلقائيًا).', true, 10),
	('ef_type_complaints', 'complaints', 'الشكاوى', 'complaints', 'شكاوى المواطنين: المعتمد منها يُحوَّل إلى طلب رسمي مرة واحدة.', true, 20),
	('ef_type_memberships', 'memberships', 'تسجيل العضويات', 'memberships', 'طلبات العضوية: بيانات شخصية مقيّدة بصلاحيات مستقلة؛ لا تُضاف عضوية ولا تُشارك بياناتها تلقائيًا.', true, 30)
ON CONFLICT DO NOTHING;
