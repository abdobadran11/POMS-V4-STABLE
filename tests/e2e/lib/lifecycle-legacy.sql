-- Synthetic requests as an office running 4.2.x would have them (schema before migration 0022): incoming, outgoing, with a ministry link, a classic-archive attachment and a printed letter.
INSERT INTO citizens (id, seq_number, registration_number, full_name, national_id, phone, governorate, center, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name)
 VALUES ('legacy-c1', 9001, 'LEG-0001', 'مواطن قديم أول', '29001011234567', '01000000001', 'الجيزة', 'الحوامدية', 'عنوان قديم', 'معتمد', 'office', 'u0', 'قديم'),
        ('legacy-c2', 9002, 'LEG-0002', 'مواطن قديم ثان', '29001011234568', '01000000002', 'الجيزة', 'الحوامدية', 'عنوان قديم 2', 'معتمد', 'office', 'u0', 'قديم');
INSERT INTO ministries (id, name, code, sector) VALUES ('legacy-m1', 'وزارة اصطناعية قديمة', 'LEG-M1', 'خدمي');
INSERT INTO requests (id, request_number, direction, wared_number, sader_number, request_type, title, description, citizen_id, citizen_name, ministry_id, ministry_name, status, priority, created_by_uid, created_by_name, submission_date, handwritten_attachments)
 VALUES ('legacy-r1', 'REQ-2025-00001', 'وارد', 'WAR-2025-00001', '', 'علاج', 'طلب علاج قديم', 'وصف الطلب الوارد القديم', 'legacy-c1', 'مواطن قديم أول', 'legacy-m1', 'وزارة اصطناعية قديمة', 'جديد', 'عادي', 'u0', 'قديم', '2025-03-05',
         '[{"id":"legacy-att1","requestId":"legacy-r1","kind":"handwritten_request","fileName":"طلب_يدوي_قديم.pdf","fileFormat":"pdf","mimeType":"application/pdf","fileSize":10,"archiveDocId":"legacy-ad1","archivePath":"a","relFilePath":"a/b.pdf","uploadedByUid":"u0","uploadedByName":"قديم","createdAt":"2025-03-05T10:00:00Z"}]'),
        ('legacy-r2', 'REQ-2025-00002', 'صادر', '', 'SAD-2025-00002', 'شكوى', 'طلب صادر قديم', 'وصف الطلب الصادر القديم', 'legacy-c2', 'مواطن قديم ثان', '', '', 'قيد المتابعة', 'عاجل', 'u0', 'قديم', '2025-06-10', '[]'),
        ('legacy-r3', 'REQ-2026-00003', 'وارد', 'WAR-2026-00003', '', 'استفسار', 'استفسار قديم بلا جهة', 'وصف قديم', 'legacy-c2', 'مواطن قديم ثان', '', '', 'مكتمل', 'عادي', 'u0', 'قديم', '2026-01-15', '[]');
INSERT INTO request_ministries (id, request_id, ministry_id, ministry_name, ministry_request_number, dispatch_status)
 VALUES ('legacy-rm1', 'legacy-r1', 'legacy-m1', 'وزارة اصطناعية قديمة', 'REQ-2025-00001-01', 'sent');
INSERT INTO request_history (id, request_id, request_number, from_status, to_status, action_note, actor_uid, actor_name)
 VALUES ('legacy-h1', 'legacy-r1', 'REQ-2025-00001', 'جديد', 'جديد', 'إنشاء معاملة وارد', 'u0', 'قديم');
INSERT INTO archive_docs (id, archive_path, relative_sub_path, rel_file_path, month_folder, request_type, ministry_id, ministry_name, request_id, request_number, citizen_id, citizen_name, file_name, file_format, mime_type, file_size, uploaded_by_uid, uploaded_by_name, source_type)
 VALUES ('legacy-ad1', 'a', '', 'a/b.pdf', '2025-03', 'علاج', 'legacy-m1', 'وزارة اصطناعية قديمة', 'legacy-r1', 'REQ-2025-00001', 'legacy-c1', 'مواطن قديم أول', 'طلب_يدوي_قديم.pdf', 'pdf', 'application/pdf', 10, 'u0', 'قديم', 'handwritten_request');
INSERT INTO printed_docs (id, reference_number, title, request_id, request_number, citizen_name, ministry_name, rendered_content, created_by_uid, created_by_name)
 VALUES ('legacy-p1', 'SAD-2025-LEG1', 'خطاب قديم', 'legacy-r1', 'REQ-2025-00001', 'مواطن قديم أول', 'وزارة اصطناعية قديمة', 'نص الخطاب القديم', 'u0', 'قديم');
