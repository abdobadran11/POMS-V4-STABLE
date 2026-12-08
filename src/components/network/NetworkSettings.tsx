import React, { useCallback, useEffect, useState } from 'react';
import { makeQrDataUrl } from '../../utils/qr';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { probeHealth, reasonOf, type Health } from '../../lib/connection';
import { FAILURE_TEXT } from '../system/ConnectionBadge';

export interface NetIface { interfaceName: string; kind: 'wifi' | 'ethernet' | 'other'; address: string; httpActive: boolean; httpsActive: boolean; httpUrl: string; httpsUrl: string; openUrl: string | null; caUrl: string; setupUrl: string; reachable: boolean; dbExposed: boolean }
export interface NetStatus { mode: 'isolated' | 'lan' | 'open'; lanEnabled: boolean; httpsEnabled: boolean; httpsReady: boolean; tlsError: string; port: number; httpsPort: number; interfaces: NetIface[]; errors: Record<string, string>; ca: { present: boolean; sha256?: string; notAfter?: string }; cert: { present: boolean; notAfter?: string }; dbExposed: boolean; openHost: boolean }
interface Device { id: string; fullName: string; deviceName: string; userAgent: string; ip: string; lastActiveAt: string; online: boolean; local: boolean }
const KIND: Record<string, string> = { wifi: 'Wi-Fi', ethernet: 'Ethernet', other: 'شبكة' };
export const QR_OPTS = { width: 176, margin: 2, color: { dark: '#0F2C59', light: '#FFFFFF' } };
const ago = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'الآن' : m < 60 ? `منذ ${m} د` : `منذ ${Math.round(m / 60)} س`; };

