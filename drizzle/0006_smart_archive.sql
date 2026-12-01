DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS pg_trgm; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_trgm unavailable, partial-word search falls back to ILIKE'; END $$;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "dms_archive_no_seq";--> statement-breakpoint
CREATE TABLE "dms_blobs" (
	"sha256" text PRIMARY KEY NOT NULL,
	"size" bigint NOT NULL,
	"storage_path" text NOT NULL,
	"mime" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "dms_folders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"path" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"source_modified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by_uid" text
);--> statement-breakpoint
CREATE UNIQUE INDEX "dms_folders_name_uq" ON "dms_folders" (COALESCE("parent_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("name")) WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "dms_folders_path_idx" ON "dms_folders" ("path" text_pattern_ops);--> statement-breakpoint
CREATE TABLE "dms_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"archive_no" text NOT NULL,
	"folder_id" uuid,
	"folder_path" text DEFAULT '/' NOT NULL,
	"name" text NOT NULL,
	"ext" text DEFAULT '' NOT NULL,
	"mime" text DEFAULT '' NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"sha256" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"doc_type" text DEFAULT '' NOT NULL,
	"keywords" text[] DEFAULT '{}' NOT NULL,
	"confidentiality" smallint DEFAULT 0 NOT NULL,
	"doc_date" date,
	"issue_no" text DEFAULT '' NOT NULL,
	"ministry_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"source" text DEFAULT 'upload' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"owner_uid" text DEFAULT '' NOT NULL,
	"owner_name" text DEFAULT '' NOT NULL,
	"index_status" text DEFAULT 'pending' NOT NULL,
	"index_error" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"source_modified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by_uid" text,
	"deleted_from_folder_id" uuid
);--> statement-breakpoint
CREATE UNIQUE INDEX "dms_documents_no_uq" ON "dms_documents" ("archive_no");--> statement-breakpoint
CREATE INDEX "dms_documents_folder_idx" ON "dms_documents" ("folder_id") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "dms_documents_path_idx" ON "dms_documents" ("folder_path" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "dms_documents_sha_idx" ON "dms_documents" ("sha256");--> statement-breakpoint
CREATE INDEX "dms_documents_created_idx" ON "dms_documents" ("created_at");--> statement-breakpoint
CREATE TABLE "dms_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"sha256" text NOT NULL,
	"size" bigint NOT NULL,
	"name" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "dms_versions_uq" ON "dms_versions" ("document_id", "version");--> statement-breakpoint
CREATE TABLE "dms_pages" (
	"document_id" uuid NOT NULL,
	"page_no" integer NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"text" text NOT NULL,
	"norm" text NOT NULL,
	"source" text DEFAULT 'text' NOT NULL,
	PRIMARY KEY ("document_id", "page_no")
);--> statement-breakpoint
CREATE INDEX "dms_pages_fts_idx" ON "dms_pages" USING gin (to_tsvector('simple', "norm"));--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "dms_pages_trgm_idx" ON "dms_pages" USING gin ("norm" gin_trgm_ops); EXCEPTION WHEN OTHERS THEN NULL; END $$;--> statement-breakpoint
CREATE TABLE "dms_favorites" (
	"uid" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("uid", "target_type", "target_id")
);--> statement-breakpoint
CREATE TABLE "dms_recent" (
	"uid" text NOT NULL,
	"document_id" uuid NOT NULL,
	"accessed_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("uid", "document_id")
);--> statement-breakpoint
CREATE TABLE "dms_acl" (
	"id" uuid PRIMARY KEY NOT NULL,
	"folder_id" uuid,
	"document_id" uuid,
	"subject_type" text NOT NULL,
	"subject" text NOT NULL,
	"level" text DEFAULT 'view' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "dms_acl_folder_idx" ON "dms_acl" ("folder_id");--> statement-breakpoint
CREATE INDEX "dms_acl_doc_idx" ON "dms_acl" ("document_id");--> statement-breakpoint
CREATE TABLE "dms_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "dms_links_uq" ON "dms_links" ("document_id", "target_type", "target_id");--> statement-breakpoint
CREATE INDEX "dms_links_target_idx" ON "dms_links" ("target_type", "target_id");--> statement-breakpoint
CREATE TABLE "dms_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"document_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX "dms_jobs_status_idx" ON "dms_jobs" ("status", "created_at");--> statement-breakpoint
CREATE TABLE "dms_import_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_uid" text NOT NULL,
	"root_name" text DEFAULT '' NOT NULL,
	"target_folder_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"total_files" integer DEFAULT 0 NOT NULL,
	"total_bytes" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "dms_import_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"rel_path" text NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"mtime" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"document_id" uuid,
	"duplicate_of" uuid
);--> statement-breakpoint
CREATE INDEX "dms_import_items_session_idx" ON "dms_import_items" ("session_id", "status");--> statement-breakpoint
CREATE TABLE "dms_classifications" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"suggestion" jsonb NOT NULL,
	"confidence" real DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by_uid" text,
	"decided_at" timestamp with time zone
);--> statement-breakpoint
CREATE TABLE "dms_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"max_file_mb" integer DEFAULT 500 NOT NULL,
	"blocked_extensions" text[] DEFAULT '{exe,bat,cmd,com,scr,msi,ps1,vbs,js,jar,dll,html,htm,svg,hta}' NOT NULL,
	"watch_enabled" boolean DEFAULT false NOT NULL,
	"watch_dir" text DEFAULT '' NOT NULL,
	"watch_folder_id" uuid,
	"watermark_min_level" smallint DEFAULT 2 NOT NULL,
	"index_pause_ms" integer DEFAULT 40 NOT NULL,
	"ocr_enabled" boolean DEFAULT true NOT NULL,
	"storage_dir" text DEFAULT '' NOT NULL,
	"scan_dir" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
INSERT INTO "dms_settings" ("id") VALUES (1);--> statement-breakpoint
-- Keep today's behaviour for existing staff: who could view/upload keeps viewing/uploading; other new rights stay off until granted.
UPDATE "employees" SET "permissions" = "permissions" || '["archive.download","archive.print"]'::jsonb
  WHERE "permissions" ? 'archive.view' AND NOT ("permissions" ? 'archive.download');--> statement-breakpoint
UPDATE "employees" SET "permissions" = "permissions" || '["archive.edit","archive.move","archive.folders","archive.scan"]'::jsonb
  WHERE "permissions" ? 'archive.upload' AND NOT ("permissions" ? 'archive.edit');--> statement-breakpoint
UPDATE "employees" SET "permissions" = "permissions" || '["archive.restore","archive.export"]'::jsonb
  WHERE "permissions" ? 'archive.delete' AND NOT ("permissions" ? 'archive.restore');
