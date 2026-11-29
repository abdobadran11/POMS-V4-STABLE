CREATE TABLE "request_ministries" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"request_id" text NOT NULL,
	"ministry_id" text NOT NULL,
	"ministry_name" text DEFAULT '' NOT NULL,
	"ministry_request_number" text NOT NULL,
	"dispatch_status" text DEFAULT 'not_sent' NOT NULL,
	"sent_at" timestamp,
	"sent_by_uid" text,
	"sent_by_name" text,
	"official_response" text,
	"reply_attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"action_note" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "request_ministries" ADD CONSTRAINT "request_ministries_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_ministries" ADD CONSTRAINT "request_ministries_ministry_id_ministries_id_fk" FOREIGN KEY ("ministry_id") REFERENCES "public"."ministries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_ministries_request_idx" ON "request_ministries" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "request_ministries_ministry_idx" ON "request_ministries" USING btree ("ministry_id");--> statement-breakpoint
CREATE INDEX "request_ministries_status_idx" ON "request_ministries" USING btree ("dispatch_status");--> statement-breakpoint
CREATE UNIQUE INDEX "request_ministries_request_ministry_unique" ON "request_ministries" USING btree ("request_id","ministry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "request_ministries_ministry_request_number_unique" ON "request_ministries" USING btree ("ministry_request_number");