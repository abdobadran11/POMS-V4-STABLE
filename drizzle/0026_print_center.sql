-- Print centre (V4.3): visual A4 documents, templates and letterheads. ADDITIVE ONLY: no existing table or row is changed; the old letters screen's tables (printed_docs, corr_*) keep working as they are.
-- (migration number 0026 is reserved for this feature; the journal was checked: the last applied entry before it is 0024)
-- A document's content is a ProseMirror JSON tree (validated by src/lib/printDoc.ts: only whitelisted node / mark types, never HTML). Final documents are stored ONCE in the organised archive (dms_documents) and shown in the folders by links.
CREATE TABLE IF NOT EXISTS print_letterheads (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'digital',
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  logo bytea,
  logo_mime text NOT NULL DEFAULT '',
  artwork bytea,
  is_default boolean NOT NULL DEFAULT false,
  created_by_uid text NOT NULL DEFAULT '',
  created_by_name text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT print_letterheads_kind_chk CHECK (kind IN ('digital','preprinted'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_letterheads_live_idx ON print_letterheads (name) WHERE deleted_at IS NULL;
--> statement-breakpoint
COMMENT ON TABLE print_letterheads IS 'poms:backup=replace';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS print_templates (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'letter',
  content jsonb NOT NULL,
  letterhead_id uuid,
  created_by_uid text NOT NULL DEFAULT '',
  created_by_name text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_templates_live_idx ON print_templates (updated_at DESC) WHERE deleted_at IS NULL;
--> statement-breakpoint
COMMENT ON TABLE print_templates IS 'poms:backup=replace';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS print_counters (
  year integer PRIMARY KEY,
  last_value integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
COMMENT ON TABLE print_counters IS 'poms:backup=replace';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS print_documents (
  id uuid PRIMARY KEY,
  reference_number text,
  title text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft',
  content jsonb NOT NULL,
  content_version integer NOT NULL DEFAULT 1,
  search_text text NOT NULL DEFAULT '',
  template_id text,
  letterhead_id uuid,
  paper text NOT NULL DEFAULT 'digital',
  request_id text NOT NULL DEFAULT '',
  ministry_link_id text NOT NULL DEFAULT '',
  citizen_id text NOT NULL DEFAULT '',
  ministry_id text NOT NULL DEFAULT '',
  field_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  final_content jsonb,
  final_sha256 text NOT NULL DEFAULT '',
  final_size integer NOT NULL DEFAULT 0,
  dms_document_id uuid,
  dms_folder_id uuid,
  print_count integer NOT NULL DEFAULT 0,
  last_printed_at timestamptz,
  created_by_uid text NOT NULL,
  created_by_name text NOT NULL DEFAULT '',
  finalized_by_uid text NOT NULL DEFAULT '',
  finalized_by_name text NOT NULL DEFAULT '',
  finalized_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT print_documents_status_chk CHECK (status IN ('draft','final','printed')),
  CONSTRAINT print_documents_paper_chk CHECK (paper IN ('digital','preprinted','plain'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS print_documents_ref_uidx ON print_documents (reference_number) WHERE reference_number IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS print_documents_dms_uidx ON print_documents (dms_document_id) WHERE dms_document_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_documents_list_idx ON print_documents (status, updated_at DESC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_documents_owner_idx ON print_documents (created_by_uid, updated_at DESC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_documents_request_idx ON print_documents (request_id) WHERE request_id <> '';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_documents_citizen_idx ON print_documents (citizen_id) WHERE citizen_id <> '';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS print_documents_ministry_idx ON print_documents (ministry_id) WHERE ministry_id <> '';
--> statement-breakpoint
COMMENT ON TABLE print_documents IS 'poms:backup=replace';
--> statement-breakpoint
-- the history of a document's content (an earlier version can be opened and copied; nothing is rewritten)
CREATE TABLE IF NOT EXISTS print_document_versions (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES print_documents(id) ON DELETE CASCADE,
  version integer NOT NULL,
  title text NOT NULL DEFAULT '',
  content jsonb NOT NULL,
  reason text NOT NULL DEFAULT '',
  saved_by_uid text NOT NULL DEFAULT '',
  saved_by_name text NOT NULL DEFAULT '',
  saved_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT print_document_versions_uq UNIQUE (document_id, version)
);
--> statement-breakpoint
COMMENT ON TABLE print_document_versions IS 'poms:backup=replace';
--> statement-breakpoint
-- every printed copy of a final document: same reference number, a new copy number and code each time (the archive keeps the one document)
CREATE TABLE IF NOT EXISTS print_copies (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES print_documents(id) ON DELETE CASCADE,
  copy_no integer NOT NULL,
  code text NOT NULL,
  sha256 text NOT NULL,
  pdf_bytes bytea,
  issued_by_uid text NOT NULL DEFAULT '',
  issued_by_name text NOT NULL DEFAULT '',
  issued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT print_copies_no_uq UNIQUE (document_id, copy_no),
  CONSTRAINT print_copies_code_uq UNIQUE (code)
);
--> statement-breakpoint
COMMENT ON TABLE print_copies IS 'poms:backup=replace';
--> statement-breakpoint
-- per-employee state of the screen (the short tour is shown once)
CREATE TABLE IF NOT EXISTS print_user_state (
  uid text PRIMARY KEY,
  tour_done_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
COMMENT ON TABLE print_user_state IS 'poms:backup=replace';
