CREATE TABLE office_missions (
  id text PRIMARY KEY,
  employee_uid text NOT NULL REFERENCES employees(uid) ON DELETE RESTRICT,
  created_by_uid text NOT NULL,
  destination text NOT NULL,
  purpose text NOT NULL,
  planned_start timestamptz NOT NULL,
  planned_end timestamptz NOT NULL,
  actual_start timestamptz,
  actual_end timestamptz,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','running','submitted','completed','rejected','cancelled')),
  result text NOT NULL DEFAULT '',
  decision_reason text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (planned_end > planned_start),
  CHECK (actual_end IS NULL OR (actual_start IS NOT NULL AND actual_end > actual_start))
);
--> statement-breakpoint
CREATE INDEX office_missions_employee_idx ON office_missions(employee_uid, planned_start DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX office_missions_one_running_idx ON office_missions(employee_uid) WHERE status='running';
--> statement-breakpoint
COMMENT ON TABLE office_missions IS 'poms:backup=replace';
--> statement-breakpoint
UPDATE employees SET permissions=permissions || '["missions.use"]'::jsonb WHERE role<>'member' AND NOT permissions ? 'missions.use';
--> statement-breakpoint
UPDATE employees SET permissions=permissions || '["missions.manage"]'::jsonb WHERE permissions ? 'dashboard.manager' AND NOT permissions ? 'missions.manage';
