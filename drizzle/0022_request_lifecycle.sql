-- Request lifecycle: every registered request (incoming or outgoing) gets its own PDF in the Smart Archive and appears as correspondence of its direction,
-- marked kind='request' so it is never mistaken for an official letter. request_archive remembers the state of each request's archive copy so a crashed
-- or failed run is resumed (never duplicated) and old requests are back-filled exactly once. No existing row of requests / corr_docs is changed.
ALTER TABLE corr_docs ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'letter';
--> statement-breakpoint
ALTER TABLE corr_docs ADD CONSTRAINT corr_docs_kind_chk CHECK (kind IN ('letter','request'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS request_archive (
  request_id text PRIMARY KEY,
  request_number text NOT NULL,
  document_id text,
  sha256 text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_error text NOT NULL DEFAULT '',
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT request_archive_status_chk CHECK (status IN ('pending','archived','failed','suspended'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS request_archive_doc_uidx ON request_archive (document_id) WHERE document_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS request_archive_status_idx ON request_archive (status, next_attempt_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS corr_docs_request_idx ON corr_docs (request_id) WHERE request_id IS NOT NULL;
