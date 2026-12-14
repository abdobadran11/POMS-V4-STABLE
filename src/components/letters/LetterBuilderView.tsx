import { Button, DataTable, Input, Select, Tabs, Textarea } from '../../ui';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Printer,
  FileDown,
  Save,
  Trash2,
  CheckCircle2,
  FileText,
  Send,
  FileSpreadsheet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import {
  Citizen,
  LetterTemplate,
  MinistryRequestLink,
  OfficeSettings,
  PrintedDocument,
  RequestRecord,
} from '../../types/poms';
import { StatusTag } from '../common/StatusTag';
import { exportLetterToDocx, formatDateDMY, toIsoDate } from '../../utils/formatters';
import { exportDocumentToArabicPdf, exportTableToArabicPdf } from '../../utils/pdfExport';
import { useLoad } from '../c360/ui';
import { MinistryWhatsAppButton } from '../whatsapp/MinistryWhatsAppButton';

import { BUILT_IN_FORMS, letterForm, validateLetterFields, withLetterFields } from '../../lib/letterForms';

interface LetterDraftContent {
  letterhead?: string; paper?: string;
  requestId: string; ministryLinkId: string; ministry: string; templateId: string; referenceNumber: string;
  title: string; bodyTemplate: string; officeTitle: string; deputyName: string; signatureTitle: string; footer: string; formValues?: Record<string, string>;
}
interface LetterDraft { id: string; version: number; content: LetterDraftContent }

const newIssueKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0'))
  .join('').replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');

interface LetterBuilderViewProps {
  requests: RequestRecord[];
  ministryLinks: MinistryRequestLink[];
  citizens: Citizen[];
  templates: LetterTemplate[];
  printedDocs: PrintedDocument[];
  officeSettings: OfficeSettings | null;
  onRefresh: () => Promise<void>;
  /** a file just registered as outgoing: the builder opens already linked to it (the «ربط بطلب حالي» field) */
  linkRequestId?: string;
  linkNonce?: number;
}

const DEFAULT_BODY = `السيد الأستاذ الدكتور / {{ministry_name}}
تحية طيبة وبعد،،،

نتشرف بإحالة طلب المواطن / {{citizen_name}}، الرقم القومي ({{national_id}})، المقيد بمكتبنا برقم ({{request_number}}) وتاريخ {{date}}.

برجاء التفضل بالنظر واتخاذ اللازم نحو دراسة الطلب وإفادتنا بما تم في هذا الشأن.

وتفضلوا بقبول فائق الاحترام والتقدير،،،`;

