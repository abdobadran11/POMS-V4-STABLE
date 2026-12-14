// The older screens (classic archive tab, classic citizens list, home shortcuts) are hidden by default (office switch showLegacyUi). Suites that test them turn the switch ON first,
// exactly as the system administrator would in Settings → «وظائف قديمة»; the suites themselves are unchanged.
export async function enableLegacyUi(base, user, pass) {
  const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  const l = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: h, body: JSON.stringify({ username: user, password: pass }) });
  const token = (await l.json()).token; if (!token) throw new Error('legacy switch: sign-in failed');
  const r = await fetch(`${base}/api/ui-flags`, { method: 'PUT', headers: { ...h, Authorization: `Bearer ${token}` }, body: JSON.stringify({ showLegacyUi: true }) });
  if (!r.ok) throw new Error(`legacy switch: ${r.status}`);
}
