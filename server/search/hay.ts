// Search "haystack" expressions: ONE definition per table, used by the engine AND by drizzle/0007 (trigram indexes use the identical expression,
// so the planner can use them). All go through poms_norm(): Arabic-aware normalisation (alef/yaa/taa forms, tashkeel, tatweel, Arabic-Indic digits).
const c = (x: string) => `coalesce(${x}, '')`;
const join = (cols: string[]) => cols.map(c).join(` || ' ' || `);
export const HAY = {
  citizens: join(['full_name', 'national_id', 'phone', 'registration_number', 'governorate', 'center', 'village']),
  requests: join(['request_number', 'title', 'citizen_name', 'citizen_national_id', 'ministry_name', 'sader_number', 'wared_number', 'request_type', 'status', 'description']),
  ministries: join(['name', 'code', 'sector']), dir_orgs: join(['name', 'address']),
  printed_docs: join(['title', 'reference_number', 'citizen_name', 'ministry_name', 'rendered_content']),
  employees: join(['full_name', 'username', 'job_title', 'department']),
  secretariats: join(['name', 'code', 'description']),
  chat_messages: join(['body']),
  notifications: join(['title', 'message']),
  audit_logs: join(['action', 'module', 'actor_name', 'details']),
  dms_folders: join(['name']),
  archive_docs: join(['file_name', 'archive_path', 'ministry_name', 'citizen_name', 'request_number', 'notes']),
} as const;
export const norm = (expr: string) => `public.poms_key(${expr})`; // ASCII key of the normalised text (see drizzle/0007): same expression as the trigram indexes
const KEY_SRC = 'ءابتثجحخدذرزسشصضطظعغفقكلمنهوي'; const KEY_TGT = 'aabccdefgghijklmnnopqrstuvwxy';
/** JS twin of the SQL poms_key(): maps an already-normalised Arabic token to its ASCII key. */
export const toKey = (s: string) => [...s].map((c) => { const i = KEY_SRC.indexOf(c); return i >= 0 ? KEY_TGT[i] : c; }).join('');

/** Short fields only (names, titles, numbers): the typo-tolerant pass compares WORDS with levenshtein, so long descriptions are left out to keep it cheap.
 *  (pg_trgm similarity cannot be used for this: on clusters created with the C locale it ignores non-ASCII letters, i.e. all Arabic.) */
export const FUZZY_HAY = {
  citizens: join(['full_name', 'registration_number', 'governorate']), requests: join(['title', 'citizen_name', 'ministry_name', 'request_number']), ministries: join(['name']), dir_orgs: join(['name']),
  printed_docs: join(['title', 'citizen_name', 'ministry_name']), employees: join(['full_name', 'job_title']), secretariats: join(['name']), chat_messages: join(['body']),
  notifications: join(['title']), audit_logs: join(['action', 'actor_name']), dms_folders: join(['name']), archive_docs: join(['file_name', 'ministry_name', 'citizen_name']),
} as const;
