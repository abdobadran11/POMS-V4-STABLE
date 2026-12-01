// Column list shared by the document queries (kept in one place so every query returns the same shape).
export const DOC_COLS_SQL = `d.id, d.archive_no, d.folder_id, d.folder_path, d.name, d.ext, d.mime, d.size::float8 AS size, d.sha256, d.title, d.description, d.category, d.doc_type, d.keywords,
  d.confidentiality, d.doc_date, d.issue_no, d.ministry_id, d.status, d.locked, d.source, d.version, d.owner_uid, d.owner_name, d.index_status, d.index_error, d.summary,
  d.source_modified_at, d.created_at, d.updated_at, d.deleted_at`;
