CREATE TABLE app_activity_days (
  employee_uid text NOT NULL REFERENCES employees(uid) ON DELETE CASCADE,
  local_day text NOT NULL,
  active_ranges jsonb NOT NULL DEFAULT '[]'::jsonb,
  idle_ranges jsonb NOT NULL DEFAULT '[]'::jsonb,
  active_seconds integer NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  idle_seconds integer NOT NULL DEFAULT 0 CHECK (idle_seconds >= 0),
  PRIMARY KEY (employee_uid, local_day)
);
--> statement-breakpoint
COMMENT ON TABLE app_activity_days IS 'poms:backup=replace';
