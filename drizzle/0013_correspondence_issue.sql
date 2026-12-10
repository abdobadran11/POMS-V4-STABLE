CREATE TABLE corr_issues (
  id text PRIMARY KEY,
  tracking_number text NOT NULL UNIQUE,
  document_id text NOT NULL UNIQUE,
  ministry_link_id text,
  ministry_name text NOT NULL,
  letter jsonb NOT NULL,
  issued_by_uid text NOT NULL,
  issued_by_name text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  sent_method text,
  sent_note text,
  sent_by_uid text,
  sent_by_name text
);
--> statement-breakpoint
CREATE TABLE corr_issue_copies (
  code text PRIMARY KEY,
  issue_id text NOT NULL REFERENCES corr_issues(id),
  sha256 text NOT NULL,
  issued_by_uid text NOT NULL,
  issued_by_name text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX corr_issue_copies_issue_idx ON corr_issue_copies (issue_id);
--> statement-breakpoint
ALTER TABLE corr_replies ADD COLUMN received_at timestamptz, ADD COLUMN registered_at timestamptz,
  ADD COLUMN registered_by_uid text, ADD COLUMN registered_by_name text;
