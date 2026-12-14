-- Synthetic data as an office running 4.3 before migration 0024 would have it: citizens, ministries and requests that have NO folder in the organised archive yet.
-- psql variables: n_cit (citizens), n_min (ministries), n_req (extra requests). Files of the classic archive are created on disk by the runner (a/legacy-paper.pdf, a/legacy-reply.pdf).
INSERT INTO citizens (id, seq_number, registration_number, full_name, age, national_id, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name)
SELECT 'as-c' || g, 9000 + g, 'ASL-' || lpad(g::text, 5, '0'), 'مواطن اصطناعي ' || g, 20 + (g % 50), (29000000000000 + g)::text, '0100' || lpad(g::text, 7, '0'), '0100' || lpad(g::text, 7, '0'), 'الجيزة', 'الحوامدية',
       'قرية ' || (g % 9), 'عنوان اصطناعي رقم ' || g, 'معتمد', 'استقبال المكتب', 'u0', 'سجل قديم' FROM generate_series(1, :n_cit) g;
INSERT INTO ministries (id, name, code, sector, contact_person, phone)
SELECT 'as-m' || g, 'جهة اصطناعية ' || g, 'ASM-' || lpad(g::text, 3, '0'), CASE WHEN g % 2 = 0 THEN 'خدمي' ELSE 'سيادي' END, 'مسؤول ' || g, '0200' || lpad(g::text, 6, '0') FROM generate_series(1, :n_min) g;
-- :n_req requests, alternating incoming / outgoing, each with a ministry link and a "created" history row
INSERT INTO requests (id, request_number, direction, wared_number, sader_number, request_type, title, description, citizen_id, citizen_name, ministry_id, ministry_name, status, priority, created_by_uid, created_by_name, submission_date, handwritten_attachments)
SELECT 'as-r' || g, 'REQ-2025-' || lpad((100 + g)::text, 5, '0'), CASE WHEN g % 2 = 0 THEN 'صادر' ELSE 'وارد' END, CASE WHEN g % 2 = 0 THEN '' ELSE 'WAR-2025-' || lpad((100 + g)::text, 5, '0') END,
       CASE WHEN g % 2 = 0 THEN 'SAD-2025-' || lpad((100 + g)::text, 5, '0') ELSE '' END, 'علاج', 'طلب اصطناعي قديم ' || g, 'وصف الطلب القديم ' || g, 'as-c' || (1 + (g % :n_cit)), 'مواطن اصطناعي ' || (1 + (g % :n_cit)),
       'as-m' || (1 + (g % :n_min)), 'جهة اصطناعية ' || (1 + (g % :n_min)), CASE WHEN g % 5 = 0 THEN 'مكتمل' ELSE 'جديد' END, 'عادي', 'u0', 'سجل قديم', '2025-0' || (1 + g % 9) || '-1' || (g % 9), '[]'
FROM generate_series(1, :n_req) g;
INSERT INTO request_ministries (id, request_id, ministry_id, ministry_name, ministry_request_number, dispatch_status)
SELECT 'as-rm' || g, 'as-r' || g, 'as-m' || (1 + (g % :n_min)), 'جهة اصطناعية ' || (1 + (g % :n_min)), 'REQ-2025-' || lpad((100 + g)::text, 5, '0') || '-01', 'not_sent' FROM generate_series(1, :n_req) g;
INSERT INTO request_history (id, request_id, request_number, from_status, to_status, action_note, actor_uid, actor_name)
SELECT 'as-h' || g, 'as-r' || g, 'REQ-2025-' || lpad((100 + g)::text, 5, '0'), 'جديد', 'جديد', 'إنشاء معاملة ' || CASE WHEN g % 2 = 0 THEN 'صادر' ELSE 'وارد' END, 'u0', 'سجل قديم' FROM generate_series(1, :n_req) g;
-- one more history row (a status change) for the closed ones
INSERT INTO request_history (id, request_id, request_number, from_status, to_status, action_note, actor_uid, actor_name)
SELECT 'as-h2-' || g, 'as-r' || g, 'REQ-2025-' || lpad((100 + g)::text, 5, '0'), 'جديد', 'مكتمل', 'تم الإنجاز', 'u0', 'سجل قديم' FROM generate_series(1, :n_req) g WHERE g % 5 = 0;
-- classic-archive scans of request 1: a paper brought by the citizen and a reply of the ministry (files are created on disk by the runner)
INSERT INTO archive_docs (id, archive_path, relative_sub_path, rel_file_path, month_folder, request_type, ministry_id, ministry_name, request_id, request_number, citizen_id, citizen_name, file_name, file_format, mime_type, file_size, uploaded_by_uid, uploaded_by_name, notes, source_type)
SELECT 'as-ad1', 'a', '', 'a/legacy-paper.pdf', '2025-02', 'علاج', 'as-m2', 'جهة اصطناعية 2', 'as-r1', 'REQ-2025-00101', 'as-c2', 'مواطن اصطناعي 2', 'طلب_يدوي_قديم.pdf', 'pdf', 'application/pdf', 30, 'u0', 'سجل قديم', 'صورة الطلب المكتوب بخط اليد (REQ-2025-00101)', 'manual' WHERE :n_req >= 1;
INSERT INTO archive_docs (id, archive_path, relative_sub_path, rel_file_path, month_folder, request_type, ministry_id, ministry_name, request_id, request_number, citizen_id, citizen_name, file_name, file_format, mime_type, file_size, uploaded_by_uid, uploaded_by_name, notes, source_type)
SELECT 'as-ad2', 'a', '', 'a/legacy-reply.pdf', '2025-02', 'علاج', 'as-m2', 'جهة اصطناعية 2', 'as-r1', 'REQ-2025-00101', 'as-c2', 'مواطن اصطناعي 2', 'رد_الوزارة_قديم.pdf', 'pdf', 'application/pdf', 30, 'u0', 'سجل قديم', 'نسخة خطاب / رد الوزارة الرسمي (REQ-2025-00101)', 'manual' WHERE :n_req >= 1;
