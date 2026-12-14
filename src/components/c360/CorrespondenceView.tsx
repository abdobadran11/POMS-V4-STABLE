import React, { useEffect, useRef, useState } from 'react';
import { Badge, Button, StatusBadge } from '../../ui';
import { fetchBlob } from '../archive/smart/dmsApi';
import { downloadAuthorizedFile } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { FOLLOW_UP_FILTERS, FOLLOW_UP_LABELS, type FollowUpFilter, type FollowUpStatus } from './followUp';
import { Drawer, Shell, Tabs, api, dt, useLoad, useNotify } from './ui';
import { FilePlus2 } from 'lucide-react';
import { cleanTitle } from '../../lib/titles';
import { FILE_CREATED_EVENT } from '../requests/NewFileDialog';
import { fmtNum } from '../../lib/locale';
import { numLocale } from '../../lib/locale';
import { DateField } from '../common/DateField';

interface Item { id: string; archive_no: string; title: string; name: string; ext: string; direction: string; kind?: 'letter' | 'request'; request_ref?: string | null; request_status?: string | null; corr_number: string; corr_date: string | null; org_name: string | null; request_number: string | null; citizen_name: string | null; replies: number; reply_to: number; outgoing_links: { id: string; number: string }[]; issued_at: string | null; issued_by_name: string | null; issue_id: string | null; sent_at: string | null; sent_method: string | null; sent_by_name: string | null; sent_note: string | null; cancelled_at: string | null; cancelled_by_name: string | null; cancellation_reason: string | null; delivered_at: string | null; delivered_by_name: string | null; delivery_name: string | null; follow_up_due_on: string | null; follow_up_status: FollowUpStatus | null; follow_up_changed_at: string | null; follow_up_changed_by_name: string | null }
interface Sug { document: { id: string; title: string; archiveNo: string }; suggested: { direction: string; org: { id: string; name: string } | null; request: { id: string; number: string } | null; citizen: { id: string; name: string } | null; reasons: string[]; duplicates: { id: string; archive_no: string; name: string }[] } }
const DIR_AR: Record<string, string> = { outgoing: 'صادر', incoming: 'وارد', general: 'أرشيف عام' };
const officeTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat(numLocale(), { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
  : '—';

function LetterFile({ documentId, onClose, onChanged }: { documentId: string; onClose: () => void; onChanged: () => void }) {
  const file = useLoad<{ item: Item }>(`/api/corr/file?documentId=${encodeURIComponent(documentId)}`);
  return <Drawer title={file.data?.item.corr_number || file.data?.item.archive_no || 'ملف الخطاب'} onClose={onClose}>
    {file.err && <p role="alert">{file.err}</p>}
    {!file.err && !file.data && <p role="status">جارٍ فتح ملف الخطاب…</p>}
    {file.data && <OutgoingDetail item={file.data.item} onChanged={() => { file.reload(); onChanged(); }} />}
  </Drawer>;
}

function OutgoingDetail({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const [section, setSection] = useState<'original' | 'delivery' | 'replies' | 'copies' | 'timeline'>('original');
  const [preview, setPreview] = useState<string | null>(null);
  const currentPreview = useRef<string | null>(null);
  const previewActive = useRef(true);
  useEffect(() => {
    previewActive.current = true;
    return () => { previewActive.current = false; if (currentPreview.current) URL.revokeObjectURL(currentPreview.current); };
  }, []);

  const { hasPermission } = useAuth();
  const n = useNotify();
  const [method, setMethod] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [dueOn, setDueOn] = useState(item.follow_up_due_on ?? '');
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const replies = useLoad<{ replies: { id: string; title: string; name: string; received_at: string | null; registered_at: string | null; registered_by_name: string | null }[] }>(`/api/corr/${item.id}/replies`);
  const url = item.issue_id ? `/api/letter-issues/${item.issue_id}` : '';
  const copies = useLoad<{ events: { created_at: string; actor_name: string; action: string; details: string }[]; copies: { code: string; sha256: string; issued_by_name: string; issued_at: string; available: boolean }[] }>(
    url && hasPermission('dashboard.manager') ? `${url}/copies` : null);
  const dispatch = async () => {
    setBusy(true);
    try { await api(`${url}/dispatch`, 'POST', { method, note }); n.ok('تم تسجيل الإرسال'); onChanged(); }
    catch (error) { n.bad(error); } finally { setBusy(false); }
  };
  const cancel = async () => {
    setBusy(true);
    try { await api(`${url}/cancel`, 'POST', { reason }); n.ok('تم إلغاء الخطاب مع حفظ السجل'); onChanged(); }
    catch (error) { n.bad(error); } finally { setBusy(false); }
  };
  const uploadProof = async () => {
    if (!proof) return;
    setBusy(true);
    try {
      if (proof.size > 4 * 1024 * 1024) throw new Error('الحد الأقصى لإثبات التسليم 4 ميجابايت');
      const file = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('تعذرت قراءة الملف'));
        reader.readAsDataURL(proof);
      });
      await api(`${url}/delivery`, 'POST', { file });
      n.ok('تم تسجيل التسليم'); onChanged();
    } catch (error) { n.bad(error); } finally { setBusy(false); }
  };
  const saveFollowUp = async () => {
    setBusy(true);
    try { await api(`${url}/follow-up`, 'PUT', { dueOn: dueOn || null }); n.ok('تم تحديث موعد المتابعة'); onChanged(); }
    catch (error) { n.bad(error); } finally { setBusy(false); }
  };
  const download = async (endpoint: string, name: string, verb: 'GET' | 'POST' = 'GET') => {
    setBusy(true);
    try { await downloadAuthorizedFile(endpoint, name, verb); copies.reload(); }
    catch (error) { n.bad(error); } finally { setBusy(false); }
  };
  const showPreview = async () => {
    setBusy(true);
    try {
      const blob = await fetchBlob(`documents/${item.id}/content?inline=1`);
      if (!previewActive.current) return;
      if (currentPreview.current) URL.revokeObjectURL(currentPreview.current);
      const objectUrl = URL.createObjectURL(blob);
      currentPreview.current = objectUrl;
      setPreview(objectUrl);
      copies.reload();
    } catch (error) { n.bad(error); } finally { setBusy(false); }
  };
  const timeline = [
    { at: item.issued_at, actor: item.issued_by_name, action: 'إصدار الخطاب' },
    { at: item.sent_at, actor: item.sent_by_name, action: 'تسجيل الإرسال' },
    { at: item.delivered_at, actor: item.delivered_by_name, action: 'إثبات التسليم' },
    { at: item.follow_up_changed_at, actor: item.follow_up_changed_by_name, action: item.follow_up_due_on ? 'تحديث موعد المتابعة' : 'إزالة موعد المتابعة' },
    ...((replies.data?.replies ?? []).map((reply) => ({ at: reply.registered_at, actor: reply.registered_by_name, action: `تسجيل رد · ${reply.title || reply.name}` }))),
    ...((copies.data?.events ?? []).map(event => ({
      at: event.created_at, actor: event.actor_name,
      action: `${event.action === 'print' ? 'طلب طباعة من النظام' : event.action === 'download' ? 'طلب تنزيل' : event.action} · ${event.details}`,
    }))),
    { at: item.cancelled_at, actor: item.cancelled_by_name, action: 'إلغاء الخطاب' },
  ].filter(({ at }) => at !== null).sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!));
  return <div className="c3-card space-y-3" data-testid="letter-file">
      <h3>{item.title || item.name}</h3>
      <p>{item.org_name || '—'} · {item.cancelled_at ? 'ملغي' : item.delivered_at ? 'تم التسليم' : item.sent_at ? 'أُرسل' : url ? 'جاهز للإرسال' : 'صادر مؤرشف'}</p>
      <Tabs label="ملف الخطاب" tabs={[
        ['original', 'الخطاب'], ['delivery', 'الإرسال والتسليم'], ['replies', 'الردود'],
        ...(url ? [['copies', 'النسخ']] as ['copies', string][] : []), ['timeline', 'سجل الإجراءات'],
      ]} value={section} onChange={setSection} />
      {section === 'original' && <>
        {item.request_number && <p>الطلب <bdi>{item.request_number}</bdi></p>}
        {item.citizen_name && <p>المواطن · {item.citizen_name}</p>}
        {item.issued_at && <p>أصدره {item.issued_by_name} · {officeTime(item.issued_at)}</p>}
        {item.ext === 'pdf' && !preview && <Button variant="secondary" disabled={busy} onClick={() => void showPreview()}>معاينة الخطاب</Button>}
        {preview && <iframe title="معاينة الخطاب" src={preview} className="h-[55vh] w-full rounded border border-ui-border" />}
        {url && hasPermission('archive.download') && hasPermission('archive.download_original') && <Button variant="secondary" disabled={busy}
          onClick={() => void download(`/api/dms/documents/${item.id}/content?original=1`, item.name)}>تنزيل الأصل المعتمد</Button>}
        {item.ext !== 'pdf' && hasPermission('archive.download') && <Button variant="secondary" disabled={busy}
          onClick={() => void download(`/api/dms/documents/${item.id}/content`, item.name)}>تنزيل المستند</Button>}
      </>}
      {section === 'delivery' && <>
      {url && (item.sent_at ? <p>أُرسل {officeTime(item.sent_at)} · {item.sent_method} · {item.sent_by_name} {item.sent_note}</p>
        : !item.cancelled_at && hasPermission('requests.update') && <div className="c3-bar">
          <select aria-label="وسيلة الإرسال" value={method} onChange={(event) => setMethod(event.target.value)}>
            <option value="">وسيلة الإرسال</option>
            {['تسليم يدوي', 'بريد إلكتروني', 'واتساب', 'بريد ورقي', 'أخرى'].map((value) => <option key={value}>{value}</option>)}
          </select>
          <input aria-label="مرجع التسليم أو ملاحظاته" placeholder="مرجع التسليم أو ملاحظاته" value={note} onChange={(event) => setNote(event.target.value)} />
          <Button disabled={!method || busy} onClick={() => void dispatch()}>تسجيل الإرسال</Button>
        </div>)}
      {item.delivered_at && <div>
        <p>تم التسليم · {officeTime(item.delivered_at)} · {item.delivered_by_name}</p>
        {hasPermission('archive.download') && <Button variant="secondary" size="sm" disabled={busy}
          onClick={() => void download(`${url}/delivery`, item.delivery_name || 'delivery')}>تنزيل إثبات التسليم</Button>}
      </div>}
      {url && item.sent_at && !item.delivered_at && !item.cancelled_at && hasPermission('requests.update') && <div className="c3-bar">
        <input type="file" aria-label="إثبات التسليم" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
        <Button disabled={!proof || busy} onClick={() => void uploadProof()}>تسجيل التسليم بالمرفق</Button>
      </div>}
      {item.cancelled_at ? <p>ملغي · {officeTime(item.cancelled_at)} · {item.cancelled_by_name} · {item.cancellation_reason}</p>
        : url && hasPermission('dashboard.manager') && hasPermission('requests.update') && <div className="c3-bar">
          <input aria-label="سبب إلغاء الخطاب" placeholder="سبب الإلغاء" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button variant="secondary" disabled={!reason.trim() || busy} onClick={() => void cancel()}>إلغاء الخطاب</Button>
        </div>}
      {url && <div className="space-y-2">
        <p>موعد المتابعة · {item.follow_up_due_on ? <bdi>{item.follow_up_due_on}</bdi> : 'غير محدد'}</p>
        {item.follow_up_status && <p>{FOLLOW_UP_LABELS[item.follow_up_status]}</p>}
        {!item.cancelled_at && hasPermission('requests.update') && <div className="c3-bar">
          <label>موعد المتابعة <DateField value={dueOn} onChange={(event) => setDueOn(event.target.value)} /></label>
          <Button variant="secondary" disabled={busy || dueOn === (item.follow_up_due_on ?? '')} onClick={() => void saveFollowUp()}>حفظ الموعد</Button>
        </div>}
      </div>}
      {!url && <p>لا توجد بيانات إرسال أو تسليم لهذا الخطاب المؤرشف.</p>}
      </>}
      {section === 'replies' && <>
      <h4>الردود المرتبطة</h4>
      {replies.err && <p role="alert">{replies.err}</p>}
      {replies.data?.replies.length === 0 && <p>لم يُسجّل رد بعد</p>}
      {replies.data?.replies.map((reply) => <div key={reply.id}>
        {hasPermission('archive.download') ?
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void download(`/api/dms/documents/${reply.id}/content`, reply.name)}>{reply.title || reply.name}</Button>
          : <span>{reply.title || reply.name}</span>}
        <p>وصل {officeTime(reply.received_at)} · سُجّل {officeTime(reply.registered_at)} · {reply.registered_by_name || '—'}</p>
      </div>)}
      </>}
      {section === 'copies' && <>
      {url && !item.cancelled_at && hasPermission('archive.download') && (
        <Button variant="secondary" disabled={busy} onClick={() => void download(`${url}/copies`, `${item.corr_number}.pdf`, 'POST')}>إصدار نسخة PDF للتسليم</Button>
      )}
      {!copies.data && !copies.err && !hasPermission('dashboard.manager') && <p>سجل النسخ متاح للمدير.</p>}
      {copies.err && <p role="alert">{copies.err}</p>}
      {copies.data && <><h4>النسخ المسجلة</h4>{copies.data.copies.map((copy) => <div key={copy.code} className="break-all">
        <p><bdi>{copy.code}</bdi> · {copy.issued_by_name} · {officeTime(copy.issued_at)}</p>
        <small dir="ltr">SHA-256 {copy.sha256}</small>
        {copy.available && hasPermission('archive.download') && <Button variant="secondary" size="sm" disabled={busy}
          onClick={() => void download(`${url}/copies/${copy.code}`, `${item.corr_number}-${copy.code}.pdf`)}>استرجاع نفس PDF</Button>}
        {!copy.available && <p className="c3-muted">نسخة قديمة، ملفها غير محفوظ</p>}
      </div>)}</>}
      </>}
      {section === 'timeline' && <>
        {replies.err && <p role="alert">{replies.err}</p>}
        {timeline.length === 0 && <p>لا توجد إجراءات مؤرخة.</p>}
        <ol className="space-y-2">{timeline.map((event, index) => <li key={index}>
          <strong>{event.action}</strong> · {officeTime(event.at)} · {event.actor || '—'}
        </li>)}</ol>
      </>}
    </div>;
}

