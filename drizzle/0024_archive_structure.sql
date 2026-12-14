-- Organised electronic archive: one folder per citizen / ministry, request files with a step log, daily archives, e-form replies. ADDITIVE ONLY.
-- archive_items remembers the state of every automatic item (folder, card, log, daily document...) so a failed or interrupted run is resumed (never duplicated)
-- and the back-fill of existing citizens / ministries / requests can run any number of times with the same result (same pattern as request_archive, 0022).
-- request_steps is the append-only journal of what happened to a request; the step-log PDF in the Smart Archive is rendered from it.
CREATE TABLE IF NOT EXISTS archive_items (
  kind text NOT NULL,
  ref text NOT NULL,
  folder_id uuid,
  document_id uuid,
  fingerprint text NOT NULL DEFAULT '',
  sha256 text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_error text NOT NULL DEFAULT '',
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT archive_items_pk PRIMARY KEY (kind, ref),
  CONSTRAINT archive_items_status_chk CHECK (status IN ('pending','archived','failed','suspended'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS archive_items_doc_uidx ON archive_items (document_id) WHERE document_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS archive_items_status_idx ON archive_items (status, next_attempt_at);
--> statement-breakpoint
COMMENT ON TABLE archive_items IS 'poms:backup=replace';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS request_steps (
  id uuid PRIMARY KEY,
  request_id text NOT NULL,
  step_key text NOT NULL,
  kind text NOT NULL,
  label text NOT NULL,
  details text NOT NULL DEFAULT '',
  actor_uid text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT request_steps_key_uq UNIQUE (request_id, step_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS request_steps_request_idx ON request_steps (request_id, occurred_at);
--> statement-breakpoint
COMMENT ON TABLE request_steps IS 'poms:backup=replace';
--> statement-breakpoint
-- a recorded step is never changed afterwards (a correction is a new step)
CREATE OR REPLACE FUNCTION request_steps_no_update() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'request_steps is append-only'; END; $$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS request_steps_no_update ON request_steps;
--> statement-breakpoint
CREATE TRIGGER request_steps_no_update BEFORE UPDATE ON request_steps FOR EACH ROW EXECUTE FUNCTION request_steps_no_update();
-- (a document shown in several folders uses dms_links with target_type = 'folder'; dms_links_target_idx from 0006 already serves that lookup)