/** Admin screen: LAN mode on/off (default off), HTTPS + certificate, addresses with QR codes (refreshed automatically when the IP changes), connected devices and sessions. */
export function NetworkSettings() {
  const { showToast } = useToast(); const [s, setS] = useState<NetStatus | null>(null); const [devs, setDevs] = useState<Device[]>([]); const [busy, setBusy] = useState(false); const [qr, setQr] = useState<Record<string, string>>({});
  const [health, setHealth] = useState<Health | null>(null); const [fail, setFail] = useState<{ title: string; advice: string } | null>(null);
  const load = useCallback(async () => {
    const h = await probeHealth(); setHealth(h);
    try { setS(await apiRequest<NetStatus>('/api/network/status')); setFail(null); } catch (e) {
      const why = reasonOf(h); const known = why === 'none' ? null : FAILURE_TEXT[why];
      setFail(known ? { title: known.label, advice: known.advice } : { title: 'تعذّر تحميل حالة الشبكة', advice: `الخادم وقاعدة البيانات يردّان لكن هذه الشاشة لم تُحمَّل${e instanceof Error && e.message ? ` (${e.message})` : ''}. أعد المحاولة، وإن تكرر فأبلغ مسؤول النظام.` });
      return;
    }
    try { setDevs((await apiRequest<{ devices: Device[] }>('/api/network/devices')).devices); } catch { setDevs([]); }
  }, []);
  // QR codes follow the live addresses: regenerated whenever the set of URLs changes (new IP, HTTPS on/off)
  const urlKey = (s?.interfaces ?? []).flatMap((i) => [i.openUrl, i.httpsActive ? i.setupUrl : null]).filter(Boolean).join('|');
  useEffect(() => { let on = true; const urls = urlKey ? urlKey.split('|') : []; void Promise.all(urls.map(async (u) => [u, await makeQrDataUrl(u, QR_OPTS)] as const)).then((r) => { if (on) setQr(Object.fromEntries(r)); }); return () => { on = false; }; }, [urlKey]);
  useEffect(() => { void load().catch(() => undefined); const t = setInterval(() => void load().catch(() => undefined), 8000); return () => clearInterval(t); }, [load]);
  const failBox = fail && (
    <div className="rounded-ui-sm bg-ui-danger-soft text-ui-danger p-3 flex items-start justify-between gap-3 text-xs" role="alert" data-testid="net-error">
      <div><b data-testid="net-error-title">{fail.title}</b><div className="mt-1">{fail.advice}</div></div>
      <button type="button" className="border rounded-ui-sm px-3 py-1.5 shrink-0" onClick={() => void load().catch(() => undefined)}>إعادة المحاولة</button>
    </div>);
  const chip = (ok: boolean, text: string, testid: string) => <span data-testid={testid} data-ok={ok} className={`rounded-ui-sm px-2 py-1 font-bold ${ok ? 'bg-ui-success-soft text-ui-success' : 'bg-ui-danger-soft text-ui-danger'}`}>{ok ? '● ' : '✕ '}{text}</span>;
  const healthStrip = health && (
    <div className="flex flex-wrap items-center gap-2 text-xs mb-4" data-testid="net-health" aria-label="حالة اتصال الخادم وقاعدة البيانات">
      {chip(health.server === 'up', health.server === 'up' ? 'الخادم يعمل' : 'الخادم لا يردّ', 'net-health-server')}
      {chip(health.database === 'ok', health.server === 'down' ? 'قاعدة البيانات: غير معروفة' : health.database === 'ok' ? 'قاعدة البيانات متصلة' : 'قاعدة البيانات لا تستجيب', 'net-health-db')}
      {health.server === 'up' && <span className="text-ui-muted" dir="ltr">{health.ms} ms{health.version ? ` · v${health.version}` : ''}</span>}
    </div>);
  if (!s) return fail ? <div className="bg-ui-surface border border-ui-border rounded-ui-md p-6 lg:col-span-2 space-y-3" data-testid="net-settings">{healthStrip}{failBox}</div> : null;
  const save = async (patch: Record<string, unknown>) => { setBusy(true); try { setS(await apiRequest<NetStatus>('/api/network/settings', { method: 'PUT', body: JSON.stringify(patch) })); showToast('تم حفظ إعدادات الشبكة', 'success'); void load(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر الحفظ', 'error'); } finally { setBusy(false); } };
  const renew = async () => { setBusy(true); try { await apiRequest('/api/network/regenerate-cert', { method: 'POST', body: JSON.stringify({}) }); showToast('تم تجديد شهادة الخادم', 'success'); void load(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر التجديد', 'error'); } finally { setBusy(false); } };
  const revoke = async (id: string) => { if (!window.confirm('إنهاء هذه الجلسة؟ سيُطلب من المستخدم تسجيل الدخول من جديد.')) return; try { await apiRequest(`/api/sessions/${id}/revoke`, { method: 'POST', body: JSON.stringify({}) }); void load(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر الإنهاء', 'error'); } };
  const modeLabel = s.mode === 'open' ? 'مفتوح لكل الشبكة بإعداد الخادم (HOST)' : s.mode === 'lan' ? 'وضع الشبكة المحلية مفعّل' : 'معزول: يعمل على هذا الجهاز فقط';
  const tlsMsg = s.tlsError === 'openssl-missing' ? 'أداة openssl غير موجودة على الخادم، لذلك لا يمكن إنشاء شهادة HTTPS تلقائياً.' : s.tlsError;
  return (
    <div className="bg-ui-surface border border-ui-border rounded-ui-md p-6 lg:col-span-2" aria-label="إعدادات الشبكة المحلية" data-testid="net-settings">
      <h2 className="text-base font-bold text-ui-link border-b border-ui-border pb-3 mb-4">الشبكة المحلية (LAN) والاتصال من الهاتف</h2>
      {healthStrip}{failBox && <div className="mb-4">{failBox}</div>}
      <div className="grid gap-4 md:grid-cols-2 text-xs">
        <div className="space-y-3">
          <div className={`rounded-ui-sm p-3 font-bold ${s.mode === 'isolated' ? 'bg-ui-surface-2 text-ui-text' : 'bg-ui-success-soft text-ui-success'}`} data-testid="net-mode">{modeLabel}</div>
          <label className="flex items-start gap-2"><input type="checkbox" data-testid="net-lan-toggle" checked={s.lanEnabled} disabled={busy || s.openHost} onChange={(e) => void save({ lanEnabled: e.target.checked })} /><span><b>السماح بالدخول من أجهزة الشبكة (Wi-Fi / Ethernet)</b><br /><span className="text-ui-muted">يُفتح المنفذ على عناوين الشبكة الخاصة فقط (192.168.x.x / 10.x.x.x / 172.16-31.x.x). لا يُفتح شيء على الإنترنت ولا تُكشف قاعدة البيانات، ويُكتشف تغيّر العنوان تلقائياً. الوضع الافتراضي: معزول.</span></span></label>
          <label className="flex items-start gap-2"><input type="checkbox" data-testid="net-https-toggle" checked={s.httpsEnabled} disabled={busy || !s.lanEnabled} onChange={(e) => void save({ httpsEnabled: e.target.checked })} /><span><b>HTTPS بشهادة المكتب المحلية</b> (مطلوب لتشغيل الميكروفون وتشفير كلمات المرور على الشبكة)<br /><span className="text-ui-muted">عند تفعيله يُحوَّل كل شيء إلى HTTPS ما عدا صفحة التثبيت وملف الشهادة.</span></span></label>
          {s.lanEnabled && s.httpsEnabled && !s.httpsReady && <div className="rounded-ui-sm bg-ui-warn-soft text-ui-warn p-3" role="alert">تعذر تجهيز HTTPS: {tlsMsg || 'جارٍ التجهيز…'} الاتصال يعمل عبر HTTP فقط حالياً (بدون ميكروفون).</div>}
          {s.dbExposed && <div className="rounded-ui-sm bg-ui-danger-soft text-ui-danger p-3 font-bold" role="alert">تحذير: منفذ قاعدة البيانات يستجيب على عنوان الشبكة. أغلقه في إعدادات PostgreSQL (listen_addresses) وفي جدار الحماية.</div>}
          {Object.entries(s.errors).map(([k, v]) => <div key={k} className="rounded-ui-sm bg-ui-warn-soft text-ui-warn p-2">تعذر فتح {k}: {v === 'EADDRINUSE' ? 'المنفذ مستخدم' : v}</div>)}
          <div className="rounded-ui-sm bg-ui-surface-2 p-3 space-y-1"><b>شهادة المكتب</b>
            {s.ca.present ? <><div>بصمة SHA-256 (قارنها بما يظهر على الهاتف):<br /><code dir="ltr" className="break-all text-[11px]" data-testid="net-fp">{s.ca.sha256}</code></div><div>صلاحية الجهة: حتى {s.ca.notAfter} · شهادة الخادم: {s.cert.present ? `حتى ${s.cert.notAfter}` : 'غير مُنشأة'}</div></> : <div>لم تُنشأ بعد؛ تُنشأ تلقائياً عند تفعيل HTTPS.</div>}
            <div className="text-ui-muted">الجهة مقيّدة تقنياً بعناوين الشبكة الخاصة، فلا تصلح لانتحال مواقع الإنترنت. تتجدد الشهادة تلقائياً عند تغيّر العنوان.</div>
            <button type="button" className="border rounded-ui-sm px-3 py-1.5 mt-1" disabled={busy || !s.lanEnabled || !s.httpsEnabled} onClick={() => void renew()}>تجديد شهادة الخادم الآن</button></div>
          <div className="rounded-ui-sm bg-ui-surface-2 p-3 space-y-1 text-ui-muted"><b className="text-ui-text">الإيقاف والتشغيل</b><div>من هذه الشاشة بإلغاء الخيار الأول (يُغلق فوراً ويقطع اتصالات الشبكة)، أو من الطرفية: <code dir="ltr">tools/dev/lan.sh on|off|status</code>.</div></div>
        </div>
        <div className="space-y-3">
          <b>العناوين الحالية</b>
          {!s.interfaces.length && <div className="rounded-ui-sm bg-ui-surface-2 p-3 text-ui-muted">لا توجد شبكة خاصة متصلة (لا Wi-Fi ولا Ethernet). عند الاتصال سيظهر العنوان هنا تلقائياً.</div>}
          {s.interfaces.map((i) => (
            <div key={i.address} className="rounded-ui-sm border border-ui-border p-3 space-y-2" data-testid="net-iface">
              <div className="flex items-center justify-between"><b>{KIND[i.kind]} · {i.interfaceName}</b><span className={i.reachable ? 'text-ui-success' : 'text-ui-muted'}>{i.reachable ? 'متصل ويستجيب' : s.lanEnabled ? 'غير مستجيب' : 'مغلق (الوضع المعزول)'}</span></div>
              {i.openUrl ? <div className="flex gap-3 items-start">{qr[i.openUrl] && <img src={qr[i.openUrl]} alt="رمز QR لفتح البرنامج" className="w-28 h-28" />}<div className="space-y-1 min-w-0"><div>فتح البرنامج:<br /><code dir="ltr" className="break-all" data-testid="net-open-url">{i.openUrl}</code></div>{i.httpsActive && <div>أول مرة على الجهاز (تثبيت الشهادة):<br /><code dir="ltr" className="break-all">{i.setupUrl}</code></div>}</div></div>
                : <div className="text-ui-muted">العنوان المتوقع: <code dir="ltr">{i.httpUrl}</code> (فعّل وضع الشبكة ليعمل).</div>}
            </div>))}
          {s.interfaces.some((i) => i.httpsActive) && <div className="rounded-ui-sm bg-ui-surface-2 p-3 space-y-1" data-testid="net-steps"><b>خطوات الهاتف (مرة واحدة)</b>
            <ol className="list-decimal pr-4 space-y-1"><li>اربط الهاتف بنفس شبكة Wi-Fi.</li><li>امسح رمز «أول مرة» وحمّل الشهادة.</li><li><b>أندرويد:</b> الإعدادات ← الأمان ← تثبيت شهادة ← شهادة CA. <b>آيفون:</b> ثبّت الملف ثم فعّله من الإعدادات ← عام ← حول ← إعدادات الثقة.</li><li>تأكد أن البصمة تطابق الموضحة هنا، ثم امسح رمز «فتح البرنامج» في Chrome وسجّل الدخول.</li></ol></div>}
          <div><b>الأجهزة والجلسات المسجلة</b> <span className="text-ui-muted">({devs.filter((d) => d.online).length} متصل الآن)</span>
            <div className="mt-1 max-h-56 overflow-auto border rounded-ui-sm divide-y" data-testid="net-devices">{devs.length === 0 ? <div className="p-3 text-ui-muted">لا توجد جلسات.</div> : devs.map((d) => (
              <div key={d.id} className="p-2 flex items-center justify-between gap-2"><div className="min-w-0"><div className="font-bold truncate">{d.fullName} <span className={d.online ? 'text-ui-success' : 'text-ui-muted'}>● {d.online ? 'متصل' : ago(d.lastActiveAt)}</span></div><div className="text-ui-muted truncate" dir="ltr">{d.local ? 'هذا الجهاز' : d.ip} · {d.deviceName}</div></div>
                <button type="button" className="border rounded px-2 py-1 text-ui-danger shrink-0" onClick={() => void revoke(d.id)}>إنهاء</button></div>))}</div></div>
        </div>
      </div>
    </div>
  );
}
