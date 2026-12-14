// بيانات طلبات تجريبية (واردة وصادرة) عبر واجهة التطبيق الحقيقية، لتجربة دورة تسجيل الطلبات والأرشيف. بيانات اصطناعية فقط.
const base = process.env.TRIAL_BASE, user = process.env.DEMO_ADMIN_USER, pass = process.env.DEMO_ADMIN_PASS;
if (!base || !/^http:\/\/127\.0\.0\.1:/.test(base)) { console.error('refusing: TRIAL_BASE must be this trial on 127.0.0.1'); process.exit(2); }
const api = async (m, p, b, t) => { const r = await fetch(base + p, { method: m, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const token = (await api('POST', '/api/auth/login', { username: user, password: pass })).data.token; if (!token) { console.error('sign-in failed'); process.exit(2); }
const mkC = async (i) => (await api('POST', '/api/citizens', { fullName: `مواطن تجريبي ${i}`, nationalId: `29501011${String(23400 + i)}`.slice(0, 14).padEnd(14, '1'), phone: `0101000${String(1000 + i)}`, governorate: 'الجيزة', center: 'الحوامدية', village: 'قرية تجريبية', detailedAddress: 'عنوان تجريبي', age: 30 + i, reviewStatus: 'معتمد' }, token)).data.citizen;
const c1 = await mkC(1), c2 = await mkC(2);
const m1 = (await api('POST', '/api/ministries', { name: 'وزارة التجربة الأولى', code: 'TR-1' }, token)).data.ministry, m2 = (await api('POST', '/api/ministries', { name: 'وزارة التجربة الثانية', code: 'TR-2' }, token)).data.ministry;
const mk = (extra) => api('POST', '/api/requests', { requestType: 'علاج', priority: 'عادي', description: 'طلب تجريبي لاختبار دورة التسجيل والأرشفة', ministryIds: [m1?.id].filter(Boolean), ...extra }, token);
const a = await mk({ direction: 'وارد', title: 'طلب وارد تجريبي', citizenId: c1?.id });
const b = await mk({ direction: 'صادر', title: 'طلب صادر تجريبي', citizenId: c2?.id, ministryIds: [m2?.id].filter(Boolean) });
console.log(`seed-requests: citizens ${c1?.id ? 2 : 0}, ministries ${m1?.id && m2?.id ? 2 : 0}, incoming ${a.status}, outgoing ${b.status}`);
if (a.status >= 300 || b.status >= 300) { console.error(JSON.stringify([a.data, b.data]).slice(0, 400)); process.exit(1); }
