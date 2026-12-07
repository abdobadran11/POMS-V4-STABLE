// Bulk SYNTHETIC rows through SQL (made-up names, ids, phones). Used by seed-large.mjs (UI preview database) and by the list tests (their own throw-away database).
// Never call these on a real database: ids are 'syn-…' and the data says it is synthetic.
const first = ['أحمد', 'محمود', 'محمد', 'علي', 'حسن', 'إبراهيم', 'سامي', 'ياسر', 'هاني', 'خالد', 'فاطمة', 'منى', 'سعاد', 'نورا', 'هدى', 'سلمى', 'عمر', 'طارق', 'مصطفى', 'كريم'];
const mid = ['عبد الله', 'سيد', 'رمضان', 'جمال', 'فتحي', 'عادل', 'صلاح', 'مصطفى', 'حسين', 'إسماعيل'];
const fam = ['السيد', 'عبد الحميد', 'الشاذلي', 'منصور', 'الجمال', 'حجازي', 'العطار', 'الصاوي', 'نصار', 'درويش', 'البنا', 'الفخراني'];
const govs = ['المنوفية', 'الغربية', 'القاهرة', 'الجيزة', 'الدقهلية'];
const arr = (a) => `array[${a.map((x) => `'${String(x).replace(/'/g, "''")}'`).join(',')}]`;
const count = async (db, t, where = '') => Number((await db.query(`select count(*) n from ${t} ${where}`)).rows[0].n);

/** Adds citizens until the table holds `total` rows. */
export async function insertCitizens(db, total) {
  const have = await count(db, 'citizens'); if (have >= total) return 0; const base = Number((await db.query('select coalesce(max(seq_number),0) n from citizens')).rows[0].n); const n = total - have;
  await db.query(`insert into citizens (id, seq_number, registration_number, full_name, age, national_id, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, review_notes, registered_by_uid, registered_by_name)
    select 'syn-c-' || (${base} + g), ${base} + g, 'REG-2026-' || lpad((${base} + g)::text, 5, '0'),
      (${arr(first)})[1 + g % ${first.length}] || ' ' || (${arr(mid)})[1 + (g / 7)::int % ${mid.length}] || ' ' || (${arr(fam)})[1 + (g / 3)::int % ${fam.length}], 20 + g % 60,
      '29' || lpad((${base} + g)::text, 12, '0'), '010' || lpad(((${base} + g)::bigint * 7919 % 100000000)::text, 8, '0'), '010' || lpad(((${base} + g)::bigint * 7919 % 100000000)::text, 8, '0'),
      (${arr(govs)})[1 + g % ${govs.length}], 'مركز تجريبي ' || (1 + g % 7), 'قرية تجريبية ' || (1 + g % 9), 'شارع تجريبي ' || (1 + g % 90),
      (array['بيانات كاملة','بيانات كاملة','بانتظار المراجعة','يحتاج استكمال بيانات'])[1 + g % 4], 'استيراد', 'بيانات اصطناعية للمعاينة فقط', 'u0', 'النظام'
    from generate_series(1, ${n}) g on conflict do nothing`);
  return n;
}

/** Adds requests (each linked to a citizen and an active ministry) until the table holds `total` rows. Needs citizens and ministries to exist. */
export async function insertRequests(db, total) {
  const have = await count(db, 'requests'); if (have >= total) return 0; const n = total - have;
  await db.query(`with m as (select id, name, row_number() over (order by id) rn, count(*) over () cnt from ministries where is_active), c as (select id, full_name, national_id, phone, row_number() over (order by id) rn, count(*) over () cnt from citizens),
    ins as (insert into requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, citizen_national_id, citizen_phone, ministry_id, ministry_name, status, priority, created_by_uid, created_by_name, submission_date)
      select 'syn-r-' || (${have} + g), 'REQ-SYN-' || (${have} + g), case when g % 4 = 0 then 'صادر' else 'وارد' end, t, t || ' تجريبي رقم ' || (${have} + g), 'طلب اصطناعي لأغراض معاينة الواجهة فقط.', c.id, c.full_name, c.national_id, c.phone, m.id, m.name,
        (array['جديد','قيد المراجعة','قيد التنفيذ','بانتظار رد الوزارة','مكتمل','مرفوض'])[1 + g % 6], (array['عادي','عادي','عاجل'])[1 + g % 3], 'u0', 'النظام', to_char(date '2026-12-03' - (g % 320), 'YYYY-MM-DD')
      from generate_series(1, ${n}) g cross join lateral (select (array['شكوى','طلب','تزكية','علاج','وظيفة','خدمة عامة'])[1 + g % 6] t) tt
      join m on m.rn = 1 + g % m.cnt join c on c.rn = 1 + (g * 13) % c.cnt returning id, ministry_id, request_number)
    insert into request_ministries (request_id, ministry_id, ministry_request_number) select id, ministry_id, request_number from ins on conflict do nothing`);
  return n;
}

