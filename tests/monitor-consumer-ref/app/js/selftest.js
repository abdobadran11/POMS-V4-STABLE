// صفحة اختبار ذاتي: تشغّل نفس متجهات Node داخل المتصفح (BoringSSL/WebCrypto) وعلى المكتبة الاحتياطية. للتطوير فقط، لا تُشحن للإنتاج.
import { runVectors } from './vector-runner.js';
const load = async (p) => new Uint8Array(await (await fetch('./' + p, { cache: 'no-store' })).arrayBuffer());
const summary = { webcrypto: null, noble: null, nativeEd25519: null };
try { await crypto.subtle.importKey('raw', new Uint8Array(32), { name: 'Ed25519' }, false, ['verify']); summary.nativeEd25519 = true; } catch (e) { summary.nativeEd25519 = e.name === 'DataError'; }
for (const [k, opts] of [['webcrypto', {}], ['noble', { forceFallback: true }]]) {
  try { const r = await runVectors(load, opts); summary[k] = { total: r.length, failed: r.filter((x) => !x.pass) }; }
  catch (e) { summary[k] = { error: String(e) }; }
}
globalThis.__selftest = summary;
const ok = (s) => s && !s.error && s.failed.length === 0;
document.getElementById('sum').textContent = `webcrypto: ${ok(summary.webcrypto) ? 'PASS ' + summary.webcrypto.total : 'FAIL'} · noble: ${ok(summary.noble) ? 'PASS ' + summary.noble.total : 'FAIL'} · Ed25519 أصلي: ${summary.nativeEd25519}`;
document.getElementById('out').textContent = JSON.stringify(summary, null, 2);
