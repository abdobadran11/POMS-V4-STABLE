CREATE TABLE "whatsapp_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"template_type" text DEFAULT 'custom' NOT NULL,
	"body" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_by_uid" text DEFAULT '' NOT NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"updated_by_uid" text DEFAULT '' NOT NULL,
	"updated_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD COLUMN "request_type" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD COLUMN "created_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD COLUMN "updated_by_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Data: "purpose" used to hold the request type a group is limited to; move it to request_type so purpose becomes free text.
UPDATE "whatsapp_groups" SET "request_type" = "purpose" WHERE "purpose" NOT IN ('general', '');--> statement-breakpoint
UPDATE "whatsapp_groups" SET "purpose" = '';--> statement-breakpoint
UPDATE "whatsapp_groups" SET "group_type" = 'custom' WHERE "group_type" = 'entity';--> statement-breakpoint
UPDATE "whatsapp_groups" g SET "created_by_name" = e."full_name" FROM "employees" e WHERE e."uid" = g."created_by_uid";--> statement-breakpoint
UPDATE "whatsapp_groups" g SET "updated_by_name" = e."full_name" FROM "employees" e WHERE e."uid" = g."updated_by_uid";--> statement-breakpoint
-- Keep today's behaviour for existing staff: whoever can view requests can view and open WhatsApp groups (revocable per employee).
UPDATE "employees" SET "permissions" = "permissions" || '["whatsapp.view","whatsapp.open"]'::jsonb
  WHERE "permissions" ? 'requests.view' AND NOT ("permissions" ? 'whatsapp.view');--> statement-breakpoint
INSERT INTO "whatsapp_templates" ("id", "name", "template_type", "body", "is_system") VALUES
('tpl-follow-up', 'متابعة طلب', 'follow_up', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،
نرجو التكرم بالإفادة بشأن الطلب رقم {رقم_الطلب}، والصادر برقم {رقم_الصادر} بتاريخ {تاريخ_الصادر}.
موضوع الطلب: {موضوع_الطلب}
وتفضلوا بقبول فائق الاحترام.
مكتب النائب محمد كليب', true),
('tpl-new-request', 'إرسال طلب جديد', 'new_request', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،
نحيل إليكم طلب المواطن/ {اسم_المواطن} المقيد لدينا برقم {رقم_الطلب}، والصادر برقم {رقم_الصادر} بتاريخ {تاريخ_الصادر}.
موضوع الطلب: {موضوع_الطلب}
نرجو التكرم بالنظر واتخاذ اللازم وإفادتنا.
مكتب النائب محمد كليب', true),
('tpl-urgent', 'استعجال الرد', 'urgent', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،
نرجو التكرم بسرعة الإفادة بشأن الطلب رقم {رقم_الطلب} (الصادر برقم {رقم_الصادر} بتاريخ {تاريخ_الصادر})، نظراً لأهميته وحاجة المواطن العاجلة.
موضوع الطلب: {موضوع_الطلب}
وتفضلوا بقبول فائق الاحترام.
مكتب النائب محمد كليب', true),
('tpl-outgoing-letter', 'متابعة خطاب صادر', 'outgoing_letter', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،
نتابع مع سيادتكم الخطاب الصادر من مكتبنا برقم {رقم_الصادر} بتاريخ {تاريخ_الصادر} بشأن: {موضوع_الطلب}.
نرجو التكرم بإفادتنا بما تم.
مكتب النائب محمد كليب', true),
('tpl-status-inquiry', 'الاستفسار عن حالة الطلب', 'status_inquiry', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،
نرجو التكرم بإفادتنا بالموقف الحالي للطلب رقم {رقم_الطلب} (الصادر برقم {رقم_الصادر}).
موضوع الطلب: {موضوع_الطلب}
مع خالص الشكر والتقدير.
مكتب النائب محمد كليب', true),
('tpl-citizen-reply', 'إبلاغ المواطن بوصول الرد', 'citizen_reply', 'السلام عليكم أ/ {اسم_المواطن}،
نحيطكم علماً بوصول رد {اسم_الوزارة} بشأن طلبكم رقم {رقم_الطلب} الخاص بـ: {موضوع_الطلب}.
يرجى التواصل مع مكتب النائب محمد كليب لمعرفة التفاصيل.', true),
('tpl-missing-docs', 'طلب استكمال المستندات', 'missing_docs', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،
نرجو التكرم بإفادتنا بالمستندات المطلوب استكمالها للطلب رقم {رقم_الطلب} (الصادر برقم {رقم_الصادر})، حتى نتمكن من استيفائها.
موضوع الطلب: {موضوع_الطلب}
مكتب النائب محمد كليب', true),
('tpl-custom', 'رسالة مخصصة', 'custom', 'السادة مسؤولي {اسم_الوزارة}
تحية طيبة وبعد،

مكتب النائب محمد كليب', true)
ON CONFLICT ("id") DO NOTHING;
