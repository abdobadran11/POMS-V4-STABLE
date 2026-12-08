import React, { useEffect, useSyncExternalStore } from 'react';
import { Wifi, WifiOff, Globe } from 'lucide-react';
import { connectionKind, getConnection, getConnectionKey, startConnectionMonitor, subscribeConnection } from '../../lib/connection';

/** What the employee reads when the connection is not fine: the cause and what to do about it (short text on the badge, the advice in the tooltip). */
export const FAILURE_TEXT = {
  device: { label: 'جهازك غير متصل بالشبكة', advice: 'تأكد من اتصال الجهاز بشبكة المكتب (Wi-Fi أو الكابل) ثم أعد المحاولة. لا يضيع ما كتبته حتى يعود الاتصال.' },
  server: { label: 'تعذّر الوصول إلى خادم المكتب', advice: 'الجهاز متصل بالشبكة لكن خادم POMS لا يردّ: قد يكون متوقفًا أو بعيدًا عن الشبكة. تأكد أن جهاز الخادم يعمل، أو أبلغ مسؤول النظام.' },
  database: { label: 'الخادم يعمل لكن قاعدة البيانات لا تستجيب', advice: 'لا تكرّر الحفظ. أبلغ مسؤول النظام: قاعدة البيانات متوقفة أو مشغولة، وسيعود العمل تلقائيًا بمجرد استجابتها.' },
} as const;

/** Header badge: real connection state (answered by the server), and whether this tab talks to the office locally or through the private remote address. */
export function ConnectionBadge() {
  useSyncExternalStore(subscribeConnection, getConnectionKey); const { state: snap, reason } = getConnection();
  useEffect(() => { startConnectionMonitor(); }, []);
  const kind = connectionKind(); const ok = snap === 'online';
  const why = !ok && reason !== 'none' ? FAILURE_TEXT[reason] : null;
  const label = ok ? (kind === 'remote' ? 'متصل عن بُعد' : 'متصل بالمكتب') : why ? why.label : snap === 'reconnecting' ? 'انقطع الاتصال… إعادة المحاولة' : 'لا يوجد اتصال';
  const Icon = ok ? (kind === 'remote' ? Globe : Wifi) : WifiOff;
  return (
    <span role="status" aria-live="polite" data-testid="conn-badge" data-state={snap} data-reason={reason} data-kind={kind} title={why ? `${why.label}. ${why.advice}` : `حالة الاتصال: ${label}`}
      className={`no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${ok ? 'border-emerald-300 text-emerald-700 bg-emerald-50' : 'border-amber-400 text-amber-800 bg-amber-50'}`}>
      <Icon className="w-3.5 h-3.5" aria-hidden /> <span className={ok ? 'hidden xl:inline' : ''}>{label}</span>
    </span>
  );
}
