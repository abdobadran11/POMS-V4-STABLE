#!/usr/bin/env python3
"""Forgot-password / recovery-key / change-password flow against a throwaway POMS server (fresh database).
Usage: test-auth.py <base-url> [lan-base-url]   (lan-base-url: same server reached by a non-loopback address)"""
import json
import secrets
import sys
import urllib.error
import urllib.request

BASE = sys.argv[1]
LAN = sys.argv[2] if len(sys.argv) > 2 else ''
results = []


def call(method, path, body=None, token=None, base=None):
    req = urllib.request.Request((base or BASE) + path, method=method)
    req.add_header('Content-Type', 'application/json')
    req.add_header('X-Requested-With', 'XMLHttpRequest')
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data, timeout=30) as res:
            return res.status, json.loads(res.read() or b'null')
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw.decode(errors='replace')[:200]


def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  -> {detail}' if (detail and not cond) else ''))


def login(user, pw):
    s, d = call('POST', '/api/auth/login', {'username': user, 'password': pw})
    return s, (d or {}).get('token') if isinstance(d, dict) else None


admin_pw = secrets.token_hex(8)
emp_pw = secrets.token_hex(8)

if LAN:
    s, d = call('POST', '/api/auth/setup-admin', {'username': 'intruder', 'password': admin_pw, 'fullName': 'من الشبكة'}, base=LAN)
    check('first admin cannot be created from another device on the network', s == 403, d)

s, _ = call('POST', '/api/auth/setup-admin', {'username': 'boss', 'password': admin_pw, 'fullName': 'المدير التجريبي'})
check('setup admin (from the server machine)', s == 200, s)
s, admin_tok = login('boss', admin_pw)
check('admin login', s == 200 and admin_tok, s)

s, d = call('POST', '/api/employees', {
    'username': 'emp1', 'password': emp_pw, 'fullName': 'موظف تجريبي', 'jobTitle': 'موظف', 'department': 'عام',
    'role': 'employee', 'permissions': ['requests.view'], 'status': 'active'}, admin_tok)
check('create employee', s == 200, f'{s} {d}')

s, d = call('GET', '/api/auth/recovery-key', token=admin_tok)
check('status: no key yet', s == 200 and d['hasKey'] is False, d)
s, d = call('POST', '/api/auth/recovery-key', {'currentPassword': 'wrong-password'}, admin_tok)
check('create key: wrong current password rejected', s == 400, d)
s, emp_tok = login('emp1', emp_pw)
s2, d = call('POST', '/api/auth/recovery-key', {'currentPassword': emp_pw}, emp_tok)
check('create key: non-admin forbidden', s2 == 403, f'{s2} {d}')
s, d = call('POST', '/api/auth/recovery-key', {'currentPassword': admin_pw}, admin_tok)
key = (d or {}).get('recoveryKey', '')
check('create key: returns key once', s == 200 and len(key) == 29, d)
s, d = call('GET', '/api/auth/recovery-key', token=admin_tok)
check('status: has key', s == 200 and d['hasKey'] is True, d)

s, d = call('POST', '/api/auth/forgot-password', {'username': 'emp1'})
check('forgot (employee): generic success', s == 200 and d.get('ok'), d)
s, d = call('POST', '/api/auth/forgot-password', {'username': 'does-not-exist'})
check('forgot (unknown user): same generic reply (no enumeration)', s == 200 and d.get('ok'), d)
s, d = call('GET', '/api/data', token=admin_tok)
notes = [n for n in d.get('notifications', []) if 'إعادة تعيين كلمة المرور' in n.get('title', '')]
check('admin got reset-request notification', len(notes) == 1, [n.get('title') for n in d.get('notifications', [])])

new_admin_pw = secrets.token_hex(8)
s, d = call('POST', '/api/auth/recover-with-key', {'username': 'boss', 'recoveryKey': 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF', 'newPassword': new_admin_pw})
check('recover: wrong key rejected', s == 400, d)
s, d = call('POST', '/api/auth/recover-with-key', {'username': 'emp1', 'recoveryKey': key, 'newPassword': new_admin_pw})
check('recover: employee account cannot use admin key', s == 400, d)
s, d = call('POST', '/api/auth/recover-with-key', {'username': 'boss', 'recoveryKey': key, 'newPassword': 'short'})
check('recover: short password rejected', s == 400, d)
s, d = call('POST', '/api/auth/recover-with-key', {'username': 'BOSS', 'recoveryKey': key.lower().replace('-', ' '), 'newPassword': new_admin_pw})
check('recover: correct key (any case/spacing) succeeds', s == 200 and d.get('ok'), d)
s, _ = call('GET', '/api/auth/me', token=admin_tok)
check('recover: old admin session revoked', s == 401, s)
s, _ = login('boss', admin_pw)
check('recover: old password no longer works', s == 401, s)
s, admin_tok = login('boss', new_admin_pw)
check('recover: new password works', s == 200 and admin_tok, s)
s, d = call('POST', '/api/auth/recover-with-key', {'username': 'boss', 'recoveryKey': key, 'newPassword': secrets.token_hex(8)})
check('recover: key is one-time (reuse rejected)', s in (400, 429), d)
s, d = call('GET', '/api/auth/recovery-key', token=admin_tok)
check('status: key removed after use', s == 200 and d['hasKey'] is False, d)

s, other_tok = login('boss', new_admin_pw)
s, d = call('POST', '/api/auth/change-password', {'currentPassword': 'nope-nope', 'newPassword': secrets.token_hex(8)}, admin_tok)
check('change pw: wrong current rejected', s == 400, d)
final_pw = secrets.token_hex(8)
s, d = call('POST', '/api/auth/change-password', {'currentPassword': new_admin_pw, 'newPassword': final_pw}, admin_tok)
check('change pw: success', s == 200, d)
s, _ = call('GET', '/api/auth/me', token=admin_tok)
check('change pw: current session stays logged in', s == 200, s)
s, _ = call('GET', '/api/auth/me', token=other_tok)
check('change pw: other device signed out', s == 401, s)
s, _ = login('boss', final_pw)
check('change pw: new password works', s == 200, s)

codes = [call('POST', '/api/auth/recover-with-key', {'username': 'boss', 'recoveryKey': 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ', 'newPassword': secrets.token_hex(8)})[0] for _ in range(6)]
check('recover: brute force is rate limited (429)', 429 in codes, codes)

if LAN:
    s, _ = call('POST', '/api/auth/login', {'username': 'x', 'password': 'yyyyyy'}, base=LAN)
    check('LAN device reaches login (same-origin rule)', s == 401, s)

failed = [n for n, ok in results if not ok]
print(f'\n{len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
