ALTER TABLE corr_issues
  ADD COLUMN follow_up_due_on date,
  ADD COLUMN follow_up_changed_at timestamptz,
  ADD COLUMN follow_up_changed_by_uid text,
  ADD COLUMN follow_up_changed_by_name text;
