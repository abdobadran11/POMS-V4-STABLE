CREATE TABLE "whatsapp_groups" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"group_type" text DEFAULT 'ministry' NOT NULL,
	"entity_name" text DEFAULT '' NOT NULL,
	"ministry_id" text,
	"purpose" text DEFAULT 'general' NOT NULL,
	"invite_url" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by_uid" text NOT NULL,
	"updated_by_uid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD CONSTRAINT "whatsapp_groups_ministry_id_ministries_id_fk" FOREIGN KEY ("ministry_id") REFERENCES "public"."ministries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_groups_ministry_idx" ON "whatsapp_groups" USING btree ("ministry_id");--> statement-breakpoint
CREATE INDEX "whatsapp_groups_type_idx" ON "whatsapp_groups" USING btree ("group_type");--> statement-breakpoint
CREATE INDEX "whatsapp_groups_active_idx" ON "whatsapp_groups" USING btree ("is_active");