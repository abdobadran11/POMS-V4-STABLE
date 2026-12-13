-- T04 live presence permissions. Accounts keep their stored permission list, so existing accounts are back-filled once:
-- everyone but members may see their own presence; wide visibility (presence.all) is back-filled ONLY for the administrative roles that already held dashboard.manager
-- (secretary_general, office_owner, super_admin): a custom account of any other role that happens to hold dashboard.manager must NOT silently become a viewer of everyone (owner decision 2026-12-13);
-- secretariat leaders get their own secretariat (presence.team). Everybody else stays on presence.self. 0021 has only ever run on temporary development databases (rc.3 stops at 0018).
UPDATE employees SET permissions=permissions || '["presence.self"]'::jsonb WHERE role<>'member' AND NOT permissions ? 'presence.self';
--> statement-breakpoint
UPDATE employees SET permissions=permissions || '["presence.all"]'::jsonb WHERE permissions ? 'dashboard.manager' AND role IN ('secretary_general','office_owner','super_admin') AND NOT permissions ? 'presence.all';
--> statement-breakpoint
UPDATE employees SET permissions=permissions || '["presence.team"]'::jsonb WHERE role='secretariat_leader' AND NOT permissions ? 'presence.team' AND NOT permissions ? 'presence.all';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_logs_module_created_idx ON audit_logs(module, created_at DESC);
