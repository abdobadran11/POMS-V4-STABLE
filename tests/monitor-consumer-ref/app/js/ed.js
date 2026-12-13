// تحقق Ed25519: WebCrypto الأصلي أولًا، ثم مكتبة noble المدققة المضمّنة (vendor) للمتصفحات الأقدم.
// التوقيع للقراءة فقط (verify)؛ لا توليد توقيع داخل التطبيق.
import { MonitorError } from './codes.js';

let noblePromise = null;
async function loadNoble() {
  noblePromise ??= import('../vendor/noble-ed25519.js').then((ed) => {
    ed.hashes.sha512Async = async (m) => new Uint8Array(await crypto.subtle.digest('SHA-512', m));
    return ed;
  });
  return noblePromise;
}

export async function makeVerifier(pubBytes, { forceFallback = false } = {}) {
  if (!(pubBytes instanceof Uint8Array) || pubBytes.length !== 32) throw new MonitorError('BAD_BUNDLE', 'مفتاح عام');
  if (!forceFallback) {
    try {
      const key = await crypto.subtle.importKey('raw', pubBytes, { name: 'Ed25519' }, false, ['verify']);
      return { impl: 'webcrypto', verify: (sig, msg) => crypto.subtle.verify({ name: 'Ed25519' }, key, sig, msg) };
    } catch (e) {
      if (!(e && (e.name === 'NotSupportedError' || e.name === 'SyntaxError' || e.name === 'TypeError'))) throw e;
    }
  }
  let ed;
  try { ed = await loadNoble(); } catch { throw new MonitorError('UNSUPPORTED_BROWSER'); }
  return {
    impl: 'noble',
    // zip215:false = RFC 8032 الصارم (يرفض التوقيعات القابلة للتعديل ونقاط الرتبة الصغيرة)
    verify: async (sig, msg) => {
      try { return await ed.verifyAsync(sig, msg, pubBytes, { zip215: false }); } catch { return false; }
    },
  };
}
