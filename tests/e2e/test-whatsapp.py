#!/usr/bin/env python3
"""WhatsApp groups / templates / permissions / audit / backup tests against a throwaway POMS server (fresh database)."""
import json
import secrets
import sys
import urllib.error
import urllib.request

BASE = sys.argv[1]
results = []


def call(method, path, body=None, token=None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header('Content-Type', 'application/json')
    req.add_header('X-Requested-With', 'XMLHttpRequest')
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data, timeout=60) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw.decode(errors='replace')[:200]


def check(num, name, cond, detail=''):
    results.append((num, name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + f'[{num}] {name}' + (f'  -> {detail}' if (detail and not cond) else ''))


def login(user, pw):
    s, d = call('POST', '/api/auth/login', {'username': user, 'password': pw})
    return (d or {}).get('token') if isinstance(d, dict) else None


def data(tok):
    return call('GET', '/api/data', token=tok)[1]


GOOD = 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp12'
admin_pw, emp_pw, noview_pw, viewonly_pw = (secrets.token_hex(8) for _ in range(4))
call('POST', '/api/auth/setup-admin', {'username': 'wa_admin', 'password': admin_pw, 'fullName': 'مدير الاختبار'})
admin = login('wa_admin', admin_pw)


def make_emp(user, pw, perms):
    s, d = call('POST', '/api/employees', {'username': user, 'password': pw, 'fullName': f'موظف {user}', 'jobTitle': 'موظف',
                                            'department': 'عام', 'role': 'employee', 'permissions': perms, 'status': 'active'}, admin)
    assert s == 200, (s, d)
    return login(user, pw)


emp = make_emp('wa_emp', emp_pw, ['requests.view', 'ministries.view', 'whatsapp.view', 'whatsapp.open'])
noview = make_emp('wa_noview', noview_pw, ['requests.view', 'ministries.view'])
viewonly = make_emp('wa_viewonly', viewonly_pw, ['requests.view', 'whatsapp.view'])

mins = {}
for code, name in [('T-H', 'وزارة الصحة التجريبية'), ('T-E', 'وزارة التعليم التجريبية'), ('T-N', 'وزارة بلا مجموعة')]:
    s, d = call('POST', '/api/ministries', {'name': name, 'code': code}, admin)
    mins[code] = d['ministry']['id']
s, d = call('POST', '/api/citizens', {'fullName': 'محمود أحمد علي حسن', 'nationalId': '29102021234567', 'phone': '01112345678',
                                       'governorate': 'القاهرة', 'district': 'الهرم', 'address': 'شارع تجريبي'}, admin)
cid = (d.get('citizen') or d)['id']
s, d = call('POST', '/api/requests', {'citizenId': cid, 'ministryIds': [mins['T-H'], mins['T-E']], 'title': 'علاج على نفقة الدولة',
                                       'description': 'وصف تجريبي', 'requestType': 'علاج', 'priority': 'عاجل', 'direction': 'وارد'}, admin)
req_id = d['request']['id']
req_no = d['request']['requestNumber']

s, d = call('POST', '/api/whatsapp-groups', {'name': 'متابعة الصحة', 'groupType': 'ministry', 'ministryId': mins['T-H'], 'purpose': 'متابعة الطلبات',
                                              'description': 'المجموعة الرئيسية', 'inviteUrl': GOOD, 'isDefault': True}, admin)
check(1, 'add group', s == 200, d)
g1 = d['group']
check(3, 'group linked to ministry (name taken from ministries table)', g1['ministryId'] == mins['T-H'] and g1['entityName'] == 'وزارة الصحة التجريبية' and g1['createdByName'] == 'مدير الاختبار', g1)
s, d = call('POST', '/api/whatsapp-groups', {'name': 'طوارئ الصحة', 'groupType': 'ministry', 'ministryId': mins['T-H'], 'purpose': 'الحالات العاجلة',
                                              'inviteUrl': 'https://chat.whatsapp.com/ZyXwVuTsRqPoNm98', 'isDefault': True}, admin)
g2 = d['group']
s, d = call('POST', '/api/whatsapp-groups', {'name': 'مجموعة التعليم', 'groupType': 'ministry', 'ministryId': mins['T-E'], 'inviteUrl': 'https://chat.whatsapp.com/EduGroupCode123456'}, admin)
g3 = d['group']
groups = {g['id']: g for g in data(admin)['whatsappGroups']}
check(4, 'several groups for one ministry', sum(1 for g in groups.values() if g['ministryId'] == mins['T-H']) == 2, groups)
check(4, 'only one default per ministry (new default replaced old)', groups[g2['id']]['isDefault'] and not groups[g1['id']]['isDefault'], groups)
s, d = call('PUT', f"/api/whatsapp-groups/{g1['id']}", {**{k: g1[k] for k in ('groupType', 'ministryId', 'purpose', 'description', 'inviteUrl')},
                                                         'name': 'متابعة الصحة (معدلة)', 'isActive': True, 'isDefault': False}, admin)
check(2, 'edit group', s == 200 and d['group']['name'] == 'متابعة الصحة (معدلة)' and d['group']['updatedByName'] == 'مدير الاختبار', d)
s, d = call('PUT', f"/api/whatsapp-groups/{g1['id']}", {**{k: g1[k] for k in ('groupType', 'ministryId', 'purpose', 'description', 'inviteUrl')},
                                                         'name': 'متابعة الصحة (معدلة)', 'isActive': True, 'isDefault': True}, admin)
groups = {g['id']: g for g in data(admin)['whatsappGroups']}
check(4, 'make an existing group the default (old default cleared)', s == 200 and groups[g1['id']]['isDefault'] and not groups[g2['id']]['isDefault'], groups)

s, d = call('POST', '/api/whatsapp-groups', {'name': 'مديرية القاهرة', 'groupType': 'directorate', 'entityName': 'مديرية الصحة بالقاهرة', 'inviteUrl': 'https://chat.whatsapp.com/DirCairo12345678'}, admin)
check(1, 'add directorate group with free-text entity', s == 200 and d['group']['ministryId'] is None, d)
s, d = call('POST', '/api/whatsapp-groups', {'name': 'نواب القاهرة', 'groupType': 'deputies', 'inviteUrl': 'https://chat.whatsapp.com/Deputies1234567'}, admin)
check(1, 'group needing an entity is rejected without one', s == 400, d)

links = [l for l in data(emp)['requestMinistries'] if l['requestId'] == req_id]
nums = sorted(l['ministryRequestNumber'] for l in links)
check(7, 'request linked to 2 ministries with separate outgoing numbers', len(links) == 2 and len(set(nums)) == 2, nums)
check(8, 'ministry without group has no groups returned', not any(g['ministryId'] == mins['T-N'] for g in data(emp)['whatsappGroups']))

s, d = call('PUT', f"/api/whatsapp-groups/{g3['id']}", {**{k: g3[k] for k in ('name', 'groupType', 'ministryId', 'inviteUrl')}, 'isActive': False}, admin)
check(9, 'disable group', s == 200 and d['group']['isActive'] is False, d)
check(9, 'inactive group hidden from employees', all(g['id'] != g3['id'] for g in data(emp)['whatsappGroups']))
check(9, 'inactive group still listed for managers', any(g['id'] == g3['id'] for g in data(admin)['whatsappGroups']))
s, d = call('POST', '/api/whatsapp/events', {'action': 'open', 'groupId': g3['id'], 'requestId': req_id}, emp)
check(9, 'opening an inactive group is refused', s == 400, d)

bad_links = ['https://evil.example/x', 'javascript:alert(1)', 'http://chat.whatsapp.com/AbCdEfGhIjKl',
             'https://chat.whatsapp.com.evil.io/AbCdEfGhIjKl', 'https://chat.whatsapp.com/', 'https://user:pw@chat.whatsapp.com/AbCdEfGhIjKl',
             'https://chat.whatsapp.com:8443/AbCdEfGhIjKl', 'https://wa.me/abc', 'https://chat.whatsapp.com/<script>']
codes = [call('POST', '/api/whatsapp-groups', {'name': 'رابط سيئ', 'groupType': 'ministry', 'ministryId': mins['T-N'], 'inviteUrl': u}, admin)[0] for u in bad_links]
check(10, f'all {len(bad_links)} invalid links rejected', all(c == 400 for c in codes), list(zip(bad_links, codes)))
s, d = call('POST', '/api/whatsapp-groups', {'name': 'مسؤول التعليم', 'groupType': 'ministry', 'ministryId': mins['T-E'], 'inviteUrl': 'https://wa.me/201001234567'}, admin)
check(10, 'official wa.me contact link accepted', s == 200, d)

check(11, 'employee (view+open) cannot add groups', call('POST', '/api/whatsapp-groups', {'name': 'x y', 'groupType': 'ministry', 'ministryId': mins['T-N'], 'inviteUrl': GOOD}, emp)[0] == 403)
check(11, 'employee cannot edit groups', call('PUT', f"/api/whatsapp-groups/{g1['id']}", {'name': 'x y', 'groupType': 'ministry', 'ministryId': mins['T-H'], 'inviteUrl': GOOD}, emp)[0] == 403)
check(11, 'employee cannot delete groups', call('DELETE', f"/api/whatsapp-groups/{g1['id']}", token=emp)[0] == 403)
check(11, 'employee cannot manage templates', call('POST', '/api/whatsapp-templates', {'name': 'قالب', 'templateType': 'custom', 'body': 'نص تجريبي'}, emp)[0] == 403)
check(11, 'employee without whatsapp.view gets no groups', data(noview).get('whatsappGroups') == [] and data(noview).get('whatsappTemplates') == [])
check(11, 'employee without whatsapp.open cannot log/open', call('POST', '/api/whatsapp/events', {'action': 'open', 'groupId': g1['id']}, viewonly)[0] == 403)
vo = data(viewonly)['whatsappGroups']
check(11, 'view-only employee sees groups but not invite links', len(vo) > 0 and all(g['inviteUrl'] == '' for g in vo), vo[:1])
check(11, 'employee with open permission gets invite links', all(g['inviteUrl'] for g in data(emp)['whatsappGroups']))

tpls = data(admin)['whatsappTemplates']
check(5, '8 default templates seeded', len(tpls) == 8, len(tpls))
check(5, 'default templates contain no national ID / phone placeholders', not any('قومي' in t['body'] or 'هاتف' in t['body'] for t in tpls))
s, d = call('POST', '/api/whatsapp-templates', {'name': 'قالب جديد', 'templateType': 'custom', 'body': 'السادة {اسم_الوزارة} بخصوص {رقم_الطلب}'}, admin)
check(5, 'admin adds a template', s == 200, d)
new_tpl = d['template']
s, d = call('PUT', f"/api/whatsapp-templates/{new_tpl['id']}", {'name': 'قالب معدل', 'templateType': 'urgent', 'body': 'نص معدل {اسم_الوزارة}', 'isActive': True}, admin)
check(5, 'admin edits a template', s == 200 and d['template']['name'] == 'قالب معدل', d)
check(5, 'system template cannot be deleted', call('DELETE', '/api/whatsapp-templates/tpl-follow-up', token=admin)[0] == 400)
check(5, 'custom template can be deleted', call('DELETE', f"/api/whatsapp-templates/{new_tpl['id']}", token=admin)[0] == 200)

check(12, 'copy action logged', call('POST', '/api/whatsapp/events', {'action': 'copy', 'groupId': g1['id'], 'requestId': req_id, 'ministryId': mins['T-H'], 'context': 'تفاصيل الطلب'}, emp)[0] == 200)
check(13, 'open action logged', call('POST', '/api/whatsapp/events', {'action': 'open', 'groupId': g1['id'], 'requestId': req_id, 'ministryId': mins['T-H'], 'context': 'تفاصيل الطلب'}, emp)[0] == 200)
audit = [a for a in data(admin)['auditLogs'] if a.get('module') == 'whatsapp']
actions = {a['action'] for a in audit}
want = {'إضافة مجموعة واتساب', 'تعديل مجموعة واتساب', 'تعطيل مجموعة واتساب', 'فتح مجموعة واتساب', 'نسخ نص مراسلة واتساب',
        'إضافة قالب رسالة واتساب', 'تعديل قالب رسالة واتساب', 'حذف قالب رسالة واتساب', 'تعيين مجموعة واتساب افتراضية'}
check(13, 'audit has add/edit/disable/default/open/copy/template actions', want <= actions, want - actions)
open_entry = next(a for a in audit if a['action'] == 'فتح مجموعة واتساب')
check(13, 'open entry has employee, request number, ministry; notes it is not proof of sending',
      open_entry['actorName'] == 'موظف wa_emp' and req_no in open_entry['details'] and 'وزارة الصحة التجريبية' in open_entry['details'] and 'لا يعني' in open_entry['details'], open_entry)
check(13, 'no invite link stored in any audit entry', not any('chat.whatsapp.com' in json.dumps(a, ensure_ascii=False) for a in data(admin)['auditLogs']))

s, _ = call('DELETE', f"/api/whatsapp-groups/{g3['id']}", token=admin)
check(1, 'delete group', s == 200 and all(g['id'] != g3['id'] for g in data(admin)['whatsappGroups']))
check(13, 'delete recorded in audit', any(a['action'] == 'حذف مجموعة واتساب' for a in data(admin)['auditLogs']))

before = sorted((g['name'], g['ministryId'], g['isDefault']) for g in data(admin)['whatsappGroups'])
s, d = call('POST', '/api/backups', {'notes': 'اختبار واتساب'}, admin)
check(14, 'create encrypted backup', s == 200, d)
bid = d['backup']['id']
s, d = call('POST', f'/api/backups/{bid}/verify', {}, admin)
check(14, 'backup contains WhatsApp groups and templates', s == 200 and d['counts'].get('whatsappGroups') == len(before) and d['counts'].get('whatsappTemplates') == 8, d)
for g in data(admin)['whatsappGroups']:
    call('DELETE', f"/api/whatsapp-groups/{g['id']}", token=admin)
check(14, 'groups deleted before restore', data(admin)['whatsappGroups'] == [])
s, d = call('POST', f'/api/backups/{bid}/restore', {'confirm': True}, admin)
check(14, 'restore backup', s == 200, d)
admin = login('wa_admin', admin_pw) or admin
after = sorted((g['name'], g['ministryId'], g['isDefault']) for g in data(admin)['whatsappGroups'])
check(14, 'groups restored with ministry links and default flags', after == before, (before, after))

for path in ['/api/health', '/api/auth/bootstrap-status', '/api/public/districts']:
    s, d = call('GET', path)
    check(11, f'public {path} has no WhatsApp links', 'whatsapp' not in json.dumps(d, ensure_ascii=False).lower())

failed = [(n, name) for n, name, ok in results if not ok]
print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
