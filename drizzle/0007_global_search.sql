DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS fuzzystrmatch; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'fuzzystrmatch unavailable: typo-tolerant search is off'; END $$;--> statement-breakpoint
-- Global search: normalisation + ASCII key functions, settings, trigram indexes on the exact expressions used by server/search/hay.ts
CREATE OR REPLACE FUNCTION public.poms_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT regexp_replace(translate(lower(coalesce(t, '')), 'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'اااايهوي01234567890123456789'), '[\u064B-\u065F\u0670\u0640]', '', 'g')
$f$;--> statement-breakpoint
-- poms_key: normalised text with every Arabic letter mapped to an ASCII letter (rare letters share a code), so pg_trgm indexes and similarity work
-- on ANY database locale (on a C-locale cluster pg_trgm ignores all non-ASCII letters, i.e. Arabic).
CREATE OR REPLACE FUNCTION public.poms_key(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$ SELECT translate(public.poms_norm(t), 'ءابتثجحخدذرزسشصضطظعغفقكلمنهوي', 'aabccdefgghijklmnnopqrstuvwxy') $f$;--> statement-breakpoint
CREATE TABLE "search_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"voice_enabled" boolean DEFAULT false NOT NULL,
	"language" text DEFAULT 'ar' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"max_seconds" integer DEFAULT 20 NOT NULL,
	"max_concurrent" integer DEFAULT 2 NOT NULL,
	"rate_per_min" integer DEFAULT 20 NOT NULL,
	"disabled_sources" text[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
INSERT INTO "search_settings" ("id") VALUES (1);--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "citizens_search_trgm_idx" ON "citizens" USING gin (public.poms_key(coalesce(full_name, '') || ' ' || coalesce(national_id, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(registration_number, '') || ' ' || coalesce(governorate, '') || ' ' || coalesce(center, '') || ' ' || coalesce(village, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on citizens skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "requests_search_trgm_idx" ON "requests" USING gin (public.poms_key(coalesce(request_number, '') || ' ' || coalesce(title, '') || ' ' || coalesce(citizen_name, '') || ' ' || coalesce(citizen_national_id, '') || ' ' || coalesce(ministry_name, '') || ' ' || coalesce(sader_number, '') || ' ' || coalesce(wared_number, '') || ' ' || coalesce(request_type, '') || ' ' || coalesce(status, '') || ' ' || coalesce(description, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on requests skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "ministries_search_trgm_idx" ON "ministries" USING gin (public.poms_key(coalesce(name, '') || ' ' || coalesce(code, '') || ' ' || coalesce(sector, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on ministries skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "printed_docs_search_trgm_idx" ON "printed_docs" USING gin (public.poms_key(coalesce(title, '') || ' ' || coalesce(reference_number, '') || ' ' || coalesce(citizen_name, '') || ' ' || coalesce(ministry_name, '') || ' ' || coalesce(rendered_content, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on printed_docs skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "employees_search_trgm_idx" ON "employees" USING gin (public.poms_key(coalesce(full_name, '') || ' ' || coalesce(username, '') || ' ' || coalesce(job_title, '') || ' ' || coalesce(department, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on employees skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "secretariats_search_trgm_idx" ON "secretariats" USING gin (public.poms_key(coalesce(name, '') || ' ' || coalesce(code, '') || ' ' || coalesce(description, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on secretariats skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "chat_messages_search_trgm_idx" ON "chat_messages" USING gin (public.poms_key(coalesce(body, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on chat_messages skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "notifications_search_trgm_idx" ON "notifications" USING gin (public.poms_key(coalesce(title, '') || ' ' || coalesce(message, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on notifications skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "audit_logs_search_trgm_idx" ON "audit_logs" USING gin (public.poms_key(coalesce(action, '') || ' ' || coalesce(module, '') || ' ' || coalesce(actor_name, '') || ' ' || coalesce(details, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on audit_logs skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "dms_folders_search_trgm_idx" ON "dms_folders" USING gin (public.poms_key(coalesce(name, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on dms_folders skipped'; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "archive_docs_search_trgm_idx" ON "archive_docs" USING gin (public.poms_key(coalesce(file_name, '') || ' ' || coalesce(archive_path, '') || ' ' || coalesce(ministry_name, '') || ' ' || coalesce(citizen_name, '') || ' ' || coalesce(request_number, '') || ' ' || coalesce(notes, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on archive_docs skipped'; END $$;
