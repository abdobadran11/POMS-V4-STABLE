import { Badge, Button, DataTable, Input, Select, buttonClass, chipTone } from '../../ui';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { makeQrDataUrl } from '../../utils/qr';
import { Activity, AlertTriangle, CheckCircle2, Cpu, Database, Download, FileArchive, Globe, HardDrive, MemoryStick, Network, RefreshCw, ServerCog, ShieldCheck, Users, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { Drawer, Shell, Tabs, api, dt, dtt, download, errMsg, useLoad, useNotify } from '../c360/ui';

type TabKey = 'overview' | 'devices' | 'remote' | 'updates' | 'diagnostics' | 'support' | 'security';
const bytes = (n?: number | null) => (n == null ? '—' : n >= 1e9 ? `${(n / 1e9).toFixed(1)} جيجابايت` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} ميجابايت` : `${Math.round(n / 1e3)} كيلوبايت`);
const dur = (s: number) => { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return [d && `${d} يوم`, h && `${h} ساعة`, `${m} دقيقة`].filter(Boolean).join(' و '); };
const RESULT_AR: Record<string, string> = { ok: 'ناجح', bad_password: 'كلمة مرور خاطئة', unknown_user: 'مستخدم غير معروف', locked: 'حساب مقفل', totp_required: 'طُلب رمز المصادقة', totp_failed: 'رمز مصادقة خاطئ', totp_not_enrolled: '2FA غير مفعّلة', device_pending: 'جهاز ينتظر الاعتماد', device_revoked: 'جهاز ملغى', remote_disabled: 'الوصول البعيد معطّل', remote_not_allowed: 'لا صلاحية للدخول من الخارج', remote_rate_limited: 'محاولات كثيرة' };
const UPD_AR: Record<string, string> = { started: 'بدأ', success: 'نجح', failed: 'فشل (لم يتغير شيء)', rolled_back: 'فشل وتم التراجع', rollback_failed: 'فشل التراجع — تدخّل يدوي' };

interface Overview { generatedAt: string; server: { version: string; commit: string; builtAt: string; channel: string; uptimeSec: number; node: string; platform: string; hostname: string; port: number }; database: { ok: boolean; latencyMs?: number; version?: string; sizeBytes?: number; connections?: number; error?: string }; network: { mode: string; lanEnabled: boolean; httpsReady: boolean; addresses: string[]; dbExposed: boolean; tlsError: string }; remote: { enabled: boolean; tailscale: { installed: boolean; state: string; dnsName: string; serving: boolean } }; services: { supported: boolean; services: { name: string; label: string; state: string }[] }; resources: { cpuPercent: number; load: number[]; memTotal: number; memFree: number; processRss: number; disk: { free: number; total: number } | null; dataDir: string }; storage: { archiveBytes: number; databaseBytes: number | null; lowSpace: boolean; volumes: { id: string; label: string; free: number; total: number; low: boolean; critical: boolean }[] }; activity: { activeUsers: number; connectedDevices: number; remoteSessions: number; pendingDevices: number }; backup: { lastAt: string; status: string; sizeBytes: number; fileName: string } | null; update: { current: string; last: { at: string; from_version: string; to_version: string; result: string } | null }; indexing: { jobs: Record<string, number>; documents: Record<string, number> }; errors: { at: string; level: string; message: string }[] }

export function SystemCenter() {
  const { hasPermission } = useAuth();
  const canView = hasPermission('system.view'); const canManage = hasPermission('system.manage');
  const tabs = useMemo(() => [...(canView ? [['overview', 'حالة النظام'] as [TabKey, string]] : []), ...(canManage ? [['devices', 'الأجهزة والجلسات'] as [TabKey, string], ['remote', 'الوصول عن بُعد'] as [TabKey, string], ['updates', 'التحديثات'] as [TabKey, string]] : []), ...(canView ? [['diagnostics', 'التشخيص'] as [TabKey, string], ['support', 'الدعم الفني'] as [TabKey, string]] : []), ['security', 'أمان حسابي'] as [TabKey, string]], [canView, canManage]);
  const [tab, setTab] = useState<TabKey>(() => tabs[0][0]);
  return (
    <Shell title="مركز النظام — POMS Control Center">
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'overview' && canView && <OverviewTab onGo={setTab} />}
      {tab === 'devices' && canManage && <DevicesTab />}
      {tab === 'remote' && canManage && <RemoteTab />}
      {tab === 'updates' && canManage && <UpdatesTab />}
      {tab === 'diagnostics' && canView && <DiagnosticsTab />}
      {tab === 'support' && canView && <SupportTab />}
      {tab === 'security' && <SecurityTab />}
    </Shell>
  );
}

// ------------------------------------------------------------------------------------------------ overview (real, auto-refreshing, every tile opens its details)
type Tone = 'ok' | 'warn' | 'bad' | 'muted';
function Tile({ id, icon: Icon, label, value, sub, tone = 'muted', onClick }: { id: string; icon: React.ElementType; label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone; onClick: () => void }) {
  return (
    <button type="button" className={`c3-card c3-stat ${tone === 'ok' ? 'c3-ok' : tone === 'warn' ? 'c3-warn' : tone === 'bad' ? 'c3-bad' : ''}`} data-testid={`tile-${id}`} onClick={onClick} style={{ textAlign: 'start', cursor: 'pointer' }} aria-label={`${label}: افتح التفاصيل`}>
      <div className="c3-muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Icon size={14} aria-hidden />{label}</div><b>{value}</b>{sub && <div className="c3-muted" style={{ fontSize: 12 }}>{sub}</div>}
    </button>
  );
}
function OverviewTab({ onGo }: { onGo: (t: TabKey) => void }) {
  const { hasPermission } = useAuth(); const [o, setO] = useState<Overview | null>(null); const [err, setErr] = useState(''); const [detail, setDetail] = useState<{ title: string; rows: [string, React.ReactNode][] } | null>(null);
  const load = useCallback(() => { api<Overview>('/api/system/overview').then((d) => { setO(d); setErr(''); }).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  if (err && !o) return <div className="c3-card c3-warn" role="alert">{err}</div>; if (!o) return <div className="c3-muted">جارٍ القياس…</div>;
  const memUsed = o.resources.memTotal - o.resources.memFree; const disk = o.resources.disk; const jobs = o.indexing.jobs; const busyJobs = (jobs.queued ?? 0) + (jobs.running ?? 0);
  const open = (title: string, rows: [string, React.ReactNode][]) => setDetail({ title, rows });
  return (
    <div data-testid="sys-overview">
      <div className="c3-muted" style={{ marginBottom: 8 }}>آخر قياس: {dtt(o.generatedAt)} — يتجدد كل 10 ثوانٍ · القيم مقاسة من الجهاز وليست تقديرية.</div>
      <div className="c3-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))' }}>
        <Tile id="server" icon={ServerCog} label="السيرفر" tone="ok" value={`v${o.server.version}`} sub={`يعمل منذ ${dur(o.server.uptimeSec)}`} onClick={() => open('السيرفر', [['الإصدار', o.server.version], ['القناة', o.server.channel], ['Commit', o.server.commit || '—'], ['تاريخ البناء', dtt(o.server.builtAt)], ['مدة التشغيل', dur(o.server.uptimeSec)], ['المنفذ', o.server.port], ['اسم الجهاز', o.server.hostname], ['النظام', o.server.platform], ['Node', o.server.node]])} />
        <Tile id="database" icon={Database} label="قاعدة البيانات" tone={o.database.ok ? 'ok' : 'bad'} value={o.database.ok ? 'تعمل' : 'متوقفة'} sub={o.database.ok ? `${bytes(o.database.sizeBytes)} · ${o.database.latencyMs} م.ث` : o.database.error} onClick={() => open('قاعدة البيانات', [['الحالة', o.database.ok ? 'تعمل' : 'متوقفة'], ['الإصدار', o.database.version ?? '—'], ['الحجم', bytes(o.database.sizeBytes)], ['زمن الاستجابة', `${o.database.latencyMs ?? '—'} م.ث`], ['الاتصالات', o.database.connections ?? '—'], ['معروضة على الشبكة؟', o.network.dbExposed ? 'نعم — خطر!' : 'لا (محلية فقط)']])} />
        <Tile id="network" icon={Network} label="الشبكة المحلية" tone={o.network.dbExposed ? 'bad' : o.network.lanEnabled ? (o.network.httpsReady ? 'ok' : 'warn') : 'muted'} value={o.network.lanEnabled ? 'مفعّلة' : 'معزول'} sub={o.network.lanEnabled ? (o.network.httpsReady ? 'HTTPS جاهز' : 'HTTP فقط') : 'جهاز واحد'} onClick={() => open('الشبكة المحلية', [['الوضع', o.network.mode], ['HTTPS', o.network.httpsReady ? 'جاهز' : o.network.tlsError || 'غير جاهز'], ['العناوين', o.network.addresses.join('، ') || '—']])} />
        <Tile id="remote" icon={Globe} label="الاتصال الخارجي" tone={o.remote.enabled ? (o.remote.tailscale.serving ? 'ok' : 'warn') : 'muted'} value={o.remote.enabled ? 'مفعّل' : 'معطّل'} sub={`Tailscale: ${o.remote.tailscale.installed ? o.remote.tailscale.state : 'غير مثبت'}`} onClick={() => (hasPermission('system.manage') ? onGo('remote') : open('الاتصال الخارجي', [['الحالة', o.remote.enabled ? 'مفعّل' : 'معطّل']]))} />
        <Tile id="services" icon={ServerCog} label="خدمات Windows" tone={!o.services.supported ? 'muted' : o.services.services.every((s) => s.state === 'RUNNING') ? 'ok' : 'bad'} value={o.services.supported ? (o.services.services.every((s) => s.state === 'RUNNING') ? 'تعمل' : 'خلل') : 'غير مدعوم'} sub={o.services.supported ? undefined : 'بيئة غير Windows'} onClick={() => open('خدمات Windows', o.services.supported ? o.services.services.map((s) => [s.label, s.state]) : [['الحالة', 'تُقاس على Windows فقط']])} />
        <Tile id="cpu" icon={Cpu} label="المعالج" tone={o.resources.cpuPercent > 90 ? 'warn' : 'ok'} value={`${o.resources.cpuPercent}%`} sub={`حمل ${o.resources.load.map((x) => x.toFixed(2)).join(' / ')}`} onClick={() => open('المعالج', [['الاستهلاك الحالي', `${o.resources.cpuPercent}%`], ['الحمل (1/5/15 د)', o.resources.load.map((x) => x.toFixed(2)).join(' / ')]])} />
        <Tile id="ram" icon={MemoryStick} label="الذاكرة" tone={memUsed / o.resources.memTotal > 0.92 ? 'warn' : 'ok'} value={`${Math.round((100 * memUsed) / o.resources.memTotal)}%`} sub={`${bytes(memUsed)} من ${bytes(o.resources.memTotal)}`} onClick={() => open('الذاكرة', [['المستخدمة', bytes(memUsed)], ['المتاحة', bytes(o.resources.memFree)], ['الإجمالي', bytes(o.resources.memTotal)], ['ذاكرة برنامج POMS', bytes(o.resources.processRss)]])} />
        <Tile id="disk" icon={HardDrive} label="المساحة المتبقية" tone={o.storage.lowSpace ? 'bad' : 'ok'} value={disk ? bytes(disk.free) : '—'} sub={o.storage.lowSpace ? 'المساحة منخفضة!' : disk ? `من ${bytes(disk.total)}` : ''} onClick={() => open('المساحة', [['المتبقي', bytes(disk?.free)], ['الإجمالي', bytes(disk?.total)], ['مجلد البيانات', o.resources.dataDir], ['تنبيه المساحة المنخفضة', o.storage.lowSpace ? 'نعم' : 'لا']])} />
        {o.storage.volumes.filter((v) => v.id === 'backups').map((v) => <Tile key="disk-backups" id="disk-backups" icon={HardDrive} label="مساحة قرص النسخ الاحتياطية" tone={v.critical ? 'bad' : v.low ? 'warn' : 'ok'} value={bytes(v.free)} sub={v.low ? 'المساحة منخفضة! لا يحذف POMS أي نسخة تلقائيًا' : `من ${bytes(v.total)}`} onClick={() => open('قرص النسخ الاحتياطية', [['المتبقي', bytes(v.free)], ['الإجمالي', bytes(v.total)], ['ملاحظة', 'لا يحذف POMS أي نسخة احتياطية تلقائيًا؛ افرغ مساحة أو انقل النسخ إلى قرص أكبر عند انخفاض المساحة.']])} />)}
        <Tile id="archive" icon={FileArchive} label="حجم الأرشيف" value={bytes(o.storage.archiveBytes)} sub={`قاعدة البيانات ${bytes(o.storage.databaseBytes)}`} onClick={() => open('التخزين', [['الأرشيف والمرفقات', bytes(o.storage.archiveBytes)], ['قاعدة البيانات', bytes(o.storage.databaseBytes)]])} />
        <Tile id="users" icon={Users} label="المستخدمون ذوو جلسات حديثة" value={o.activity.activeUsers} sub={`${o.activity.connectedDevices} جهاز/جلسة (آخر 10 دقائق)`} tone={o.activity.pendingDevices ? 'warn' : 'muted'} onClick={() => (hasPermission('system.manage') ? onGo('devices') : open('النشاط', [['مستخدمون', o.activity.activeUsers], ['جلسات', o.activity.connectedDevices]]))} />
        <Tile id="backup" icon={ShieldCheck} label="آخر نسخة احتياطية" tone={o.backup && o.backup.status === 'verified' ? 'ok' : 'warn'} value={o.backup ? dt(o.backup.lastAt) : 'لا توجد'} sub={o.backup ? `${bytes(o.backup.sizeBytes)} · ${o.backup.status === 'verified' ? 'كاملة' : o.backup.status === 'partial' ? '⚠ غير كاملة' : o.backup.status}` : 'أنشئ نسخة من الإعدادات'} onClick={() => open('النسخ الاحتياطي', o.backup ? [['الوقت', dtt(o.backup.lastAt)], ['الحالة', o.backup.status], ['الحجم', bytes(o.backup.sizeBytes)], ['الملف', o.backup.fileName]] : [['الحالة', 'لم تُنشأ نسخة بعد']])} />
        <Tile id="update" icon={RefreshCw} label="التحديث" value={`v${o.update.current}`} sub={o.update.last ? `آخر: ${UPD_AR[o.update.last.result] ?? o.update.last.result}` : 'لا تحديثات سابقة'} onClick={() => (hasPermission('system.manage') ? onGo('updates') : open('التحديث', [['الإصدار', o.update.current]]))} />
        <Tile id="indexing" icon={Activity} label="الفهرسة و OCR" tone={busyJobs ? 'warn' : 'ok'} value={busyJobs ? `${busyJobs} قيد المعالجة` : 'خاملة'} sub={`${Object.values(o.indexing.documents).reduce((a, b) => a + b, 0)} مستند`} onClick={() => open('الفهرسة والبحث', [...Object.entries(o.indexing.documents).map(([k, v]) => [`مستندات: ${k}`, v] as [string, React.ReactNode]), ...Object.entries(jobs).map(([k, v]) => [`مهام: ${k}`, v] as [string, React.ReactNode])])} />
        <Tile id="errors" icon={AlertTriangle} label="الأخطاء والتحذيرات" tone={o.errors.some((e) => e.level === 'error') ? 'bad' : o.errors.length ? 'warn' : 'ok'} value={o.errors.length} sub={o.errors.length ? 'اضغط للعرض' : 'لا توجد أخطاء مسجلة'} onClick={() => open('الأخطاء والتحذيرات', o.errors.length ? o.errors.map((e) => [`${dtt(e.at)} · ${e.level === 'error' ? 'خطأ' : 'تحذير'}`, e.message] as [string, React.ReactNode]) : [['الحالة', 'لا توجد أخطاء أو تحذيرات منذ آخر تشغيل']])} />
      </div>
      {detail && (
        <Drawer title={detail.title} onClose={() => setDetail(null)}>
          <table className="c3-table" data-testid="tile-detail"><tbody>{detail.rows.map(([k, v], i) => <tr key={i}><th>{k}</th><td dir="auto">{v}</td></tr>)}</tbody></table>
        </Drawer>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ devices and sessions
interface Device { id: string; name: string; kind: string; fullName: string; username: string; firstSeen: string; lastSeen: string; lastIp: string; via: 'local' | 'remote'; approved: boolean; revokedAt: string | null; activeSessions: number }
function DevicesTab() {
  const n = useNotify(); const { data, reload } = useLoad<{ devices: Device[]; sessions: { id: string; fullName: string; deviceName: string; via: string; ip: string; lastActiveAt: string; totp: boolean }[]; policy: { requireApprovalLocal: boolean; alertNewDevice: boolean } }>('/api/system/devices');
  const log = useLoad<{ rows: { id: string; at: string; username: string; ip: string; via: string; result: string; detail: string; deviceName: string | null }[] }>('/api/system/login-log'); const [failedOnly, setFailedOnly] = useState(false);
  const act = (p: string, ok: string) => api(p, 'POST', {}).then(() => { n.ok(ok); reload(); log.reload(); }).catch(n.bad);
  const KIND: Record<string, string> = { pc: 'كمبيوتر', phone: 'هاتف', tablet: 'تابلت', other: 'جهاز' };
  if (!data) return <div className="c3-muted">جارٍ التحميل…</div>;
  const rows = (log.data?.rows ?? []).filter((r) => !failedOnly || r.result !== 'ok');
  return (
    <div data-testid="sys-devices">
      <div className="c3-card"><div className="c3-bar"><b>الأجهزة المعروفة</b><span style={{ flex: 1 }} />
        <label><input type="checkbox" checked={data.policy.requireApprovalLocal} onChange={(e) => api('/api/system/device-policy', 'PUT', { ...data.policy, requireApprovalLocal: e.target.checked }).then(() => reload()).catch(n.bad)} /> اشتراط اعتماد الأجهزة داخل المكتب أيضاً</label>
        <Button variant="secondary" size="sm" onClick={() => void act('/api/system/sessions/terminate-remote', 'أُنهيت كل الجلسات البعيدة')}>إنهاء كل الجلسات البعيدة</Button></div>
        <div className="c3-muted">الجهاز يُعرَّف برمز عشوائي في المتصفح وليس بعنوان IP. الدخول من الخارج لا يعمل إلا من جهاز معتمد. الجهاز الجديد يرسل تنبيهاً للمدير.</div>
        {data.devices.length === 0 ? <div className="c3-muted" style={{ padding: 12 }}>لا توجد أجهزة مسجلة بعد.</div> : (
          <DataTable<(typeof data.devices)[number]> testId="sys-devices-table" rowTestId="device-row" caption="الأجهزة المتصلة" rows={data.devices} rowKey={(d) => d.id} columns={[
            { id: 'name', header: 'الجهاز', cell: (d) => d.name },
            { id: 'user', header: 'المستخدم', cell: (d) => d.fullName },
            { id: 'kind', header: 'النوع', cell: (d) => KIND[d.kind] },
            { id: 'via', header: 'الاتصال', cell: (d) => (d.via === 'remote' ? 'عن بُعد' : 'محلي') },
            { id: 'first', header: 'أول اتصال', cell: (d) => dt(d.firstSeen) },
            { id: 'last', header: 'آخر اتصال', cell: (d) => dtt(d.lastSeen) },
            { id: 'sessions', header: 'الجلسات', cell: (d) => d.activeSessions },
            { id: 'state', header: 'الاعتماد', cell: (d) => <Badge tone={chipTone(d.revokedAt ? 'bad' : d.approved ? 'ok' : 'warn')}>{d.revokedAt ? 'ملغى' : d.approved ? 'معتمد' : 'ينتظر الاعتماد'}</Badge> },
            { id: 'act', header: <span className="sr-only">إجراء</span>, label: 'إجراء', cell: (d) => <>{(!d.approved || d.revokedAt) && <Button variant="primary" size="sm" onClick={() => void act(`/api/system/devices/${d.id}/approve`, 'تم اعتماد الجهاز')}>اعتماد</Button>} {d.approved && !d.revokedAt && <Button variant="secondary" size="sm" onClick={() => void act(`/api/system/devices/${d.id}/revoke`, 'أُلغي اعتماد الجهاز وأُنهيت جلساته')}>إلغاء الاعتماد</Button>}</> },
          ]} />)}
      </div>
      <div className="c3-card" style={{ marginTop: 12 }}><b>الجلسات الحالية</b>
        {data.sessions.length === 0 ? <div className="c3-muted" style={{ padding: 12 }}>لا توجد جلسات نشطة.</div> : <DataTable<(typeof data.sessions)[number]> testId="sys-sessions-table" caption="الجلسات الحالية" rows={data.sessions} rowKey={(x) => x.id} columns={[
          { id: 'user', header: 'المستخدم', cell: (x) => x.fullName },
          { id: 'device', header: 'الجهاز', cell: (x) => x.deviceName },
          { id: 'via', header: 'الاتصال', cell: (x) => (x.via === 'remote' ? 'عن بُعد' : 'محلي') },
          { id: 'totp', header: '2FA', cell: (x) => (x.totp ? '✓' : '—') },
          { id: 'ip', header: 'العنوان', cell: (x) => <span dir="ltr">{x.ip}</span> },
          { id: 'active', header: 'آخر نشاط', cell: (x) => dtt(x.lastActiveAt) },
          { id: 'act', header: <span className="sr-only">إجراء</span>, label: 'إجراء', cell: (x) => <Button variant="secondary" size="sm" onClick={() => void act(`/api/system/sessions/${x.id}/terminate`, 'أُنهيت الجلسة')}>إنهاء</Button> },
        ]} />}
      </div>
      <div className="c3-card" style={{ marginTop: 12 }}><div className="c3-bar"><b>سجل الدخول</b><span style={{ flex: 1 }} /><label><input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} /> المحاولات الفاشلة فقط</label></div>
        {rows.length === 0 ? <div className="c3-muted" style={{ padding: 12 }}>{failedOnly ? 'لا توجد محاولات فاشلة.' : 'لا توجد سجلات.'}</div> : <DataTable<(typeof rows)[number]> testId="sys-login-log" caption="سجل الدخول" rows={rows} rowKey={(r) => String(r.id)} pageSizes={[25, 50, 100]} defaultPageSize={25} resetKey={failedOnly} columns={[
          { id: 'at', header: 'الوقت', cell: (r) => dtt(r.at) },
          { id: 'user', header: 'المستخدم', cell: (r) => r.username },
          { id: 'result', header: 'النتيجة', cell: (r) => <Badge tone={chipTone(r.result === 'ok' ? 'ok' : 'warn')}>{RESULT_AR[r.result] ?? r.result}</Badge> },
          { id: 'via', header: 'الاتصال', cell: (r) => (r.via === 'remote' ? 'عن بُعد' : 'محلي') },
          { id: 'device', header: 'الجهاز', cell: (r) => r.deviceName ?? '—' },
          { id: 'ip', header: 'العنوان', cell: (r) => <span dir="ltr">{r.ip}</span> },
        ]} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ remote access wizard (Tailscale)
interface RemoteStatus { settings: { enabled: boolean }; tailscale: { installed: boolean; state: string; dnsName: string; httpsCertsEnabled: boolean; serving: boolean; ips: string[] }; url: string; allowedUsers: { id: string; fullName: string; username: string; totp: boolean }[]; remoteSessions: number; failed24h: number }
function RemoteTab() {
  const n = useNotify(); const { employee } = useAuth(); const isSuper = employee?.role === 'super_admin';
  const { data, reload } = useLoad<RemoteStatus>('/api/remote/status'); const emps = useLoad<{ employees?: { id: string; fullName: string; username: string; permissions: string[] }[] }>('/api/system/employees');
  const grants = useLoad<{ grants: { employeeId: string; name: string; until: string }[] }>('/api/system/support-grants'); const [qr, setQr] = useState('');
  useEffect(() => { if (data?.url) void makeQrDataUrl(data.url, { margin: 3, width: 180 }).then(setQr).catch(() => setQr('')); else setQr(''); }, [data?.url]);
  if (!data) return <div className="c3-muted">جارٍ التحميل…</div>;
  const ts = data.tailscale; const step = (ok: boolean, label: string, help: string) => <li style={{ margin: '6px 0' }}>{ok ? <CheckCircle2 size={15} color="#1a7f4b" aria-hidden /> : <XCircle size={15} color="#b3261e" aria-hidden />} <b>{label}</b><div className="c3-muted" style={{ marginInlineStart: 22 }}>{help}</div></li>;
  const toggle = (enabled: boolean) => api<{ note: string }>('/api/remote/settings', 'PUT', { enabled }).then((r) => { n.ok(r.note || 'تم'); reload(); }).catch(n.bad);
  return (
    <div data-testid="sys-remote">
      <div className="c3-card"><div className="c3-bar"><b>الوصول من خارج المكتب (Tailscale)</b><span style={{ flex: 1 }} /><Badge tone={chipTone(data.settings.enabled ? 'ok' : 'warn')} data-testid="remote-state">{data.settings.enabled ? 'مفعّل' : 'معطّل (الافتراضي)'}</Badge></div>
        <div className="c3-muted">يمرّ الاتصال عبر شبكة خاصة مشفرة (VPN) بين أجهزتك ومكتبك فقط. لا يُفتح أي منفذ على الإنترنت، ولا يُعرَّض PostgreSQL، ولا يُستخدم نفق عام. نفس قاعدة البيانات والحسابات والصلاحيات.</div>
        <ol style={{ listStyle: 'none', padding: 0, marginTop: 10 }}>
          {step(ts.installed, '١. تثبيت Tailscale على كمبيوتر السيرفر', 'نزّله من tailscale.com/download (يحتاج إنترنت مرة واحدة).')}
          {step(ts.installed && ts.state === 'Running', '٢. تسجيل الدخول بحساب Tailscale', 'افتح تطبيق Tailscale على السيرفر وسجّل الدخول (حساب خارجي يخص المكتب). الحالة الحالية: ' + (ts.installed ? ts.state : 'غير مثبت'))}
          {step(ts.httpsCertsEnabled, '٣. تفعيل شهادات HTTPS في لوحة Tailscale', 'من admin console ← DNS ← Enable HTTPS (مجاني). يلزم لتعمل الشهادة على الهاتف دون تحذير.')}
          {step(data.settings.enabled && ts.serving, '٤. تفعيل الوصول عن بُعد من هنا', isSuper ? 'الزر أدناه ينشر النظام داخل شبكتك الخاصة فقط.' : 'يفعّله مدير النظام (الحساب الرئيسي) فقط.')}
          {step(data.allowedUsers.some((u) => u.totp), '٥. منح الموظفين الصلاحية وتفعيل المصادقة الثنائية من داخل المكتب', 'كل مستخدم بعيد: صلاحية «الدخول من خارج المكتب» + تطبيق مصادقة (Google/Microsoft Authenticator) من «أمان حسابي».')}
          {step(true, '٦. اعتماد الأجهزة', 'أول دخول من جهاز جديد يظهر في «الأجهزة والجلسات» لاعتماده يدوياً.')}
        </ol>
        <div className="c3-bar">{isSuper && (data.settings.enabled ? <Button variant="secondary" size="sm" data-testid="remote-disable" onClick={() => void toggle(false)}>تعطيل الوصول عن بُعد وإنهاء الجلسات البعيدة</Button> : <Button variant="primary" size="sm" data-testid="remote-enable" disabled={!ts.installed || ts.state !== 'Running'} onClick={() => void toggle(true)}>تفعيل الوصول عن بُعد</Button>)}<Button variant="secondary" size="sm" onClick={reload}><RefreshCw size={13} /> تحديث الحالة</Button></div>
        <div className="c3-muted" style={{ marginTop: 8 }}>التكلفة والحسابات الخارجية: حساب Tailscale مطلوب (خطة مجانية بحدود للاستخدام الشخصي؛ للاستخدام المؤسسي راجع خطط وشروط Tailscale الحالية). لا تُخزَّن مفاتيح Tailscale داخل البرنامج. لم يُختبر الاتصال الخارجي الفعلي هنا قبل إعداد الحساب: جرّبه من شبكة خارجية (بيانات الهاتف) قبل الاعتماد عليه.</div>
      </div>
      {data.settings.enabled && (
        <div className="c3-card" style={{ marginTop: 12 }} data-testid="remote-live"><b>عنوان الدخول من الخارج</b>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>{qr && <img src={qr} alt="رمز QR لعنوان الدخول عن بُعد" width={150} height={150} style={{ background: '#fff', padding: 8, borderRadius: 8 }} />}<div><a href={data.url} dir="ltr" target="_blank" rel="noreferrer">{data.url}</a><div className="c3-muted">جلسات بعيدة الآن: {data.remoteSessions} · محاولات فاشلة (24 ساعة): {data.failed24h}</div></div></div></div>)}
      <div className="c3-card" style={{ marginTop: 12 }}><b>المستخدمون المصرح لهم بالدخول من الخارج</b>
        {data.allowedUsers.length === 0 ? <div className="c3-muted" style={{ padding: 8 }}>لم يُمنح أحد الصلاحية بعد (المدير الرئيسي مصرح دائماً).</div> : <table className="c3-table"><tbody>{data.allowedUsers.map((u) => <tr key={u.id}><td>{u.fullName}</td><td dir="ltr">{u.username}</td><td><Badge tone={chipTone(u.totp ? 'ok' : 'warn')}>{u.totp ? '2FA مفعّلة' : 'بدون 2FA — لن يستطيع الدخول'}</Badge></td><td>{isSuper && <Button variant="secondary" size="sm" onClick={() => api(`/api/remote/users/${u.id}`, 'POST', { allow: false }).then(() => { n.ok('سُحبت الصلاحية'); reload(); }).catch(n.bad)}>سحب الصلاحية</Button>}</td></tr>)}</tbody></table>}
        {isSuper && emps.data?.employees && <div className="c3-bar" style={{ marginTop: 8 }}><Select className="h-9 w-auto max-w-full" aria-label="موظف لمنحه صلاحية الدخول من الخارج" id="grant-user" defaultValue=""><option value="">— اختر موظفاً —</option>{emps.data.employees.filter((e) => !data.allowedUsers.some((u) => u.id === e.id)).map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</Select><Button variant="secondary" size="sm" onClick={() => { const id = (document.getElementById('grant-user') as HTMLSelectElement).value; if (id) void api(`/api/remote/users/${id}`, 'POST', { allow: true }).then(() => { n.ok('مُنحت الصلاحية'); reload(); }).catch(n.bad); }}>منح الصلاحية</Button></div>}
      </div>
      <div className="c3-card" style={{ marginTop: 12 }}><b>دعم فني عن بُعد مؤقت</b><div className="c3-muted">بموافقتك فقط، لحساب محدد ولمدة محدودة (1–72 ساعة)، قابل للإلغاء ومسجل في سجل الأمان. لا يوجد حساب مطور مخفي ولا صلاحية دائمة. أنشئ للمطور حساباً محدود الصلاحيات من «الموظفون» أولاً.</div>
        {(grants.data?.grants ?? []).map((g) => <div key={g.employeeId} className="c3-bar"><span>{g.name} — حتى {dtt(g.until)}</span>{isSuper && <Button variant="secondary" size="sm" onClick={() => api(`/api/system/support-grants/${g.employeeId}`, 'DELETE').then(() => { n.ok('أُلغي التصريح'); grants.reload(); }).catch(n.bad)}>إلغاء الآن</Button>}</div>)}
        {isSuper && emps.data?.employees && <div className="c3-bar"><Select className="h-9 w-auto max-w-full" aria-label="حساب الدعم الفني" id="support-user" defaultValue=""><option value="">— حساب الدعم —</option>{emps.data.employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</Select><Select className="h-9 w-auto max-w-full" aria-label="مدة الدعم" id="support-hours" defaultValue="4">{[1, 2, 4, 8, 24, 72].map((h) => <option key={h} value={h}>{h} ساعة</option>)}</Select><Button variant="secondary" size="sm" onClick={() => { const id = (document.getElementById('support-user') as HTMLSelectElement).value; const hours = Number((document.getElementById('support-hours') as HTMLSelectElement).value); if (id) void api('/api/system/support-grants', 'POST', { employeeId: id, hours }).then(() => { n.ok('مُنح تصريح الدعم المؤقت'); grants.reload(); }).catch(n.bad); }}>منح تصريح مؤقت</Button></div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ Update Center
interface RelList { current: string; releases: { tag: string; version: string; prerelease: boolean; publishedAt?: string; sizeBytes: number; hasSha: boolean }[]; error?: string }
interface UpdStatus { current: { version: string; commit: string; builtAt: string }; settings: { repo: string; channel: string; windowStart: string; windowEnd: string }; tokenSet: boolean; staged: { version: string; source: string; sha256: string; verifiedAt: string; fileCount: number; manifest: { notesAr: string; minFromVersion: string; commit: string } } | null; schedule: { version: string; runAt: string } | null; lastCheck: { available: boolean; version?: string; notes?: string; sizeBytes?: number; publishedAt?: string; error?: string; checkedAt: string } | null; log: { id: string; at: string; from: string; to: string; source: string; result: string; detail: string; actor: string }[] }
export function UpdatesTab() {
  const n = useNotify(); const { employee } = useAuth(); const isSuper = employee?.role === 'super_admin'; const { data, reload } = useLoad<UpdStatus>('/api/update/status'); const [busy, setBusy] = useState(''); const [token, setToken] = useState(''); const [usb, setUsb] = useState(''); const [when, setWhen] = useState(''); const [errs, setErrs] = useState<string[]>([]); const [rels, setRels] = useState<RelList | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => { setBusy(key); setErrs([]); try { await fn(); if (ok) n.ok(ok); } catch (e) { const er = e as Error & { errors?: string[] }; setErrs([errMsg(e)]); n.bad(e); void er; } finally { setBusy(''); reload(); } };
  if (!data) return <div className="c3-muted">جارٍ التحميل…</div>; const lc = data.lastCheck; const st = data.staged;
  const postStage = async (p: string, body?: BodyInit, json?: unknown) => { try { return await (body ? apiRequest(p, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } }) : api(p, 'POST', json)); } catch (e) { throw e; } };
  const stageErrors = (e: unknown) => { const m = errMsg(e); setErrs([m]); };
  return (
    <div data-testid="sys-updates">
      <div className="c3-card"><div className="c3-bar"><b>الإصدار الحالي: <span dir="ltr" data-testid="upd-current">{data.current.version}</span></b><span className="c3-muted">{data.current.commit && `Commit ${data.current.commit.slice(0, 8)}`}</span><span style={{ flex: 1 }} />
        <Button variant="primary" size="sm" data-testid="upd-check" disabled={!!busy} onClick={() => void run('check', () => api('/api/update/check', 'POST', {}))}><RefreshCw size={13} /> التحقق من التحديثات</Button></div>
        {lc && <div style={{ marginTop: 8 }} data-testid="upd-last-check">{lc.error ? <div className="c3-warn c3-card">{lc.error}</div> : lc.available ? <div><b>إصدار متاح: <span dir="ltr">{lc.version}</span></b> · {bytes(lc.sizeBytes)} · {dt(lc.publishedAt)}<pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '6px 0' }}>{lc.notes}</pre>
          <Button variant="primary" size="sm" data-testid="upd-download" disabled={!!busy} onClick={() => void run('dl', async () => { try { await api('/api/update/download', 'POST', {}); } catch (e) { stageErrors(e); throw e; } }, 'تم التنزيل والتحقق من SHA256 والتوقيع')}><Download size={13} /> تنزيل والتحقق</Button></div> : <div className="c3-muted">أنت على أحدث إصدار متاح (آخر فحص {dtt(lc.checkedAt)}).</div>}</div>}
        {errs.map((e, i) => <div key={i} className="c3-card c3-warn" role="alert" style={{ marginTop: 8 }}>{e}</div>)}
      </div>
      <div className="c3-card" style={{ marginTop: 12 }} data-testid="upd-releases"><div className="c3-bar"><b>الإصدارات المعتمدة المتاحة</b>
        <Button variant="secondary" size="sm" data-testid="upd-list" disabled={!!busy} onClick={() => void run('list', async () => { const r = await api<RelList>('/api/update/releases'); setRels(r); if (r.error) setErrs([r.error]); })}><RefreshCw size={13} /> عرض الإصدارات</Button></div>
        {rels && (rels.releases.length === 0 ? <div className="c3-muted" style={{ padding: 8 }} data-testid="upd-no-releases">لا توجد إصدارات معتمدة أحدث من الإصدار الحالي.</div> : (
          <table className="c3-table"><thead><tr><th>الإصدار</th><th>القناة</th><th>الحجم</th><th>التاريخ</th><th /></tr></thead><tbody>{rels.releases.map((x) => (
            <tr key={x.tag} data-testid="upd-release"><td dir="ltr">{x.version}</td><td>{x.prerelease ? 'تجريبي' : 'مستقر'}</td><td>{bytes(x.sizeBytes)}</td><td>{dt(x.publishedAt)}</td>
              <td><Button variant="primary" size="sm" data-testid={`upd-pick-${x.version}`} disabled={!!busy || !x.hasSha} title={x.hasSha ? undefined : 'لا يوجد ملف SHA256 منشور: لن يُنزَّل'} onClick={() => void run('dl-' + x.tag, async () => { try { await api('/api/update/download', 'POST', { tag: x.tag }); } catch (e) { stageErrors(e); throw e; } }, `تم تنزيل الإصدار ${x.version} والتحقق منه`)}><Download size={13} /> تنزيل هذا الإصدار</Button></td></tr>))}</tbody></table>))}
        <div className="c3-muted">لا تُعرض إلا الإصدارات الأحدث من الحالية والتي لها حزمة POMS-Update؛ يُتحقق من التوقيع وSHA256 بعد التنزيل، ولا يُنزَّل إصدار أقدم أبداً.</div></div>
      <div className="c3-card" style={{ marginTop: 12 }} data-testid="upd-staged"><b>حزمة جاهزة للتثبيت</b>
        {!st ? <div className="c3-muted" style={{ padding: 8 }}>لا توجد حزمة جاهزة. نزّل تحديثاً من GitHub، أو اختر ملفاً/فلاشة بدون إنترنت.</div> : (
          <div><table className="c3-table"><tbody><tr><th>الإصدار</th><td dir="ltr">{st.version}</td><th>المصدر</th><td>{st.source === 'github' ? 'GitHub (إصدار خاص)' : st.source === 'usb' ? 'فلاشة / مجلد' : 'ملف محلي'}</td></tr><tr><th>SHA256</th><td dir="ltr" colSpan={3} style={{ wordBreak: 'break-all' }}>{st.sha256}</td></tr><tr><th>التحقق</th><td colSpan={3}><Badge tone="success">التوقيع الرقمي ✓</Badge> <Badge tone="success">سلامة {st.fileCount} ملفاً ✓</Badge> <Badge tone="success">توافق الإصدار ✓</Badge> {dtt(st.verifiedAt)}</td></tr></tbody></table>
            {st.manifest.notesAr && <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{st.manifest.notesAr}</pre>}
            <div className="c3-muted">قبل التثبيت: نسخة احتياطية مشفرة إلزامية + نسخة للقاعدة؛ ثم إيقاف الخدمة، استبدال ملفات البرنامج، ترحيل القاعدة، فحص صحي. عند أي فشل يتم التراجع تلقائياً. بيانات المكتب لا تُمس.</div>
            <div className="c3-bar" style={{ marginTop: 8 }}>{isSuper && <Button variant="primary" size="sm" data-testid="upd-apply" disabled={!!busy} onClick={() => { if (window.confirm(`تثبيت الإصدار ${st.version} الآن؟ سيتوقف النظام لدقائق قليلة.`)) void run('apply', () => api('/api/update/apply', 'POST', { version: st.version }), 'بدأ التحديث: ستنقطع الجلسة قليلاً ثم يعود النظام بالإصدار الجديد.'); }}>تثبيت الآن</Button>}
              {isSuper && <><Input className="h-9 w-auto max-w-full" type="datetime-local" aria-label="موعد التحديث المجدول" value={when} onChange={(e) => setWhen(e.target.value)} /><Button variant="secondary" size="sm" disabled={!when || !!busy} onClick={() => void run('sch', async () => { try { await api('/api/update/schedule', 'POST', { at: new Date(when).toISOString() }); } catch (e) { if ((e as { code?: string }).code === 'outside_window' && window.confirm(`${errMsg(e)}\nمتابعة رغم ذلك؟`)) await api('/api/update/schedule', 'POST', { at: new Date(when).toISOString(), outsideWindow: true }); else throw e; } }, 'تمت الجدولة')}>جدولة</Button></>}
              {data.schedule && <Badge tone="warn">مجدول: {dtt(data.schedule.runAt)} <button type="button" style={{ border: 0, background: 'none', cursor: 'pointer' }} aria-label="إلغاء الجدولة" onClick={() => void run('unsch', () => api('/api/update/schedule', 'DELETE'), 'أُلغيت الجدولة')}>✕</button></Badge>}
              <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => void run('rm', () => api('/api/update/staged', 'DELETE'), 'حُذفت الحزمة')}>حذف الحزمة</Button></div></div>)}
      </div>
      <div className="c3-card" style={{ marginTop: 12 }}><b>تحديث بدون إنترنت</b>
        <div className="c3-bar"><label className={buttonClass()}>اختيار ملف التحديث (.zip)<input type="file" accept=".zip" data-testid="upd-file" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void run('file', async () => { try { await postStage('/api/update/stage-upload', await f.arrayBuffer() as unknown as BodyInit); } catch (er) { stageErrors(er); throw er; } }, 'تم التحقق من الحزمة'); e.target.value = ''; }} /></label>
          <Input className="h-9 w-auto max-w-full" type="text" dir="ltr" placeholder="E:\POMS-Update-4.1.1.zip" aria-label="مسار ملف التحديث على الفلاشة" value={usb} onChange={(e) => setUsb(e.target.value)} style={{ minWidth: 260 }} /><Button variant="secondary" size="sm" disabled={!usb || !!busy} onClick={() => void run('usb', async () => { try { await api('/api/update/stage-path', 'POST', { path: usb }); } catch (er) { stageErrors(er); throw er; } }, 'تم التحقق من الحزمة')}>تجهيز من مسار الفلاشة</Button></div>
        <div className="c3-muted">تُرفض أي حزمة غير موقّعة بالمفتاح المعتمد أو معدّلة أو أقدم من الحالية أو غير متوافقة.</div></div>
      <div className="c3-card" style={{ marginTop: 12 }}><b>إعدادات التحديث</b>
        <UpdSettings data={data} isSuper={isSuper} token={token} setToken={setToken} reload={reload} /></div>
      <div className="c3-card" style={{ marginTop: 12 }}><b>سجل التحديثات</b>{data.log.length === 0 ? <div className="c3-muted" style={{ padding: 8 }}>لا توجد تحديثات سابقة.</div> : <DataTable<(typeof data.log)[number]> testId="upd-log" caption="سجل التحديثات" rows={data.log} rowKey={(l) => String(l.id)} pageSizes={[25, 50, 100]} defaultPageSize={25} columns={[
          { id: 'at', header: 'الوقت', cell: (l) => dtt(l.at) },
          { id: 'from', header: 'من', cell: (l) => <span dir="ltr">{l.from}</span> },
          { id: 'to', header: 'إلى', cell: (l) => <span dir="ltr">{l.to}</span> },
          { id: 'result', header: 'النتيجة', cell: (l) => <Badge tone={chipTone(l.result === 'success' ? 'ok' : l.result === 'started' ? '' : 'warn')}>{UPD_AR[l.result] ?? l.result}</Badge> },
          { id: 'source', header: 'المصدر', cell: (l) => l.source },
          { id: 'detail', header: 'التفاصيل', cell: (l) => l.detail },
        ]} />}</div>
    </div>
  );
}
function UpdSettings({ data, isSuper, token, setToken, reload }: { data: UpdStatus; isSuper: boolean; token: string; setToken: (s: string) => void; reload: () => void }) {
  const n = useNotify(); const [repo, setRepo] = useState(data.settings.repo); const [channel, setChannel] = useState(data.settings.channel); const [ws, setWs] = useState(data.settings.windowStart); const [we, setWe] = useState(data.settings.windowEnd);
  return (
    <div className="c3-grid">
      <label className="c3-field"><span>مستودع الإصدارات (owner/name)</span><Input className="h-9 w-auto max-w-full" type="text" dir="ltr" aria-label="مستودع الإصدارات" disabled={!isSuper} value={repo} onChange={(e) => setRepo(e.target.value)} /></label>
      <label className="c3-field"><span>القناة</span><Select className="h-9 w-auto max-w-full" aria-label="قناة التحديث" disabled={!isSuper} value={channel} onChange={(e) => setChannel(e.target.value)}><option value="prerelease">تجريبية (Pre-release)</option><option value="stable">مستقرة فقط</option></Select></label>
      <label className="c3-field"><span>نافذة الصيانة: من</span><Input className="h-9 w-auto max-w-full" type="time" aria-label="بداية نافذة الصيانة" disabled={!isSuper} value={ws} onChange={(e) => setWs(e.target.value)} /></label>
      <label className="c3-field"><span>إلى</span><Input className="h-9 w-auto max-w-full" type="time" aria-label="نهاية نافذة الصيانة" disabled={!isSuper} value={we} onChange={(e) => setWe(e.target.value)} /></label>
      {isSuper && <div style={{ gridColumn: '1 / -1' }}><Button variant="secondary" size="sm" onClick={() => api('/api/update/settings', 'PUT', { repo, channel, autoCheck: false, windowStart: ws, windowEnd: we }).then(() => { n.ok('حُفظت الإعدادات'); reload(); }).catch(n.bad)}>حفظ الإعدادات</Button></div>}
      <label className="c3-field" style={{ gridColumn: '1 / -1' }}><span>رمز وصول GitHub للقراءة فقط (للمستودع الخاص) {data.tokenSet ? <Badge tone="success">محفوظ ومشفّر</Badge> : <Badge tone="warn">غير محفوظ</Badge>}</span>
        <div className="c3-bar"><input type="password" dir="ltr" aria-label="رمز وصول GitHub" autoComplete="off" placeholder="fine-grained token: Contents → Read-only" disabled={!isSuper} value={token} onChange={(e) => setToken(e.target.value)} style={{ minWidth: 300 }} />
          {isSuper && <><Button variant="secondary" size="sm" disabled={!token} onClick={() => api('/api/update/token', 'PUT', { token }).then(() => { setToken(''); n.ok('حُفظ الرمز مشفّراً (لا يظهر بعد الآن)'); reload(); }).catch(n.bad)}>حفظ الرمز</Button>{data.tokenSet && <Button variant="secondary" size="sm" onClick={() => api('/api/update/token', 'PUT', { token: '' }).then(() => { n.ok('حُذف الرمز'); reload(); }).catch(n.bad)}>حذف الرمز</Button>}</>}</div>
        <span className="c3-muted">لا يُخزَّن الرمز في ملفات التثبيت أبداً؛ يُحفظ مشفراً في قاعدة بيانات المكتب فقط. استخدم رمزاً للقراءة فقط على هذا المستودع وحده.</span></label>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ diagnostics + support + my security
interface Diag { generatedAt: string; version: string; items: { id: string; title: string; status: 'ok' | 'warn' | 'fail' | 'na'; detail: string; help?: string }[]; summary: Record<string, number> }
function DiagnosticsTab() {
  const n = useNotify(); const [d, setD] = useState<Diag | null>(null); const [busy, setBusy] = useState(false);
  const run = useCallback(() => { setBusy(true); api<Diag>(`/api/system/diagnostics?client=${encodeURIComponent('4.1.0')}`).then(setD).catch(n.bad).finally(() => setBusy(false)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [run]);
  const ST = { ok: ['سليم', 'ok'], warn: ['تنبيه', 'warn'], fail: ['خلل', 'bad'], na: ['غير منطبق', ''] } as const;
  return (
    <div data-testid="sys-diagnostics"><div className="c3-card"><div className="c3-bar"><b>مركز تشخيص الأعطال</b><span style={{ flex: 1 }} /><Button variant="primary" size="sm" disabled={busy} onClick={run}><RefreshCw size={13} /> {busy ? 'جارٍ الفحص…' : 'إعادة الفحص'}</Button><Button variant="secondary" size="sm" data-testid="diag-report" onClick={() => void download('/api/system/support-report', 'poms-diagnostics.json', 'POST', {}).then(() => n.ok('صُدّر التقرير (بلا كلمات مرور أو بيانات مواطنين)')).catch(n.bad)}><Download size={13} /> تصدير تقرير تشخيص</Button></div>
      {d && <div className="c3-muted">سليم {d.summary.ok} · تنبيه {d.summary.warn} · خلل {d.summary.fail} · غير منطبق {d.summary.na}</div>}
      {!d ? <div className="c3-muted">جارٍ الفحص…</div> : <table className="c3-table"><tbody>{d.items.map((i) => <tr key={i.id} data-testid={`diag-${i.id}`}><td><b>{i.title}</b></td><td><Badge tone={chipTone(ST[i.status][1])}>{ST[i.status][0]}</Badge></td><td>{i.detail}{i.status !== 'ok' && i.status !== 'na' && i.help && <div className="c3-muted">الحل: {i.help}</div>}</td></tr>)}</tbody></table>}</div></div>
  );
}
function SupportTab() {
  const n = useNotify(); const { data } = useLoad<{ issues: { id: string; title: string; body: string }[]; version: { version: string; commit: string; builtAt: string; channel: string; minClient: string } }>('/api/system/known-issues');
  if (!data) return <div className="c3-muted">جارٍ التحميل…</div>;
  return (
    <div data-testid="sys-support"><div className="c3-card"><b>الدعم الفني</b>
      <table className="c3-table"><tbody><tr><th>الإصدار</th><td dir="ltr">{data.version.version}</td><th>القناة</th><td>{data.version.channel}</td></tr><tr><th>Commit</th><td dir="ltr">{data.version.commit || '—'}</td><th>تاريخ البناء</th><td>{dtt(data.version.builtAt)}</td></tr><tr><th>أدنى عميل مدعوم</th><td dir="ltr">{data.version.minClient}</td><th /><td /></tr></tbody></table>
      <div className="c3-bar" style={{ marginTop: 8 }}><Button variant="primary" size="sm" onClick={() => void download('/api/system/support-report', 'poms-diagnostics.json', 'POST', {}).then(() => n.ok('صُدّر التقرير: أرسله للمطور يدوياً')).catch(n.bad)}><Download size={13} /> إنشاء وتصدير تقرير تشخيص</Button></div>
      <div className="c3-muted">التقرير يحتوي حالات وأعداداً فقط. لا يُرسل شيء تلقائياً: أنت من يقرر إرساله. الدعم عن بُعد (إن لزم) يمنحه المدير لحساب محدد لمدة محدودة من «الوصول عن بُعد» ويُسجَّل ويُلغى في أي وقت؛ لا يوجد حساب مطور مخفي.</div></div>
      <div className="c3-card" style={{ marginTop: 12 }}><b>المشكلات المعروفة وحلول المشكلات الشائعة</b>{data.issues.map((i) => <details key={i.id} style={{ margin: '6px 0' }}><summary style={{ cursor: 'pointer' }}>{i.title}</summary><div className="c3-muted" style={{ padding: '4px 12px' }}>{i.body}</div></details>)}</div></div>
  );
}
function SecurityTab() {
  const n = useNotify(); const st = useLoad<{ enabled: boolean; since: string | null; remoteAllowed: boolean }>('/api/me/2fa'); const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null); const [code, setCode] = useState(''); const [codes, setCodes] = useState<string[] | null>(null);
  if (!st.data) return <div className="c3-muted">جارٍ التحميل…</div>;
  return (
    <div data-testid="sys-security"><div className="c3-card"><div className="c3-bar"><b>المصادقة الثنائية (2FA)</b><Badge tone={chipTone(st.data.enabled ? 'ok' : 'warn')}>{st.data.enabled ? `مفعّلة منذ ${dt(st.data.since)}` : 'غير مفعّلة'}</Badge></div>
      <div className="c3-muted">مطلوبة للدخول من خارج المكتب {st.data.remoteAllowed ? '(حسابك مصرح له بذلك)' : '(حسابك غير مصرح له بالدخول من الخارج حالياً)'}. فعّلها من داخل المكتب باستخدام Google Authenticator أو Microsoft Authenticator.</div>
      {!st.data.enabled && !setup && <Button variant="primary" size="sm" data-testid="2fa-start" onClick={() => void api<{ secret: string; uri: string; qr: string }>('/api/me/2fa/setup', 'POST', {}).then(setSetup).catch(n.bad)}>تفعيل المصادقة الثنائية</Button>}
      {setup && !codes && <div style={{ marginTop: 8 }}><div>١. امسح الرمز بتطبيق المصادقة (أو أدخل المفتاح يدوياً): <b dir="ltr" data-testid="2fa-secret">{setup.secret}</b></div><img src={setup.qr} alt="رمز QR للمصادقة الثنائية" width={180} height={180} style={{ background: '#fff', padding: 6, borderRadius: 8 }} />
        <div className="c3-bar"><Input className="h-9 w-auto max-w-full" type="text" inputMode="numeric" dir="ltr" aria-label="رمز التحقق المكوّن من 6 أرقام" placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} /><Button variant="primary" size="sm" onClick={() => void api<{ recoveryCodes: string[] }>('/api/me/2fa/confirm', 'POST', { code }).then((r) => { setCodes(r.recoveryCodes); st.reload(); }).catch(n.bad)}>تأكيد وتفعيل</Button></div></div>}
      {codes && <div className="c3-card c3-warn" style={{ marginTop: 8 }} data-testid="2fa-recovery"><b>رموز الاسترداد (تظهر مرة واحدة فقط — احفظها في مكان آمن):</b><pre dir="ltr" style={{ margin: 6 }}>{codes.join('\n')}</pre><Button variant="secondary" size="sm" onClick={() => { setCodes(null); setSetup(null); setCode(''); }}>حفظتها</Button></div>}
      {st.data.enabled && !codes && <div className="c3-bar" style={{ marginTop: 8 }}><Input className="h-9 w-auto max-w-full" type="text" inputMode="numeric" dir="ltr" aria-label="رمز لتعطيل المصادقة الثنائية" placeholder="رمز حالي أو رمز استرداد" value={code} onChange={(e) => setCode(e.target.value)} /><Button variant="secondary" size="sm" onClick={() => void api('/api/me/2fa/disable', 'POST', { code }).then(() => { n.ok('عُطّلت المصادقة الثنائية'); setCode(''); st.reload(); }).catch(n.bad)}>تعطيل</Button></div>}
    </div></div>
  );
}
