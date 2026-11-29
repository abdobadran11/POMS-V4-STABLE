CREATE TABLE "account_recovery_keys" (
	"employee_uid" text PRIMARY KEY NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_recovery_keys" ADD CONSTRAINT "account_recovery_keys_employee_uid_employees_uid_fk" FOREIGN KEY ("employee_uid") REFERENCES "public"."employees"("uid") ON DELETE cascade ON UPDATE no action;