-- Citizen 360 + Service Directory + health services + correspondence links. ADDITIVE ONLY: no existing table or column is changed or dropped.
-- Classifications are data (cz_categories/cz_options), so adding a category, option or custom field never needs a code change.
CREATE TABLE "cz_categories" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"group_name" text DEFAULT 'التصنيفات الاجتماعية' NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sensitive" boolean DEFAULT false NOT NULL,
	"view_perm" text DEFAULT '' NOT NULL,
	"edit_perm" text DEFAULT '' NOT NULL,
	"in_filters" boolean DEFAULT true NOT NULL,
	"in_stats" boolean DEFAULT true NOT NULL,
	"derived" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cz_categories_kind_chk" CHECK ("kind" IN ('single','multi','text','number','date'))
);--> statement-breakpoint
CREATE TABLE "cz_options" (
	"id" text PRIMARY KEY NOT NULL,
	"category_id" text NOT NULL REFERENCES "cz_categories"("id") ON DELETE RESTRICT,
	"value" text NOT NULL,
	"label" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"meta" jsonb DEFAULT '{}' NOT NULL,
	UNIQUE ("category_id", "value")
);--> statement-breakpoint
CREATE TABLE "cz_values" (
	"id" text PRIMARY KEY NOT NULL,
	"citizen_id" text NOT NULL REFERENCES "citizens"("id") ON DELETE CASCADE,
	"category_id" text NOT NULL REFERENCES "cz_categories"("id") ON DELETE RESTRICT,
	"option_id" text REFERENCES "cz_options"("id") ON DELETE RESTRICT,
	"text_value" text,
	"num_value" numeric,
	"date_value" date,
	"source" text DEFAULT 'manual' NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "cz_values_uq" ON "cz_values" ("citizen_id", "category_id", coalesce("option_id", ''));--> statement-breakpoint
CREATE INDEX "cz_values_cat_idx" ON "cz_values" ("category_id", "option_id");--> statement-breakpoint
CREATE TABLE "cz_profile" (
	"citizen_id" text PRIMARY KEY NOT NULL REFERENCES "citizens"("id") ON DELETE CASCADE,
	"birth_date" date,
	"birth_source" text DEFAULT '' NOT NULL,
	"region_id" text,
	"area" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "cz_events" (
	"id" text PRIMARY KEY NOT NULL,
	"citizen_id" text NOT NULL REFERENCES "citizens"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"org_id" text,
	"request_id" text,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cz_events_kind_chk" CHECK ("kind" IN ('visit','appointment','followup','complaint','suggestion'))
);--> statement-breakpoint
CREATE INDEX "cz_events_citizen_idx" ON "cz_events" ("citizen_id", "at");--> statement-breakpoint
CREATE TABLE "cz_family" (
	"id" text PRIMARY KEY NOT NULL,
	"citizen_id" text NOT NULL REFERENCES "citizens"("id") ON DELETE CASCADE,
	"related_citizen_id" text,
	"relation" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"consent" boolean DEFAULT false NOT NULL,
	"consent_note" text DEFAULT '' NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "cz_saved_filters" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_uid" text NOT NULL,
	"name" text NOT NULL,
	"filter" jsonb DEFAULT '{}' NOT NULL,
	"columns" jsonb DEFAULT '[]' NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_regions" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"parent_id" text REFERENCES "dir_regions"("id") ON DELETE RESTRICT,
	"lat" double precision,
	"lng" double precision,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"source_name" text DEFAULT '' NOT NULL,
	"source_url" text DEFAULT '' NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "dir_regions_uq" ON "dir_regions" (coalesce("parent_id", ''), "name");--> statement-breakpoint
CREATE TABLE "dir_sectors" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_org_types" (
	"id" text PRIMARY KEY NOT NULL,
	"sector_id" text NOT NULL REFERENCES "dir_sectors"("id") ON DELETE RESTRICT,
	"label" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_statuses" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	UNIQUE ("kind", "key")
);--> statement-breakpoint
CREATE TABLE "dir_channel_types" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_fields" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"options" jsonb DEFAULT '[]' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_service_types" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"sector_id" text,
	"active" boolean DEFAULT true NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_import_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"file_name" text DEFAULT '' NOT NULL,
	"format" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'applied' NOT NULL,
	"summary" jsonb DEFAULT '{}' NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS dir_org_seq START 1;--> statement-breakpoint
CREATE TABLE "dir_orgs" (
	"id" text PRIMARY KEY NOT NULL,
	"uid" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"name_key" text NOT NULL,
	"org_kind" text DEFAULT 'institution' NOT NULL,
	"type_id" text REFERENCES "dir_org_types"("id") ON DELETE RESTRICT,
	"parent_org_id" text REFERENCES "dir_orgs"("id") ON DELETE RESTRICT,
	"admin_body_id" text REFERENCES "dir_orgs"("id") ON DELETE SET NULL,
	"ministry_id" text,
	"region_id" text REFERENCES "dir_regions"("id") ON DELETE SET NULL,
	"scope" text DEFAULT 'local' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"channels" jsonb DEFAULT '[]' NOT NULL,
	"hours" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"verification" text DEFAULT 'unverified' NOT NULL,
	"source_name" text DEFAULT '' NOT NULL,
	"source_url" text DEFAULT '' NOT NULL,
	"verified_at" date,
	"conflicts" jsonb DEFAULT '[]' NOT NULL,
	"custom" jsonb DEFAULT '{}' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"import_batch_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dir_orgs_kind_chk" CHECK ("org_kind" IN ('institution','branch','department'))
);--> statement-breakpoint
CREATE UNIQUE INDEX "dir_orgs_dedupe_uq" ON "dir_orgs" ("name_key", coalesce("region_id", ''), coalesce("parent_org_id", ''), "org_kind");--> statement-breakpoint
CREATE INDEX "dir_orgs_region_idx" ON "dir_orgs" ("region_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dir_orgs_ministry_uq" ON "dir_orgs" ("ministry_id") WHERE "ministry_id" IS NOT NULL;--> statement-breakpoint
DO $$ BEGIN CREATE INDEX "dir_orgs_search_trgm_idx" ON "dir_orgs" USING gin (public.poms_key(coalesce(name, '') || ' ' || coalesce(address, '')) public.gin_trgm_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index on dir_orgs skipped'; END $$;--> statement-breakpoint
CREATE TABLE "dir_org_sectors" (
	"org_id" text NOT NULL REFERENCES "dir_orgs"("id") ON DELETE CASCADE,
	"sector_id" text NOT NULL REFERENCES "dir_sectors"("id") ON DELETE RESTRICT,
	"is_primary" boolean DEFAULT false NOT NULL,
	PRIMARY KEY ("org_id", "sector_id")
);--> statement-breakpoint
CREATE TABLE "dir_services" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL REFERENCES "dir_orgs"("id") ON DELETE CASCADE,
	"type_key" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"conditions" text DEFAULT '' NOT NULL,
	"documents" text[] DEFAULT '{}' NOT NULL,
	"source_name" text DEFAULT '' NOT NULL,
	"source_url" text DEFAULT '' NOT NULL,
	"verified_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_contacts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL REFERENCES "dir_orgs"("id") ON DELETE CASCADE,
	"name" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"source_name" text DEFAULT '' NOT NULL,
	"source_url" text DEFAULT '' NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_contact_log" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL REFERENCES "dir_orgs"("id") ON DELETE CASCADE,
	"citizen_id" text,
	"request_id" text,
	"channel" text DEFAULT '' NOT NULL,
	"summary" text NOT NULL,
	"outcome" text DEFAULT '' NOT NULL,
	"by_uid" text DEFAULT '' NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "dir_import_log" (
	"batch_id" text NOT NULL REFERENCES "dir_import_batches"("id") ON DELETE CASCADE,
	"org_id" text NOT NULL,
	"action" text NOT NULL,
	"before" jsonb
);--> statement-breakpoint
CREATE TABLE "health_kinds" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL UNIQUE,
	"label" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE TABLE "health_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"number" text NOT NULL UNIQUE,
	"kind_key" text NOT NULL,
	"citizen_id" text NOT NULL REFERENCES "citizens"("id") ON DELETE RESTRICT,
	"request_id" text,
	"org_id" text,
	"status" text DEFAULT 'new' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "health_contacts" (
	"id" text PRIMARY KEY NOT NULL,
	"hreq_id" text NOT NULL REFERENCES "health_requests"("id") ON DELETE CASCADE,
	"org_id" text,
	"channel" text DEFAULT '' NOT NULL,
	"outcome" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"by_uid" text DEFAULT '' NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "health_request_docs" (
	"hreq_id" text NOT NULL REFERENCES "health_requests"("id") ON DELETE CASCADE,
	"document_id" text NOT NULL,
	PRIMARY KEY ("hreq_id", "document_id")
);--> statement-breakpoint
CREATE TABLE "health_availability" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL REFERENCES "dir_orgs"("id") ON DELETE CASCADE,
	"kind_key" text NOT NULL,
	"state" text DEFAULT 'unknown' NOT NULL,
	"units_available" integer,
	"units_total" integer,
	"source" text NOT NULL,
	"source_ref" text DEFAULT '' NOT NULL,
	"confirmed_with" text DEFAULT '' NOT NULL,
	"as_of" timestamp with time zone NOT NULL,
	"recorded_by_uid" text NOT NULL,
	"recorded_by_name" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "health_av_state_chk" CHECK ("state" IN ('available','unavailable','unknown'))
);--> statement-breakpoint
CREATE INDEX "health_av_org_idx" ON "health_availability" ("org_id", "kind_key", "recorded_at");--> statement-breakpoint
CREATE TABLE "corr_docs" (
	"document_id" text PRIMARY KEY NOT NULL,
	"direction" text NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"suggested" jsonb DEFAULT '{}' NOT NULL,
	"org_id" text,
	"request_id" text,
	"citizen_id" text,
	"corr_number" text DEFAULT '' NOT NULL,
	"corr_date" date,
	"approved_by_uid" text DEFAULT '' NOT NULL,
	"approved_at" timestamp with time zone,
	CONSTRAINT "corr_docs_dir_chk" CHECK ("direction" IN ('outgoing','incoming','general'))
);--> statement-breakpoint
CREATE TABLE "corr_replies" (
	"outgoing_doc_id" text NOT NULL,
	"incoming_doc_id" text NOT NULL,
	PRIMARY KEY ("outgoing_doc_id", "incoming_doc_id")
);--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN IF NOT EXISTS "org_id" text NOT NULL DEFAULT '';--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_gender','gender','النوع','single',true,1,'الأساسية',false,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_gender_male','cat_gender','male','ذكر',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_gender_female','cat_gender','female','أنثى',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_gender_unspecified','cat_gender','unspecified','غير محدد',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_marital','marital','الحالة الاجتماعية','single',true,2,'التصنيفات الاجتماعية',true,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_single_m','cat_marital','single_m','أعزب',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_single_f','cat_marital','single_f','عزباء',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_married_m','cat_marital','married_m','متزوج',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_married_f','cat_marital','married_f','متزوجة',4,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_divorced_m','cat_marital','divorced_m','مطلق',5,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_divorced_f','cat_marital','divorced_f','مطلقة',6,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_widowed_m','cat_marital','widowed_m','أرمل',7,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_marital_widowed_f','cat_marital','widowed_f','أرملة',8,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_education','education','المؤهل الدراسي','single',true,3,'التعليم',false,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_illiterate','cat_education','illiterate','لا يقرأ ولا يكتب',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_literate','cat_education','literate','يقرأ ويكتب',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_primary','cat_education','primary','ابتدائي',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_prep','cat_education','prep','إعدادي',4,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_secondary','cat_education','secondary','ثانوي',5,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_technical','cat_education','technical','دبلوم فني',6,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_bachelor','cat_education','bachelor','بكالوريوس / ليسانس',7,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_education_postgrad','cat_education','postgrad','دراسات عليا',8,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_study_status','study_status','الحالة التعليمية','single',true,4,'التعليم',false,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_study_status_student_m','cat_study_status','student_m','طالب',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_study_status_student_f','cat_study_status','student_f','طالبة',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_study_status_graduate_m','cat_study_status','graduate_m','خريج',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_study_status_graduate_f','cat_study_status','graduate_f','خريجة',4,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_employment','employment','الحالة الوظيفية','single',true,5,'العمل',false,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_employment_employee','cat_employment','employee','موظف',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_employment_worker','cat_employment','worker','عامل',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_employment_craftsman','cat_employment','craftsman','حرفي',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_employment_business_owner','cat_employment','business_owner','صاحب مشروع',4,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_employment_job_seeker','cat_employment','job_seeker','باحث عن عمل',5,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_employment_retired','cat_employment','retired','بالمعاش',6,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_orphan','orphan','الحالة الأسرية (اليتم)','single',true,6,'التصنيفات الاجتماعية',true,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_orphan_father','cat_orphan','father','يتيم الأب',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_orphan_mother','cat_orphan','mother','يتيم الأم',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_orphan_both','cat_orphan','both','يتيم الأبوين',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_skills','skills','المهارات والتخصصات المهنية','multi',true,7,'العمل',false,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_carpentry','cat_skills','carpentry','نجارة',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_blacksmith','cat_skills','blacksmith','حدادة',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_electric','cat_skills','electric','كهرباء',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_plumbing','cat_skills','plumbing','سباكة',4,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_computer','cat_skills','computer','حاسب آلي',5,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_nursing','cat_skills','nursing','تمريض',6,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_skills_accounting','cat_skills','accounting','محاسبة',7,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_needs','needs','احتياجات الخدمات','multi',true,8,'الاحتياجات',true,'') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_needs_education','cat_needs','education','تعليمية',1,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_needs_health','cat_needs','health','صحية',2,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_needs_social','cat_needs','social','اجتماعية',3,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_needs_job','cat_needs','job','وظيفية',4,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_needs_housing','cat_needs','housing','سكنية',5,'{}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_categories" ("id","key","label","kind","builtin","sort","group_name","sensitive","derived") VALUES ('cat_age_group','age_group','الفئة العمرية','single',true,9,'الأساسية',false,'age_group') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_age_group_child','cat_age_group','child','طفل (أقل من 18)',1,'{"min": 0, "max": 17}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_age_group_youth','cat_age_group','youth','شاب (18 - 29)',2,'{"min": 18, "max": 29}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_age_group_adult','cat_age_group','adult','بالغ (30 - 59)',3,'{"min": 30, "max": 59}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "cz_options" ("id","category_id","value","label","sort","meta") VALUES ('opt_age_group_senior','cat_age_group','senior','كبير سن (60 فأكثر)',4,'{"min": 60, "max": 150}') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_health','health','القطاع الصحي',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_education','education','القطاع التعليمي',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_social','social','قطاع التضامن والرعاية الاجتماعية',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_government','government','القطاع الحكومي والإداري',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_utilities','utilities','قطاع المرافق',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_industry_trade','industry_trade','قطاع الصناعة والتجارة والمشروعات',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_sectors" ("id","key","label","sort") VALUES ('sec_other','other','القطاعات الأخرى',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_1','sec_health','مستشفى حكومي',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_2','sec_health','مستشفى خاص',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_3','sec_health','مستشفى جامعي',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_4','sec_health','مستشفى تأمين صحي',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_5','sec_health','رعاية مركزة ومتخصصة',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_6','sec_health','حضانات أطفال وحديثي الولادة',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_7','sec_health','مركز غسيل كلوي',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_8','sec_health','وحدة صحية',8) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_9','sec_health','مركز طبي / عيادة',9) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_10','sec_health','مركز أشعة وتحاليل',10) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_11','sec_health','بنك دم',11) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_12','sec_health','مركز علاج طبيعي وتأهيل',12) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_13','sec_health','إسعاف',13) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_health_14','sec_health','صيدلية',14) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_1','sec_education','مدرسة حكومية',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_2','sec_education','مدرسة خاصة',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_3','sec_education','مدرسة ابتدائية',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_4','sec_education','مدرسة إعدادية',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_5','sec_education','مدرسة ثانوية',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_6','sec_education','مدرسة تعليم فني',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_7','sec_education','معهد أزهري',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_8','sec_education','إدارة تعليمية',8) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_9','sec_education','حضانة تعليمية',9) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_10','sec_education','جامعة / معهد',10) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_education_11','sec_education','مركز تدريب مهني',11) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_social_1','sec_social','وحدة / إدارة اجتماعية',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_social_2','sec_social','جمعية / مؤسسة خيرية',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_social_3','sec_social','دار أيتام',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_social_4','sec_social','دار مسنين',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_social_5','sec_social','مركز تأهيل وخدمات ذوي الإعاقة',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_social_6','sec_social','مؤسسة رعاية اجتماعية',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_1','sec_government','وزارة',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_2','sec_government','مديرية',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_3','sec_government','مجلس مدينة',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_4','sec_government','وحدة محلية',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_5','sec_government','مركز تكنولوجي',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_6','sec_government','سجل مدني',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_7','sec_government','قسم / مركز شرطة',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_8','sec_government','حماية مدنية',8) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_9','sec_government','مكتب تموين',9) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_10','sec_government','تأمينات اجتماعية',10) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_11','sec_government','مكتب عمل',11) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_12','sec_government','مصلحة الضرائب',12) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_13','sec_government','شهر عقاري وتوثيق',13) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_government_14','sec_government','محكمة / جهة قضائية',14) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_1','sec_utilities','كهرباء',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_2','sec_utilities','مياه الشرب',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_3','sec_utilities','صرف صحي',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_4','sec_utilities','غاز طبيعي',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_5','sec_utilities','اتصالات',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_6','sec_utilities','بريد',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_utilities_7','sec_utilities','نظافة وبيئة',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_1','sec_industry_trade','مصنع',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_2','sec_industry_trade','شركة',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_3','sec_industry_trade','منطقة صناعية',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_4','sec_industry_trade','ورشة / منشأة مهنية',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_5','sec_industry_trade','جهة دعم مشروعات صغيرة',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_6','sec_industry_trade','غرفة تجارية',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_industry_trade_7','sec_industry_trade','بنك / جهة تمويل رسمية',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_other_1','sec_other','مركز شباب / نادٍ',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_other_2','sec_other','مؤسسة ثقافية / مكتبة',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_other_3','sec_other','إدارة / جمعية زراعية',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_other_4','sec_other','موقف / محطة نقل / سكة حديد',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_org_types" ("id","sector_id","label","sort") VALUES ('typ_other_5','sec_other','جهة خدمية عامة أخرى',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_regions" ("id","name","kind","parent_id","sort") VALUES ('reg_eg','مصر','country',NULL,1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_regions" ("id","name","kind","parent_id","sort") VALUES ('reg_giza','محافظة الجيزة','governorate','reg_eg',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_regions" ("id","name","kind","parent_id","sort") VALUES ('reg_hawamdeya_c','مركز الحوامدية','center','reg_giza',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_regions" ("id","name","kind","parent_id","sort") VALUES ('reg_hawamdeya','مدينة الحوامدية','city','reg_hawamdeya_c',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_regions" ("id","name","kind","parent_id","sort") VALUES ('reg_abunomros_c','مركز أبو النمرس','center','reg_giza',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_regions" ("id","name","kind","parent_id","sort") VALUES ('reg_abunomros','مدينة أبو النمرس','city','reg_abunomros_c',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_status_active','status','active','نشطة',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_status_closed','status','closed','مغلقة',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_status_unknown','status','unknown','غير معروفة',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_verification_verified','verification','verified','مؤكدة',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_verification_needs_review','verification','needs_review','تحتاج مراجعة',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_verification_conflict','verification','conflict','معلومات متعارضة',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_statuses" ("id","kind","key","label","sort") VALUES ('st_verification_unverified','verification','unverified','غير مؤكدة',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_phone','phone','هاتف',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_landline','landline','هاتف أرضي',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_mobile','mobile','محمول',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_whatsapp','whatsapp','واتساب',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_email','email','بريد إلكتروني',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_website','website','موقع إلكتروني',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_facebook','facebook','فيسبوك',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "dir_channel_types" ("id","key","label","sort") VALUES ('ch_hotline','hotline','خط ساخن',8) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_icu','icu','رعاية مركزة',1) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_incubator','incubator','حضانة أطفال',2) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_dialysis','dialysis','غسيل كلوي',3) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_surgery','surgery','عمليات جراحية',4) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_state_expense','state_expense','علاج على نفقة الدولة',5) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_insurance','insurance','تأمين صحي',6) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_referral','referral','تحويل طبي',7) ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "health_kinds" ("id","key","label","sort") VALUES ('hk_other','other','أخرى',8) ON CONFLICT DO NOTHING;