export function RequestLetterFollowUp({ requestId }: { requestId: string }) {
  const { hasPermission } = useAuth();
  const [selected, setSelected] = useState<string | null>(null);
  const letters = useLoad<{ items: Item[] }>(hasPermission('archive.view')
    ? `/api/corr/list?direction=outgoing&requestId=${encodeURIComponent(requestId)}` : null);
  if (!hasPermission('archive.view') || (!letters.err && !letters.data?.items.length)) return null;
  return <section className="rounded-xl border border-ui-border bg-ui-surface p-4 space-y-2">
    <h3 className="text-sm font-bold">متابعة خطابات الطلب</h3>
    {letters.err && <p role="alert">{letters.err}</p>}
    <ul className="space-y-2">{letters.data?.items.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
      <span>{item.org_name || 'جهة غير محددة'}</span>
      <Button variant="secondary" size="sm" onClick={() => setSelected(item.id)}>{item.corr_number || item.archive_no}</Button>
      <span>{item.follow_up_status ? FOLLOW_UP_LABELS[item.follow_up_status] : 'صادر مؤرشف'}</span>
      {item.follow_up_due_on && <bdi>{item.follow_up_due_on}</bdi>}
    </li>)}</ul>
    {selected && <LetterFile key={selected} documentId={selected} onClose={() => setSelected(null)} onChanged={letters.reload} />}
  </section>;
}

