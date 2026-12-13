-- T04 live presence permissions. Accounts keep their stored permission list, so existing accounts are back-filled once:
-- everyone but members may see their own presence; whoever could already see the executive dashboard keeps seeing everyone's (T02 behaviour); secretariat leaders get their own secretariat.
UPDATE employees SET permissions=permissions || '["presence.self"]'::jsonb WHERE role<>'member' AND NOT permissions ? 'presence.self';
--> statement-breakpoint
UPDATE employees SET permissions=permissions || '["presence.all"]'::jsonb WHERE permissions ? 'dashboard.manager' AND NOT permissions ? 'presence.all';
--> statement-breakpoint
UPDATE employees SET permissions=permissions || '["presence.team"]'::jsonb WHERE role='secretariat_leader' AND NOT permissions ? 'presence.team' AND NOT permissions ? 'presence.all';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_logs_module_created_idx ON audit_logs(module, created_at DESC);
