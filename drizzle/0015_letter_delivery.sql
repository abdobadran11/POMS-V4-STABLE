ALTER TABLE corr_issues
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancelled_by_uid text,
  ADD COLUMN cancelled_by_name text,
  ADD COLUMN cancellation_reason text,
  ADD COLUMN delivered_at timestamptz,
  ADD COLUMN delivered_by_uid text,
  ADD COLUMN delivered_by_name text,
  ADD COLUMN delivery_name text,
  ADD COLUMN delivery_mime text,
  ADD COLUMN delivery_bytes bytea;