interface CopyMatch {
  code: string; issue_id: string; document_id: string; tracking_number: string; title: string;
  issued_by_name: string; issued_at: string; available: boolean;
}
function CopyLookup({ open }: { open: (id: string) => void }) {
  const [code, setCode] = useState('');
  const [match, setMatch] = useState<CopyMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { hasPermission } = useAuth();
  return <section className="c3-card"><form onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setMatch(null);
    try { setMatch(await api<CopyMatch>(`/api/letter-copy-register/${encodeURIComponent(code.trim())}`)); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذر البحث'); }
    finally { setBusy(false); }
  }}>
    <label>سجل خروج الخطابات · كود النسخة <input required dir="ltr" maxLength={16} pattern="[a-fA-F0-9]{16}"
      value={code} disabled={busy} onChange={e => { setCode(e.target.value.trim()); setMatch(null); setError(''); }} /></label>
    <button type="submit" disabled={busy}>بحث بالكود</button>
  </form>
  {error && <p role="alert">{error}</p>}
  {match && <div><p>{match.title} · <bdi>{match.tracking_number}</bdi> · {match.issued_by_name} · {officeTime(match.issued_at)}</p>
    <Button onClick={() => open(match.document_id)}>ملف الخطاب</Button>
    {match.available && hasPermission('archive.download') && <Button onClick={() => void downloadAuthorizedFile(
      `/api/letter-issues/${match.issue_id}/copies/${match.code}`, `${match.tracking_number}-${match.code}.pdf`
    ).catch(err => setError(err.message))}>تنزيل النسخة المحفوظة للمقارنة</Button>}
    {!match.available && <p>ملف هذه النسخة القديمة غير محفوظ</p>}
  </div>}</section>;
}