/** Adds archive index rows (no files) until there are `total` synthetic ones. */
export async function insertArchive(db, total) {
  const have = await count(db, 'archive_docs', "where source_type = 'synthetic'"); if (have >= total) return 0;
  const ms = (await db.query('select name from ministries order by id limit 60')).rows.map((r) => r.name); if (!ms.length) ms.push('جهة اصطناعية');
  await db.query(`insert into archive_docs (id, archive_path, rel_file_path, month_folder, request_type, ministry_id, ministry_name, request_id, request_number, citizen_id, citizen_name, file_name, file_format, mime_type, file_size, uploaded_by_uid, uploaded_by_name, source_type)
    select 'syn-' || g, 'أرشيف اصطناعي/' || to_char(date '2026-01-01' + (g % 330), 'YYYY-MM'), 'syn/' || g || '.pdf', to_char(date '2026-01-01' + (g % 330), 'YYYY-MM'), (array['شكوى','طلب','تزكية','علاج','وظيفة','خدمة عامة'])[1 + g % 6], '', (${arr(ms)})[1 + g % ${ms.length}], '', 'REQ-SYN-' || g, '', 'مواطن اصطناعي ' || g, 'مستند اصطناعي ' || g || '.pdf', 'pdf', 'application/pdf', 1000 + g, 'u0', 'النظام', 'synthetic' from generate_series(${have + 1}, ${total}) g on conflict do nothing`);
  return total - have;
}

/** Smart-archive index: 20 folders and `total` made-up documents spread over them (and the root). Index rows only (no files on disk). Ids/numbers are 'SYN-DMS-…'. */
export async function insertDms(db, total) {
  const have = await count(db, 'dms_documents', "where archive_no like 'SYN-DMS-%'"); if (have >= total) return 0; const n = total - have;
  for (let i = 1; i <= 20; i++) await db.query(`insert into dms_folders (id, parent_id, name, path) select id, null, $1, '/' || id || '/' from (select gen_random_uuid() id) x where not exists (select 1 from dms_folders where name = $1 and parent_id is null)`, [`مجلد اصطناعي ${i}`]);
  await db.query(`with f as (select id, path, row_number() over (order by name) rn from dms_folders where name like 'مجلد اصطناعي %' and parent_id is null)
    insert into dms_documents (id, archive_no, folder_id, folder_path, name, ext, mime, size, sha256, title, owner_uid, owner_name, index_status, created_at, updated_at)
    select gen_random_uuid(), 'SYN-DMS-' || (${have} + g), f.id, coalesce(f.path, '/'), 'مستند اصطناعي ' || (${have} + g) || '.pdf', 'pdf', 'application/pdf', 20000 + g * 37 % 900000, md5((${have} + g)::text), 'مستند اصطناعي ' || (${have} + g), 'syn', 'بيانات اصطناعية', 'done', now() - ((${have} + g) || ' minutes')::interval, now()
    from generate_series(1, ${n}) g left join f on f.rn = (g % 21)`);
  return n;
}

/** Trash items (with a payload each) and audit log rows, made up, for the admin screens. Ids are 'syn-t-…' / 'syn-al-…'. */
export async function insertAdminRows(db, trash, audit) {
  const t0 = await count(db, 'trash_items', "where id like 'syn-t-%'"); if (t0 < trash) await db.query(`insert into trash_items (id, entity_type, entity_id, title, subtitle, payload, deleted_by_uid, deleted_by_name, deleted_by_job_title, deleted_by_role, deleted_at)
    select 'syn-t-' || (${t0} + g), (array['citizen','request','ministry','archive'])[1 + g % 4], 'x-' || g, 'محذوف اصطناعي ' || (${t0} + g), 'فرعي ' || g, jsonb_build_object('big', repeat('x', 3000)), 'u1', 'موظف الحذف', 'مسمى', 'employee', now() - ((${t0} + g) || ' minutes')::interval from generate_series(1, ${trash - t0}) g`);
  const a0 = await count(db, 'audit_logs', "where id like 'syn-al-%'"); if (a0 < audit) await db.query(`insert into audit_logs (id, actor_uid, actor_username, actor_name, action, module, target_type, target_id, details, created_at)
    select 'syn-al-' || (${a0} + g), 'u1', 'syn', 'موظف اصطناعي', (array['تسجيل دخول','تعديل مواطن','إضافة طلب','تصدير','حذف'])[1 + g % 5], (array['citizens','requests','auth','archive'])[1 + g % 4], 'x', 'id-' || g, 'تفاصيل حدث اصطناعي رقم ' || (${a0} + g), now() - ((${a0} + g) || ' seconds')::interval from generate_series(1, ${audit - a0}) g`);
}
