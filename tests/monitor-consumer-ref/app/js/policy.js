// قفل صريح: يمنع التسجيل الحقيقي والربط الحي في النموذج الصناعي، ويمنع الصناعي في بناء الإنتاج.
// يُستدعى عند التسجيل وعند فتح سجل محفوظ وقبل أي جلب (دفاع متعدد الطبقات؛ CSP تمنع الأصول الخارجية أيضًا).
import { MonitorError } from './codes.js';
import { BUILD } from './config.js';

export const SYNTHETIC_PREFIX = 'synthetic-';
const FIXTURE_SRC = /^\.\/fixtures\/[A-Za-z0-9._/-]+$/;

export const isSyntheticOffice = (o) => typeof o === 'string' && o.startsWith(SYNTHETIC_PREFIX);
export const isFixtureSource = (u) => typeof u === 'string' && FIXTURE_SRC.test(u) && !u.includes('..');

export function checkOfficeAndSource(office, source, build = BUILD) {
  if (build.profile === 'synthetic') {
    if (!isSyntheticOffice(office) || !isFixtureSource(source)) throw new MonitorError('SYNTHETIC_ONLY');
    return;
  }
  if (!build.liveEnabled) throw new MonitorError('LIVE_DISABLED');
  if (isSyntheticOffice(office) || isFixtureSource(source)) throw new MonitorError('PROFILE_MISMATCH');
}

export function checkSource(url, build = BUILD) {
  if (build.profile === 'synthetic') {
    if (!isFixtureSource(url)) throw new MonitorError('SYNTHETIC_ONLY');
    return;
  }
  if (!build.liveEnabled) throw new MonitorError('LIVE_DISABLED');
  if (isFixtureSource(url)) throw new MonitorError('PROFILE_MISMATCH');
}