/** Separate Outgoing / Incoming sections over the Smart Archive + the approval queue (suggestions never link anything until a person approves). */
/** A registered request (incoming or outgoing) in the correspondence tab: its own type badge, and the same request details the request log opens. */
function RequestRow({ item, canOpen }: { item: Item; canOpen: boolean }) {
  const open = () => item.request_ref && window.dispatchEvent(new CustomEvent('poms:open-request', { detail: item.request_ref }));
  return <tr data-testid="corr-request-row">
    <td>{canOpen && item.request_ref ? <Button variant="secondary" size="sm" aria-label={`فتح الطلب ${item.corr_number}`} onClick={open}>{item.corr_number || item.archive_no}</Button> : item.corr_number || item.archive_no}</td>
    <td><span className="block">{cleanTitle(item.title) || item.name}</span><Badge>{item.direction === 'outgoing' ? 'طلب صادر' : 'طلب وارد'}</Badge></td>
    <td>{item.org_name ?? '—'}</td><td>{item.citizen_name ?? '—'}</td>
    <td>{item.request_status ? <StatusBadge status={item.request_status} /> : '—'}</td>
    <td>{dt(item.corr_date)}</td>
  </tr>;
}

export function CorrespondenceView({ direction, initialFollowUp = '', onNewFile }: { direction: 'outgoing' | 'incoming'; initialFollowUp?: FollowUpFilter | ''; onNewFile?: () => void }) {
  const { hasPermission } = useAuth(); const n = useNotify(); const canEdit = hasPermission('archive.edit') && hasPermission('requests.update'); const [tab, setTab] = useState<'list' | 'pending'>('list'); const [q, setQ] = useState('');
  const [followUp, setFollowUp] = useState<FollowUpFilter | ''>(initialFollowUp);
  const [kind, setKind] = useState<'' | 'letter' | 'request'>('');
  const [selected, setSelected] = useState<string | null>(null);
  const [tracking, setTracking] = useState('');
  const [receivedDate, setReceivedDate] = useState('');
  const list = useLoad<{ items: Item[] }>(tab === 'list' ? `/api/corr/list?direction=${direction}&q=${encodeURIComponent(q)}&followUp=${direction === 'outgoing' ? followUp : ''}&kind=${kind}` : null, [q, kind]); const pend = useLoad<{ items: { id: string; archive_no: string; title: string; name: string; created_at: string }[] }>(tab === 'pending' ? '/api/corr/pending' : null); const stats = useLoad<{ outgoing: number; incoming: number; general: number; pending: number }>('/api/corr/stats');
  const [sug, setSug] = useState<Sug | null>(null); const [dir, setDir] = useState('general'); const [num, setNum] = useState(''); const [date, setDate] = useState('');
  const suggest = async (id: string) => { try { const s = await api<Sug>('/api/corr/suggest', 'POST', { documentId: id }); setSug(s); setDir(s.suggested.direction); setNum(''); setDate(''); setTracking(''); setReceivedDate(''); } catch (e) { n.bad(e); } };
  useEffect(() => { const on = () => { list.reload(); stats.reload(); }; window.addEventListener(FILE_CREATED_EVENT, on); return () => window.removeEventListener(FILE_CREATED_EVENT, on); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const approve = async () => { if (!sug) return; try { await api('/api/corr/approve', 'POST', { documentId: sug.document.id, direction: dir, orgId: sug.suggested.org?.id, requestId: sug.suggested.request?.id, citizenId: sug.suggested.citizen?.id, number: num || undefined, date: date || undefined, replyTracking: dir === 'incoming' ? tracking : undefined, receivedAt: dir === 'incoming' && tracking && receivedDate ? new Date(receivedDate).toISOString() : undefined }); n.ok('تم اعتماد التصنيف وإنشاء الارتباطات'); setSug(null); list.reload(); pend.reload(); stats.reload(); } catch (e) { n.bad(e); } };
  return (
    <Shell title={direction === 'outgoing' ? 'الصادر' : 'الوارد'} actions={onNewFile && hasPermission('requests.create') ? <Button size="lg" variant={direction === 'outgoing' ? 'accent' : 'primary'} icon={<FilePlus2 className="size-5" aria-hidden="true" />} data-testid="new-file-button" onClick={onNewFile}>{direction === 'outgoing' ? 'ملف صادر جديد' : 'ملف وارد جديد'}</Button> : undefined}>
      <div className="c3-grid" style={{ marginBottom: 10 }} data-testid="corr-stats">
        <div className="c3-card c3-stat" role="button" tabIndex={0} onClick={() => setTab('list')} onKeyDown={(e) => { if (e.key === 'Enter') setTab('list'); }}><b>{stats.data ? fmtNum(stats.data[direction]) : '…'}</b>{direction === 'outgoing' ? 'صادر' : 'وارد'}</div>
        <div className="c3-card c3-stat" role="button" tabIndex={0} onClick={() => setTab('pending')} onKeyDown={(e) => { if (e.key === 'Enter') setTab('pending'); }}><b>{stats.data ? fmtNum(stats.data.pending) : '…'}</b>بانتظار الاعتماد</div>
      </div>
      {direction === 'outgoing' && hasPermission('dashboard.manager') && <CopyLookup open={setSelected} />}
      <Tabs tabs={[['list', 'الملفات'], ['pending', 'بانتظار التصنيف']]} value={tab} onChange={setTab} />
      {tab === 'list' && <div className="c3-card"><input type="search" aria-label="بحث بالعنوان أو الرقم" placeholder="بحث بالعنوان أو الرقم" value={q} onChange={(e) => setQ(e.target.value)} /><select aria-label="نوع المراسلة" value={kind} onChange={(e) => setKind(e.target.value as '' | 'letter' | 'request')}><option value="">كل الأنواع</option><option value="letter">الخطابات الرسمية</option><option value="request">الطلبات المسجلة</option></select>{direction === 'outgoing' && (
        <select aria-label="حالة متابعة الخطابات" value={followUp} onChange={(e) => setFollowUp(e.target.value as FollowUpFilter | '')}>
          <option value="">كل حالات المتابعة</option>
          {Object.entries(FOLLOW_UP_FILTERS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      )}<div style={{ overflowX: 'auto' }}><table className="c3-table" data-testid="corr-table" aria-label="المراسلات"><thead><tr><th>الرقم</th><th>الموضوع</th><th>الجهة</th><th>المواطن</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>{list.data?.items.map((i) => i.kind === 'request' ? <RequestRow key={i.id} item={i} canOpen={hasPermission('requests.view')} /> : <tr key={i.id}>
        <td>{direction === 'outgoing' ? <Button variant="secondary" size="sm" onClick={() => setSelected(i.id)}>{i.corr_number || i.archive_no}</Button> : i.corr_number || i.archive_no}</td>
        <td><span className="block">{direction === 'outgoing' ? <Button variant="secondary" size="sm" onClick={() => setSelected(i.id)}>{cleanTitle(i.title) || i.name}</Button> : cleanTitle(i.title) || i.name}</span><Badge>خطاب رسمي</Badge>{i.request_number && <small className="ms-2 c3-muted">الطلب <bdi>{i.request_number}</bdi></small>}{direction === 'incoming' && i.outgoing_links.map((link) => <Button key={link.id} variant="secondary" size="sm" className="ms-2" onClick={() => setSelected(link.id)}>رد على {link.number}</Button>)}</td>
        <td>{i.org_name ?? '—'}</td><td>{i.citizen_name ?? '—'}</td>
        <td>{direction === 'outgoing' ? <>{i.issue_id ? (i.follow_up_status ? FOLLOW_UP_LABELS[i.follow_up_status] : '—') : 'مؤرشف'}{i.follow_up_due_on && <small className="block c3-muted"><bdi>{i.follow_up_due_on}</bdi></small>}{i.replies > 0 && <small className="block c3-muted">{fmtNum(i.replies)} رد</small>}</> : 'معتمد'}</td>
        <td>{dt(i.corr_date)}</td></tr>)}{list.data && !list.data.items.length && <tr><td colSpan={6} className="c3-muted" data-testid="corr-empty">{q || kind || followUp ? 'لا توجد ملفات مطابقة لما كتبته. جرّب كلمة أخرى.' : <>لا توجد ملفات هنا بعد. {onNewFile && hasPermission('requests.create') && <Button size="sm" onClick={onNewFile}>{direction === 'outgoing' ? 'سجّل أول ملف صادر' : 'سجّل أول ملف وارد'}</Button>}</>}</td></tr>}</tbody></table></div></div>}
      {tab === 'pending' && <div className="c3-card"><div className="c3-muted">يقترح النظام التصنيف والمؤسسة والطلب من نص المستند (OCR) محلياً، ولا يُنشئ أي ارتباط قبل اعتمادك.</div><table className="c3-table" data-testid="pending-table"><tbody>{pend.data?.items.map((d) => <tr key={d.id}><td>{d.title || d.name}</td><td><Badge>{d.archive_no}</Badge></td><td>{canEdit && <Button variant="secondary" size="sm" onClick={() => void suggest(d.id)}>اقتراح التصنيف</Button>}</td></tr>)}</tbody></table></div>}
      {list.err && <p role="alert">{list.err}</p>}
      {selected && <LetterFile key={selected} documentId={selected} onClose={() => setSelected(null)} onChanged={() => { list.reload(); stats.reload(); }} />}
      {sug && <Drawer title={`تصنيف: ${sug.document.title || sug.document.archiveNo}`} onClose={() => setSug(null)}><div className="c3-card" data-testid="suggestion">
        <div>الاقتراح: <b>{DIR_AR[sug.suggested.direction]}</b>{sug.suggested.org && <> · المؤسسة: <b>{sug.suggested.org.name}</b></>}{sug.suggested.request && <> · الطلب: <b>{sug.suggested.request.number}</b></>}{sug.suggested.citizen && <> · المواطن: <b>{sug.suggested.citizen.name}</b></>}</div>
        <div className="c3-muted">{sug.suggested.reasons.join(' · ') || 'لا توجد مؤشرات كافية'}</div>{sug.suggested.duplicates.length > 0 && <div className="c3-warn">نفس الملف مخزن مسبقاً ({sug.suggested.duplicates.map((x) => x.archive_no).join('، ')}) — لا يتكرر التخزين.</div>}
        <div className="c3-bar" style={{ marginTop: 8 }}><select aria-label="التصنيف" value={dir} onChange={(e) => setDir(e.target.value)}>{Object.entries(DIR_AR).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><input type="text" aria-label="الرقم الأصلي للمراسلة" placeholder="الرقم الأصلي للمراسلة" value={num} onChange={(e) => setNum(e.target.value)} /><DateField aria-label="التاريخ الأصلي" value={date} onChange={(e) => setDate(e.target.value)} />{dir === 'incoming' && <>
          <input aria-label="رقم تتبع الصادر المرتبط" placeholder="رقم تتبع الصادر (اختياري)" value={tracking} onChange={(e) => setTracking(e.target.value)} />
          {tracking && <input type="datetime-local" aria-label="وقت وصول الرد" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} />}
        </>}<Button disabled={dir === 'incoming' && Boolean(tracking) && !receivedDate} variant="primary" size="sm" data-testid="corr-approve" onClick={() => void approve()}>اعتماد وإنشاء الارتباطات</Button></div></div></Drawer>}
    </Shell>
  );
}
