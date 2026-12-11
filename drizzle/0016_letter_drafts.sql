CREATE TABLE corr_letter_drafts (
  owner_uid text NOT NULL,
  id uuid NOT NULL,
  content jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_uid, id)
);
--> statement-breakpoint
CREATE INDEX corr_letter_drafts_owner_updated_idx ON corr_letter_drafts (owner_uid, updated_at DESC);