export function LetterBuilderView({
  requests,
  ministryLinks,
  citizens,
  templates,
  printedDocs,
  officeSettings,
  onRefresh,
  linkRequestId,
  linkNonce,
}: LetterBuilderViewProps) {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();

  const canDesign = hasPermission('letters.design');
  const canManageTemplates = hasPermission('letters.templates');
  const canPrint = hasPermission('printing.execute');
  const canIssue = canDesign && hasPermission('archive.view');

  const [tab, setTab] = useState<'builder' | 'queue' | 'templates'>(
    canDesign ? 'builder' : 'queue'
  );

  // Builder State
  const [selectedReqId, setSelectedReqId] = useState('');
  const linked = useRef<number | undefined>(undefined);
  useEffect(() => { // wait until the list contains the new request (it reloads after the save), then link it once
    if (!linkRequestId || linked.current === linkNonce || !requests.some((r) => r.id === linkRequestId)) return;
    linked.current = linkNonce; setSelectedReqId(linkRequestId); setMinistryLinkId(''); if (canDesign) setTab('builder');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkRequestId, linkNonce, requests]);
  const [ministryLinkId, setMinistryLinkId] = useState('');
  const [freeMinistry, setFreeMinistry] = useState('');
  const [issueKey, setIssueKey] = useState<string | null>(null);
  const [draftVersion, setDraftVersion] = useState(0);
  const drafts = useLoad<{ drafts: LetterDraft[] }>(canIssue ? '/api/letter-drafts' : null);
  const heads = useLoad<{id: string; name: string}[]>(canIssue ? '/api/letterheads' : null);
  const [letterhead, setLetterhead] = useState('');
  const [copyPaper, setCopyPaper] = useState('');
  const [paper, setPaper] = useState('stock');
  async function uploadHead(file: File) {
    if (file.size > 5 * 1024 * 1024) { showToast('أقصى حجم للفورمة ٥ ميجابايت', 'error'); return; }
    setSaving(true);
    try {
      const reader = new FileReader();
      const encoded = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('تعذرت قراءة الملف'));
        reader.readAsDataURL(file);
      });
      const head = await apiRequest<{id:string}>('/api/letterheads', { method: 'POST', body: JSON.stringify({ name: file.name.replace(/\.pdf$/i, ''), pdf: encoded }) });
      heads.reload();
      setLetterhead(head.id);
      showToast('تمت إضافة تصميم الورق', 'success');
    } catch (error) { showToast(error instanceof Error ? error.message : 'تعذرت إضافة التصميم', 'error'); }
    finally { setSaving(false); }
  }
  const linkedMinistries = ministryLinks.filter((link) => link.requestId === selectedReqId);
  const selectedMinistry = linkedMinistries.find(({ id }) => id === ministryLinkId);

  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const form = letterForm(selectedTemplateId);
  const [referenceNumber, setReferenceNumber] = useState(
    `REF-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`
  );
  const [letterTitle, setLetterTitle] = useState('خطاب رسمي موجه للجهة المختصة');
  const [officeTitle, setOfficeTitle] = useState(
    officeSettings?.officeName || 'مكتب النائب محمد كليب'
  );
  const [deputyName, setDeputyName] = useState(
    officeSettings?.deputyName || 'السيد النائب محمد كليب'
  );
  const [bodyTemplate, setBodyTemplate] = useState(DEFAULT_BODY);
  const [signatureTitle, setSignatureTitle] = useState('السيد النائب محمد كليب – عضو مجلس النواب');
  const [footerText, setFooterText] = useState(
    officeSettings?.defaultFooter || 'مكتب النائب محمد كليب لخدمة المواطنين – المراسلات الرسمية'
  );
  const [saving, setSaving] = useState(false);

  // Template management state
  const [newTplName, setNewTplName] = useState('');
  const [newTplCategory, setNewTplCategory] = useState('مخاطبة وزارة');

  // Active print preview doc (for queue printing)
  const [activePrintDoc, setActivePrintDoc] = useState<PrintedDocument | null>(null);

  const selectedRequest = useMemo(
    () => requests.find((r) => r.id === selectedReqId) || null,
    [requests, selectedReqId]
  );

  const selectedCitizen = useMemo(
    () =>
      selectedRequest
        ? citizens.find((c) => c.id === selectedRequest.citizenId) || null
        : null,
    [citizens, selectedRequest]
  );

  const renderedBody = useMemo(() => {
    const replacements: Record<string, string> = {
      '{{citizen_name}}': selectedCitizen?.fullName || selectedRequest?.citizenName || 'اسم المواطن',
      '{{national_id}}': selectedCitizen?.nationalId || selectedRequest?.citizenNationalId || 'الرقم القومي',
      '{{request_number}}': selectedRequest?.requestNumber || 'رقم الطلب',
      '{{ministry_name}}': selectedMinistry?.ministryName || selectedRequest?.ministryName || freeMinistry || 'الجهة المعنية',
      '{{date}}': formatDateDMY(new Date()),
    };
    let output = bodyTemplate;
    for (const [token, val] of Object.entries(replacements)) {
      output = output.split(token).join(val);
    }
    return output;
  }, [bodyTemplate, selectedCitizen, selectedRequest, selectedMinistry, freeMinistry]);
  const previewBody = withLetterFields(renderedBody, form, formValues).replaceAll('{{reference_number}}', referenceNumber);
  const formError = form ? validateLetterFields(form, formValues, true).error : undefined;

  const applyTemplate = (tplId: string) => {
    setSelectedTemplateId(tplId);
    setFormValues({});
    const standard = letterForm(tplId);
    if (standard) {
      setLetterTitle(standard.title);
      setFormValues(Object.fromEntries(standard.fields.flatMap((field) =>
        selectedRequest && field.fromRequest ? [[field.key, selectedRequest[field.fromRequest].slice(0, field.maxLength)]] : [])));
      setBodyTemplate(`السيد الأستاذ / {{ministry_name}}\nتحية طيبة وبعد،\n\nرقم الطلب: {{request_number}}\n\n${standard.text}`);
      return;
    }
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    setOfficeTitle(tpl.officeTitle);
    setDeputyName(tpl.deputyName);
    setBodyTemplate(tpl.bodyTemplate);
    setSignatureTitle(tpl.signatureTitle);
    setFooterText(tpl.footerText);
  };

  const handleQueueForPrint = async () => {
    if (!canDesign || saving) return;
    setSaving(true);
    try {
      await apiRequest('/api/printed-documents', {
        method: 'POST',
        body: JSON.stringify({
          referenceNumber,
          title: letterTitle.trim(),
          requestId: selectedRequest?.id || '',
          requestNumber: selectedRequest?.requestNumber || '',
          citizenName: selectedCitizen?.fullName || selectedRequest?.citizenName || '',
          ministryName: selectedRequest?.ministryName || '',
          renderedContent: previewBody,
          officeTitle,
          deputyName,
          signatureTitle,
          footerText,
        }),
      });
      await onRefresh();
      showToast('تم إرسال الخطاب المعتمد إلى قائمة انتظار الطباعة وتسجيله في نشاطك.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر اعتماد الخطاب.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const restoreDraft = (draft: LetterDraft) => {
    const c = draft.content;
    setLetterhead(c.letterhead ?? ''); setPaper(c.paper ?? 'stock');
    setIssueKey(draft.id); setDraftVersion(draft.version);
    setSelectedReqId(c.requestId); setMinistryLinkId(c.ministryLinkId); setFreeMinistry(c.ministry);
    setSelectedTemplateId(c.templateId); setFormValues(c.formValues ?? {}); setReferenceNumber(c.referenceNumber); setLetterTitle(c.title);
    setBodyTemplate(c.bodyTemplate); setOfficeTitle(c.officeTitle); setDeputyName(c.deputyName);
    setSignatureTitle(c.signatureTitle); setFooterText(c.footer);
  };

  const saveDraft = async () => {
    if (saving) return;
    const id = issueKey ?? newIssueKey();
    setIssueKey(id);
    const content: LetterDraftContent = {
      requestId: selectedReqId, ministryLinkId, ministry: freeMinistry, templateId: selectedTemplateId, referenceNumber,
      letterhead, paper, title: letterTitle, bodyTemplate, officeTitle, deputyName, signatureTitle, footer: footerText,
      formValues: form ? formValues : undefined,
    };
    setSaving(true);
    try {
      const saved = await apiRequest<LetterDraft>(`/api/letter-drafts/${id}`, { method: 'PUT', body: JSON.stringify({ version: draftVersion, content }) });
      setDraftVersion(saved.version);
      drafts.reload();
      showToast('تم حفظ مسودة الخطاب', 'success');
    } catch (error) {
      drafts.reload();
      showToast(error instanceof Error ? error.message : 'تعذر حفظ المسودة.', 'error');
    } finally { setSaving(false); }
  };

  const handleIssue = async () => {
    if (saving || (linkedMinistries.length && !selectedMinistry)) return;
    if (formError) { showToast(formError, 'error'); return; }
    const key = issueKey ?? newIssueKey();
    setIssueKey(key);
    setSaving(true);
    try {
      const issued = await apiRequest<{ tracking_number: string }>('/api/letter-issues', {
        method: 'POST',
        body: JSON.stringify({
          letterhead, paper, issueKey: key, draftVersion: draftVersion || undefined, title: letterTitle, body: renderedBody,
          formId: form ? selectedTemplateId : undefined, formValues: form ? formValues : undefined,
          requestId: selectedReqId, ministryLinkId, ministry: freeMinistry,
          officeTitle, deputyName, signatureTitle, footer: footerText,
        }),
      });
      setIssueKey(null);
      setDraftVersion(0);
      drafts.reload();
      showToast(`تم الإصدار في الصادر برقم ${issued.tracking_number}`, 'success');
      await onRefresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر إصدار الخطاب.', 'error');
    } finally { setSaving(false); }
  };

  const handleExportDocx = async () => {
    try {
      await exportLetterToDocx({
        officeTitle,
        deputyName,
        referenceNumber,
        dateLabel: formatDateDMY(new Date()),
        title: letterTitle,
        bodyText: previewBody,
        signatureTitle,
        footerText,
        fileName: `${referenceNumber}_${toIsoDate()}.docx`,
      });
      showToast('تم تصدير ملف Word (.docx) بنجاح.', 'success');
    } catch {
      showToast('تعذر تصدير ملف Word.', 'error');
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTemplates || !newTplName.trim()) return;
    try {
      await apiRequest('/api/letter-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: newTplName.trim(),
          category: newTplCategory.trim() || 'عام',
          officeTitle,
          deputyName,
          headerSubtitle: '',
          bodyTemplate,
          signatureTitle,
          footerText,
        }),
      });
      await onRefresh();
      setNewTplName('');
      showToast('تم حفظ القالب الرسمي بنجاح.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر حفظ القالب.', 'error');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await apiRequest(`/api/letter-templates/${id}`, { method: 'DELETE' });
      await onRefresh();
      showToast('تم نقل القالب إلى سلة المهملات الخاصة بمدير المكتب.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر حذف القالب.', 'error');
    }
  };

  const handleExecutePrint = async (docItem: PrintedDocument) => {
    if (!canPrint) return;
    setActivePrintDoc(docItem);
    try {
      await apiRequest(`/api/printed-documents/${docItem.id}/print`, {
        method: 'POST',
      });
      await onRefresh();
      window.setTimeout(() => window.print(), 200);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تسجيل الطباعة.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-ui-surface border border-ui-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl font-extrabold text-ui-text">الخطابات والطباعة</h1>
        </div>

        <Tabs<'builder' | 'queue' | 'templates'> label="أقسام الخطابات والطباعة" className="border-b-0" value={tab} onChange={setTab} items={[
          ...(canDesign ? [{ id: 'builder' as const, label: 'مصمم الخطابات', testId: 'tab-builder' }] : []),
          { id: 'queue' as const, label: `قائمة الطباعة (${printedDocs.filter((p) => p.status === 'pending_print').length})`, testId: 'tab-queue' },
          ...(canManageTemplates ? [{ id: 'templates' as const, label: `إدارة القوالب (${templates.length})`, testId: 'tab-templates' }] : []),
        ]} />
      </div>

      {/* Builder Tab */}
      {tab === 'builder' && canDesign && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-5 bg-ui-surface border border-ui-border rounded-xl p-5 space-y-4 no-print">
            <h3 className="text-sm font-bold text-ui-link">إعداد بيانات الخطاب</h3>

            {canIssue && <div className="space-y-2">
              <label>فورمة ورق الخطاب
                <Select value={letterhead} onChange={e => setLetterhead(e.target.value)}>
                  <option value="">بدون فورمة</option>
                  {heads.data?.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
                </Select>
              </label>
              {heads.err && <p role="alert">{heads.err}</p>}
              {letterhead && <label>نوع الورق عند الإصدار
                <Select value={paper} onChange={e => setPaper(e.target.value)}>
                  <option value="stock">ورق مطبوع مسبقًا</option>
                  <option value="color">ورق أبيض · تصميم بالألوان</option>
                  <option value="gray">ورق أبيض · تصميم بالرمادي</option>
                </Select>
              </label>}
              {canManageTemplates && <label>إضافة فورمة PDF جديدة (صفحة A4 بالطول)
                <input type="file" className="block min-h-11 w-full file:min-h-11" accept="application/pdf,.pdf" disabled={saving} onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadHead(file);
                }} />
              </label>}
              <Select aria-label="المسودات المحفوظة" disabled={saving} value={draftVersion ? issueKey ?? '' : ''} onChange={(e) => {
                const draft = drafts.data?.drafts.find(({ id }) => id === e.target.value);
                if (draft) restoreDraft(draft);
              }}>
                <option value="" disabled>افتح مسودة محفوظة</option>
                {drafts.data?.drafts.map((draft) => {
                  const c = draft.content;
                  const link = ministryLinks.find(({ id }) => id === c.ministryLinkId);
                  const request = requests.find(({ id }) => id === c.requestId);
                  return <option key={draft.id} value={draft.id}>{c.title || 'خطاب بلا عنوان'} · {link?.ministryName || request?.ministryName || c.ministry || 'بدون جهة'}</option>;
                })}
              </Select>
              <Button variant="secondary" size="sm" disabled={saving} onClick={() => { setIssueKey(null); setDraftVersion(0); }}>
                بدء نسخة مسودة مستقلة من البيانات الحالية
              </Button>
              {drafts.err && <p role="alert">{drafts.err}</p>}
            </div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-request">ربط بطلب حالي</label>
                <Select id="lb-request"
                  value={selectedReqId}
                  onChange={(e) => { setSelectedReqId(e.target.value); setMinistryLinkId(''); }}
                  className="w-full"
                >
                  <option value="">-- خطاب حر --</option>
                  {requests.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.requestNumber} · {r.citizenName}
                    </option>
                  ))}
                </Select>
                {canIssue && linkedMinistries.length > 0 && (
                  <Select aria-label="الجهة المستلمة" className="mt-2 w-full" value={ministryLinkId} onChange={(e) => setMinistryLinkId(e.target.value)}>
                    <option value="">اختر جهة لهذا الخطاب</option>
                    {linkedMinistries.map((link) => <option key={link.id} value={link.id}>{link.ministryName}</option>)}
                  </Select>
                )}
                {canIssue && !selectedRequest?.ministryName && linkedMinistries.length === 0 && (
                  <Input aria-label="الجهة المستلمة" className="mt-2 w-full" placeholder="اسم الجهة المستلمة" value={freeMinistry} onChange={(e) => setFreeMinistry(e.target.value)} />
                )}
                {selectedRequest && (
                  <div className="mt-2">
                    <MinistryWhatsAppButton request={selectedRequest} compact context="الخطابات والتزكيات" />
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-template">اختيار قالب</label>
                <Select id="lb-template"
                  value={selectedTemplateId}
                  onChange={(e) => applyTemplate(e.target.value)}
                  className="w-full"
                >
                  <option value="">-- القالب الافتراضي --</option>
                  {BUILT_IN_FORMS.map(({ key, title }) => <option key={key} value={`builtin:${key}`}>{title}</option>)}
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-reference">الرقم المرجعي</label>
                <Input id="lb-reference"
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-title">عنوان الخطاب</label>
                <Input id="lb-title"
                  type="text"
                  value={letterTitle}
                  onChange={(e) => setLetterTitle(e.target.value)}
                  className="w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-office">اسم المكتب في الترويسة</label>
                <Input id="lb-office"
                  type="text"
                  value={officeTitle}
                  onChange={(e) => setOfficeTitle(e.target.value)}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-deputy">صفة / اسم النائب</label>
                <Input id="lb-deputy"
                  type="text"
                  value={deputyName}
                  onChange={(e) => setDeputyName(e.target.value)}
                  className="w-full"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-ui-text" htmlFor="lb-body">نص الخطاب (يدعم الحقول الديناميكية)</label>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[
                  '{{citizen_name}}',
                  '{{national_id}}',
                  '{{request_number}}',
                  '{{ministry_name}}',
                  '{{date}}',
                ].map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => setBodyTemplate((prev) => `${prev} ${token}`)}
                    className="px-2 py-1 rounded bg-ui-surface-2 text-[11px] font-mono-num text-ui-link hover:bg-ui-surface-2 cursor-pointer"
                  >
                    {token}
                  </button>
                ))}
              </div>
              <Textarea id="lb-body"
                rows={8}
                value={bodyTemplate}
                onChange={(e) => setBodyTemplate(e.target.value)}
                className="w-full leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-signature">توقيع المسؤول</label>
                <Input id="lb-signature"
                  type="text"
                  value={signatureTitle}
                  onChange={(e) => setSignatureTitle(e.target.value)}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ui-text mb-1" htmlFor="lb-footer">تذييل الصفحة</label>
                <Input id="lb-footer"
                  type="text"
                  value={footerText}
                  onChange={(e) => setFooterText(e.target.value)}
                  className="w-full"
                />
              </div>
            </div>

            {form && <fieldset className="space-y-2 rounded-ui-md border border-ui-border p-3">
              <legend className="px-1 text-sm font-semibold">حقول {form.title}</legend>
              {form.fields.map((field) => {
                const id = `letter-field-${field.key}`;
                const props = { id, maxLength: field.maxLength, value: formValues[field.key] ?? '',
                  onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                    const value = event.target.value;
                    setFormValues((current) => ({ ...current, [field.key]: value }));
                  } };
                return <div key={field.key}>
                  <label htmlFor={id} className="block text-xs font-semibold">{field.label}{field.required && ' *'}</label>
                  {field.multiline ? <Textarea {...props} rows={2} className="w-full" /> : <Input {...props} type={field.date ? 'date' : 'text'} className="w-full" />}
                  {selectedRequest && field.fromRequest && <Button variant="secondary" size="sm" onClick={() => {
                    const value = selectedRequest[field.fromRequest!].slice(0, field.maxLength);
                    setFormValues((current) => ({ ...current, [field.key]: value }));
                  }}>تعبئة من الطلب</Button>}
                </div>;
              })}
            </fieldset>}
            <div className="flex flex-wrap gap-2.5 pt-3 border-t border-ui-border">
              {canIssue && <Button disabled={saving} onClick={() => void saveDraft()} variant="secondary" size="sm"><Save className="w-4 h-4" />حفظ مسودة</Button>}
              <Button
               
                onClick={() => {
                  exportDocumentToArabicPdf({
                    officeTitle,
                    deputyName,
                    referenceNumber,
                    dateLabel: formatDateDMY(new Date()),
                    title: letterTitle,
                    bodyText: previewBody,
                    signatureTitle,
                    footerText,
                  });
                  showToast('تم فتح نافذة حفظ وطباعة الخطاب بصيغة PDF.', 'success');
                }}
                variant="primary" size="sm"
              >
                <FileDown className="w-4 h-4" />
                <span>تصدير PDF / طباعة</span>
              </Button>
              <Button
               
                onClick={() => void handleExportDocx()}
                variant="secondary" size="sm"
              >
                <FileDown className="w-4 h-4" />
                <span>تصدير ملف Word</span>
              </Button>
              <Button
               
                disabled={saving}
                onClick={() => { if (formError) showToast(formError, 'error'); else void (canIssue ? handleIssue() : handleQueueForPrint()); }}
                variant="accent" size="sm"
              >
                <Send className="w-4 h-4" />
                <span>{canIssue ? 'إصدار PDF وتسجيله في الصادر' : 'اعتماد وإرسال للطباعة'}</span>
              </Button>
            </div>
          </div>

          {/* Live A4 Preview */}
          <div className="xl:col-span-7">
            <div className="bg-white border border-slate-300 rounded-xl p-8 sm:p-12 print-sheet min-h-[700px] flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between border-b-2 border-[#0F2C59] pb-5 mb-6">
                  <div className="text-right">
                    <h4 className="text-lg font-extrabold text-[#0F2C59]">{officeTitle}</h4>
                    <p className="text-sm font-bold text-[#C5A253] mt-0.5">{deputyName}</p>
                    <p className="text-xs text-slate-500 mt-1 font-mono-num">
                      الرقم المرجعي: {referenceNumber} · التاريخ: {formatDateDMY(new Date())}
                    </p>
                  </div>
                  <img
                    src="/assets/aistudio/Gemini_Generated_Image_mlu9oomlu9oomlu9_51cff395.jpeg"
                    alt="النائب محمد كليب"
                    className="w-20 h-20 rounded-xl object-cover object-top border-2 border-[#C5A253]"
                  />
                </div>

                <h3 className="text-center text-base font-bold text-slate-900 underline underline-offset-8 mb-8">
                  {letterTitle}
                </h3>

                <div className="text-sm text-slate-800 leading-loose whitespace-pre-wrap">
                  {previewBody}
                </div>
              </div>

              <div className="mt-14 space-y-10">
                <div className="flex justify-end">
                  <div className="text-center w-56">
                    <p className="text-sm font-bold text-[#0F2C59]">{signatureTitle}</p>
                    <div className="h-14 border-b border-dashed border-slate-300 mt-2" />
                  </div>
                </div>
                <div className="border-t border-slate-200 pt-3 text-center text-[11px] text-slate-500">
                  {footerText}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Print Queue Tab */}
      {tab === 'queue' && (
        <div className="space-y-6">
          <div className="bg-ui-surface border border-ui-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <label>ورق نسخة التسليم
              <Select value={copyPaper} onChange={e => setCopyPaper(e.target.value)}>
                <option value="">حسب إعداد الخطاب</option>
                <option value="none">بدون فورمة</option>
                <option value="stock">ورق مطبوع مسبقًا</option>
                <option value="color">طباعة الفورمة بالألوان</option>
                <option value="gray">طباعة الفورمة بالرمادي</option>
              </Select>
            </label>
            <span className="text-xs font-bold text-ui-link">تصدير سجل الخطابات الرسمية:</span>
            <div className="flex flex-wrap gap-2">
              <Button
               
                onClick={() => void downloadAuthorizedFile('/api/local-storage/excel/letters', 'سجل_الخطابات_المطبوعة.xlsx')}
                variant="secondary" size="sm"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>سجل الخطابات (Excel)</span>
              </Button>
              {printedDocs.length > 0 && (
                <Button
                 
                  onClick={() =>
                    exportTableToArabicPdf({
                      title: 'سجل الخطابات الرسمية المعتمدة',
                      officeName: officeTitle,
                      deputyName,
                      columns: ['الرقم المرجعي', 'العنوان', 'المواطن', 'الوزارة', 'الحالة', 'عدد الطباعة', 'التاريخ'],
                      rows: printedDocs.map((p) => [
                        p.referenceNumber,
                        p.title,
                        p.citizenName || '—',
                        p.ministryName || '—',
                        p.status === 'cancelled' ? 'ملغي' : p.status === 'printed' ? 'تمت الطباعة' : 'بانتظار الطباعة',
                        p.printCount,
                        formatDateDMY(p.createdAt),
                      ]),
                    })
                  }
                  variant="secondary" size="sm"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>تصدير القائمة PDF</span>
                </Button>
              )}
            </div>
          </div>
          <div className="bg-ui-surface border border-ui-border rounded-xl overflow-hidden no-print">
            {printedDocs.length === 0 ? (
              <div className="p-12 text-center">
                <FileText className="w-8 h-8 text-ui-muted mx-auto mb-3" />
                <p className="text-sm font-bold text-ui-text">لا توجد مستندات في قائمة الطباعة</p>
                <p className="text-xs text-ui-muted mt-1">
                  عند اعتماد خطابات من مصمم الخطابات ستظهر هنا للطباعة والتوثيق.
                </p>
              </div>
            ) : (
              <DataTable<PrintedDocument> testId="print-queue-table" caption="قائمة الطباعة والخطابات المعتمدة" rows={printedDocs} rowKey={(p) => p.id} pageSizes={[25, 50, 100]} defaultPageSize={25} columns={[
                { id: 'ref', header: 'الرقم المرجعي', cell: (p) => <span className="font-mono-num font-bold text-ui-link">{p.referenceNumber}</span> },
                { id: 'title', header: 'عنوان الخطاب', cell: (p) => <span className="font-semibold text-ui-text">{p.title}</span> },
                { id: 'who', header: 'المواطن / الوزارة', cell: (p) => <span className="text-ui-muted">{p.citizenName || '—'} · {p.ministryName || '—'}</span> },
                { id: 'status', header: 'الحالة', cell: (p) => <StatusTag status={p.status === 'cancelled' ? 'ملغي' : p.status === 'printed' ? 'تمت الطباعة' : 'جاهز للطباعة'} /> },
                { id: 'count', header: 'مرات الطباعة', cell: (p) => <span className="font-mono-num">{p.printCount}</span> },
                { id: 'act', header: 'الإجراء', cell: (p) => (
                  <span className="flex items-center gap-2">
                    {p.officialIssue ? (p.status !== 'cancelled' && hasPermission('archive.download') && <Button variant="secondary" size="sm" onClick={() => {
                      void downloadAuthorizedFile(`/api/letter-issues/${p.id}/copies${copyPaper ? `?paper=${copyPaper}` : ''}`, `${p.referenceNumber}.pdf`, 'POST')
                        .catch((error) => showToast(error.message, 'error'));
                    }}>نسخة PDF للتسليم</Button>) : <>
                    <Button onClick={() => setActivePrintDoc(p)} variant="secondary" size="sm">معاينة</Button>
                    <Button
                      onClick={() => exportDocumentToArabicPdf({ officeTitle: p.officeTitle || officeTitle, deputyName: p.deputyName || deputyName, referenceNumber: p.referenceNumber, dateLabel: formatDateDMY(p.createdAt), title: p.title, bodyText: p.renderedContent, signatureTitle: p.signatureTitle || signatureTitle, footerText: p.footerText || footerText })}
                      variant="secondary" size="sm"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </Button>
                    {canPrint && (
                      <Button onClick={() => void handleExecutePrint(p)} variant="primary" size="sm">
                        <Printer className="w-3.5 h-3.5" />
                        <span>طباعة</span>
                      </Button>
                    )}
                    </>}
                  </span>
                ) },
              ]} />
            )}
          </div>

          {activePrintDoc && (
            <div className="bg-white border border-slate-300 rounded-xl p-10 print-sheet">
              <div className="flex items-center justify-between border-b-2 border-[#0F2C59] pb-4 mb-6">
                <div>
                  <h4 className="text-lg font-extrabold text-[#0F2C59]">{activePrintDoc.officeTitle || officeTitle}</h4>
                  <p className="text-sm font-bold text-[#C5A253]">{activePrintDoc.deputyName || deputyName}</p>
                  <p className="text-xs text-slate-500 mt-1 font-mono-num">
                    الرقم المرجعي: {activePrintDoc.referenceNumber} · التاريخ: {formatDateDMY(activePrintDoc.createdAt)}
                  </p>
                </div>
                <img
                  src="/assets/aistudio/Gemini_Generated_Image_mlu9oomlu9oomlu9_51cff395.jpeg"
                  alt="النائب محمد كليب"
                  className="w-16 h-16 rounded-xl object-cover object-top border-2 border-[#C5A253]"
                />
              </div>
              <h3 className="text-center text-base font-bold underline mb-6">{activePrintDoc.title}</h3>
              <div className="text-sm leading-loose whitespace-pre-wrap">{activePrintDoc.renderedContent}</div>
              <div className="mt-12 text-left text-sm font-bold text-[#0F2C59]">
                {activePrintDoc.signatureTitle || signatureTitle}
              </div>
              <div className="mt-8 border-t border-slate-200 pt-3 text-center text-xs text-slate-500">
                {activePrintDoc.footerText || footerText}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Templates Tab */}
      {tab === 'templates' && canManageTemplates && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 no-print">
          <form onSubmit={handleSaveTemplate} className="bg-ui-surface border border-ui-border rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-ui-link">حفظ الترويسة والنص الحالي كقالب رسمي</h3>
            <div>
              <label className="block text-xs font-semibold text-ui-text mb-1">اسم القالب *</label>
              <Input
                type="text"
                required
                value={newTplName}
                onChange={(e) => setNewTplName(e.target.value)}
                placeholder="مثال: خطاب تزكية لوزارة الصحة"
                className="w-full"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ui-text mb-1">التصنيف</label>
              <Input
                type="text"
                value={newTplCategory}
                onChange={(e) => setNewTplCategory(e.target.value)}
                className="w-full"
              />
            </div>
            <Button
              type="submit"
              variant="primary" size="sm"
            >
              <Save className="w-4 h-4" />
              <span>حفظ كقالب جديد</span>
            </Button>
          </form>

          <div className="bg-ui-surface border border-ui-border rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-ui-link">القوالب المحفوظة</h3>
            {templates.length === 0 ? (
              <p className="text-xs text-ui-muted py-8 text-center">لا توجد قوالب محفوظة بعد.</p>
            ) : (
              <div className="divide-y divide-ui-border">
                {templates.map((t) => (
                  <div key={t.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-ui-text">{t.name}</p>
                      <p className="text-ui-muted mt-0.5">{t.category}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                       
                        onClick={() => {
                          applyTemplate(t.id);
                          setTab('builder');
                        }}
                        variant="secondary" size="sm"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>استخدام</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteTemplate(t.id)}
                        className="p-1.5 rounded text-ui-danger hover:bg-ui-danger-soft cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
