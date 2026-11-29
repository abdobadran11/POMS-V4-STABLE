CREATE TABLE "archive_docs" (
	"id" text PRIMARY KEY NOT NULL,
	"archive_path" text NOT NULL,
	"rel_file_path" text NOT NULL,
	"month_folder" text NOT NULL,
	"request_type" text NOT NULL,
	"ministry_id" text DEFAULT '' NOT NULL,
	"ministry_name" text NOT NULL,
	"request_id" text DEFAULT '' NOT NULL,
	"request_number" text NOT NULL,
	"citizen_id" text DEFAULT '' NOT NULL,
	"citizen_name" text DEFAULT '' NOT NULL,
	"file_name" text NOT NULL,
	"file_format" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size" integer NOT NULL,
	"uploaded_by_uid" text NOT NULL,
	"uploaded_by_name" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"source_type" text DEFAULT 'manual' NOT NULL,
	"legacy_batch_name" text DEFAULT '' NOT NULL,
	"relative_sub_path" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"actor_uid" text NOT NULL,
	"actor_username" text DEFAULT '' NOT NULL,
	"actor_name" text NOT NULL,
	"action" text NOT NULL,
	"module" text DEFAULT 'system' NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"details" text NOT NULL,
	"ip_address" text DEFAULT '' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"prev_values" jsonb,
	"new_values" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_records" (
	"id" text PRIMARY KEY NOT NULL,
	"backup_type" text NOT NULL,
	"file_name" text NOT NULL,
	"rel_file_path" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"checksum_sha256" text NOT NULL,
	"encrypted" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'verified' NOT NULL,
	"created_by_uid" text NOT NULL,
	"created_by_name" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "citizen_docs" (
	"id" text PRIMARY KEY NOT NULL,
	"citizen_id" text NOT NULL,
	"doc_type" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_name" text NOT NULL,
	"file_size" integer NOT NULL,
	"rel_path" text NOT NULL,
	"uploaded_by_uid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "citizens" (
	"id" text PRIMARY KEY NOT NULL,
	"seq_number" integer NOT NULL,
	"registration_number" text NOT NULL,
	"full_name" text NOT NULL,
	"age" integer DEFAULT 30 NOT NULL,
	"national_id" text NOT NULL,
	"phone" text NOT NULL,
	"whatsapp" text DEFAULT '' NOT NULL,
	"governorate" text NOT NULL,
	"center" text NOT NULL,
	"village" text DEFAULT '' NOT NULL,
	"detailed_address" text NOT NULL,
	"review_status" text NOT NULL,
	"registration_source" text NOT NULL,
	"registered_by_uid" text NOT NULL,
	"registered_by_name" text NOT NULL,
	"initial_request_type" text DEFAULT '' NOT NULL,
	"initial_request_description" text DEFAULT '' NOT NULL,
	"review_notes" text DEFAULT '' NOT NULL,
	"has_front_id" boolean DEFAULT false NOT NULL,
	"has_back_id" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "citizens_seq_number_unique" UNIQUE("seq_number"),
	CONSTRAINT "citizens_registration_number_unique" UNIQUE("registration_number"),
	CONSTRAINT "citizens_national_id_unique" UNIQUE("national_id")
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" text PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"firebase_uid" text,
	"username" text NOT NULL,
	"email" text,
	"password_hash" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"national_id" text DEFAULT '' NOT NULL,
	"job_title" text NOT NULL,
	"department" text NOT NULL,
	"secretariat_id" text,
	"role" text NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"profile_photo_path" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active_seconds" integer DEFAULT 0 NOT NULL,
	"citizens_registered_count" integer DEFAULT 0 NOT NULL,
	"requests_created_count" integer DEFAULT 0 NOT NULL,
	"letters_created_count" integer DEFAULT 0 NOT NULL,
	"prints_count" integer DEFAULT 0 NOT NULL,
	"completed_requests_count" integer DEFAULT 0 NOT NULL,
	"failed_login_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_activity_label" text DEFAULT '' NOT NULL,
	"last_login_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_uid_unique" UNIQUE("uid"),
	CONSTRAINT "employees_firebase_uid_unique" UNIQUE("firebase_uid"),
	CONSTRAINT "employees_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "letter_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"office_title" text NOT NULL,
	"deputy_name" text NOT NULL,
	"header_subtitle" text DEFAULT '' NOT NULL,
	"body_template" text NOT NULL,
	"signature_title" text NOT NULL,
	"footer_text" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"updated_by_uid" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ministries" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"sector" text NOT NULL,
	"contact_person" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"departments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ministries_name_unique" UNIQUE("name"),
	CONSTRAINT "ministries_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"recipient_uid" text NOT NULL,
	"recipient_name" text NOT NULL,
	"sender_uid" text NOT NULL,
	"sender_name" text NOT NULL,
	"sender_job_title" text DEFAULT '' NOT NULL,
	"category" text NOT NULL,
	"priority" text DEFAULT 'عادي' NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"target_section" text NOT NULL,
	"target_ref" text DEFAULT '' NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "office_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"office_name" text NOT NULL,
	"deputy_name" text NOT NULL,
	"governorate" text NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"default_footer" text DEFAULT '' NOT NULL,
	"backup_schedule" text DEFAULT 'daily' NOT NULL,
	"backup_retention_days" integer DEFAULT 30 NOT NULL,
	"custom_districts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_ministries_seeded" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "printed_docs" (
	"id" text PRIMARY KEY NOT NULL,
	"reference_number" text NOT NULL,
	"title" text NOT NULL,
	"request_id" text DEFAULT '' NOT NULL,
	"request_number" text DEFAULT '' NOT NULL,
	"citizen_name" text DEFAULT '' NOT NULL,
	"ministry_name" text DEFAULT '' NOT NULL,
	"rendered_content" text NOT NULL,
	"office_title" text DEFAULT '' NOT NULL,
	"deputy_name" text DEFAULT '' NOT NULL,
	"signature_title" text DEFAULT '' NOT NULL,
	"footer_text" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending_print' NOT NULL,
	"created_by_uid" text NOT NULL,
	"created_by_name" text NOT NULL,
	"printed_by_uid" text DEFAULT '' NOT NULL,
	"printed_by_name" text DEFAULT '' NOT NULL,
	"print_count" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_history" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"request_number" text NOT NULL,
	"from_status" text NOT NULL,
	"to_status" text NOT NULL,
	"action_note" text NOT NULL,
	"actor_uid" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "requests" (
	"id" text PRIMARY KEY NOT NULL,
	"request_number" text NOT NULL,
	"direction" text NOT NULL,
	"sader_number" text DEFAULT '' NOT NULL,
	"wared_number" text DEFAULT '' NOT NULL,
	"request_type" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"citizen_id" text NOT NULL,
	"citizen_name" text NOT NULL,
	"citizen_national_id" text DEFAULT '' NOT NULL,
	"citizen_phone" text DEFAULT '' NOT NULL,
	"ministry_id" text DEFAULT '' NOT NULL,
	"ministry_name" text DEFAULT '' NOT NULL,
	"secretariat_id" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"priority" text NOT NULL,
	"assigned_to_uid" text DEFAULT '' NOT NULL,
	"assigned_to_name" text DEFAULT '' NOT NULL,
	"created_by_uid" text NOT NULL,
	"created_by_name" text NOT NULL,
	"submission_date" text NOT NULL,
	"deadline_date" text DEFAULT '' NOT NULL,
	"completion_date" text DEFAULT '' NOT NULL,
	"official_response" text DEFAULT '' NOT NULL,
	"ready_for_print" boolean DEFAULT false NOT NULL,
	"handwritten_attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ministry_reply_attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "secretariats" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"leader_uid" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secretariats_code_unique" UNIQUE("code"),
	CONSTRAINT "secretariats_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"employee_id" text NOT NULL,
	"employee_uid" text NOT NULL,
	"device_name" text DEFAULT 'Web Browser' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"ip_address" text DEFAULT '' NOT NULL,
	"is_revoked" boolean DEFAULT false NOT NULL,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "trash_items" (
	"id" text PRIMARY KEY NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text NOT NULL,
	"payload" jsonb NOT NULL,
	"related_docs" jsonb,
	"related_history" jsonb,
	"related_archive_docs" jsonb,
	"deleted_by_uid" text NOT NULL,
	"deleted_by_name" text NOT NULL,
	"deleted_by_job_title" text DEFAULT '' NOT NULL,
	"deleted_by_role" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "citizen_docs" ADD CONSTRAINT "citizen_docs_citizen_id_citizens_id_fk" FOREIGN KEY ("citizen_id") REFERENCES "public"."citizens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_history" ADD CONSTRAINT "request_history_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_citizen_id_citizens_id_fk" FOREIGN KEY ("citizen_id") REFERENCES "public"."citizens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "archive_docs_source_idx" ON "archive_docs" USING btree ("source_type");--> statement-breakpoint
CREATE INDEX "archive_docs_month_idx" ON "archive_docs" USING btree ("month_folder");--> statement-breakpoint
CREATE INDEX "archive_docs_req_idx" ON "archive_docs" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_uid");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "citizen_docs_citizen_idx" ON "citizen_docs" USING btree ("citizen_id");--> statement-breakpoint
CREATE INDEX "citizens_governorate_idx" ON "citizens" USING btree ("governorate");--> statement-breakpoint
CREATE INDEX "employees_role_idx" ON "employees" USING btree ("role");--> statement-breakpoint
CREATE INDEX "employees_secretariat_idx" ON "employees" USING btree ("secretariat_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_uid","is_read");--> statement-breakpoint
CREATE UNIQUE INDEX "printed_docs_ref_uidx" ON "printed_docs" USING btree ("reference_number");--> statement-breakpoint
CREATE INDEX "request_history_req_idx" ON "request_history" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "requests_number_uidx" ON "requests" USING btree ("request_number");--> statement-breakpoint
CREATE INDEX "requests_citizen_idx" ON "requests" USING btree ("citizen_id");--> statement-breakpoint
CREATE INDEX "requests_status_idx" ON "requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "requests_assigned_idx" ON "requests" USING btree ("assigned_to_uid");--> statement-breakpoint
CREATE INDEX "sessions_employee_id_idx" ON "sessions" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "sessions_employee_uid_idx" ON "sessions" USING btree ("employee_uid");--> statement-breakpoint
CREATE INDEX "trash_items_type_idx" ON "trash_items" USING btree ("entity_type");