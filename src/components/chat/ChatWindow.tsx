import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  ClipboardList,
  CornerUpLeft,
  Download,
  FileText,
  Forward,
  Link2,
  Megaphone,
  Mic,
  MoreVertical,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, getMemoryAuthToken, resolveApiUrl } from '../../lib/api';
import { ArchiveDocument, Employee, RequestRecord, Secretariat } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';
import { SendTaskModal } from '../common/SendTaskModal';
import { ChatConversation, ChatMessage, useChat } from './ChatContext';

interface ChatWindowProps {
  compact?: boolean;
  employees: Employee[];
  requests: RequestRecord[];
  archiveDocs: ArchiveDocument[];
  secretariats: Secretariat[];
}

const TYPE_LABEL: Record<string, string> = { direct: 'فردية', group: 'مجموعة', department: 'قسم', announcement: 'إعلانات' };

function timeLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
    : formatDateTimeDMY(iso);
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Attachments are protected by the session token, so they are fetched with it and shown from a blob URL. */
function useAuthorizedBlob(url: string | null) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let revoked = false;
    let objectUrl: string | null = null;
    void fetch(resolveApiUrl(url), { headers: { Authorization: `Bearer ${getMemoryAuthToken() || ''}` } })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && !revoked) {
          objectUrl = URL.createObjectURL(b);
          setBlobUrl(objectUrl);
        }
      });
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return blobUrl;
}

function AttachmentView({ messageId, att }: { messageId: string; att: ChatMessage['attachments'][number] }) {
  const pendingLocal = att.id.startsWith('local-');
  const url = pendingLocal ? null : `/api/chat/attachments/${messageId}/${att.id}`;
  const blob = useAuthorizedBlob(att.kind === 'file' ? null : url);
  const download = async () => {
    if (!url) return;
    const res = await fetch(resolveApiUrl(url), { headers: { Authorization: `Bearer ${getMemoryAuthToken() || ''}` } });
    if (!res.ok) return;
    const b = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = att.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  if (att.kind === 'image' && blob) {
    return <img src={blob} alt={att.fileName} className="max-h-56 max-w-full rounded-lg border border-ui-border cursor-pointer" onClick={() => void download()} />;
  }
  if (att.kind === 'audio' && blob) return <audio controls src={blob} className="max-w-full" />;
  return (
    <button type="button" onClick={() => void download()} className="flex items-center gap-2 rounded-lg border border-ui-border bg-ui-surface-2 px-2.5 py-1.5 text-xs cursor-pointer max-w-full">
      <FileText className="w-4 h-4 shrink-0 text-ui-muted" />
      <span className="truncate">{att.fileName}</span>
      <Download className="w-3.5 h-3.5 shrink-0 text-ui-muted" />
    </button>
  );
}

export function ChatWindow({ compact, employees, requests, archiveDocs, secretariats }: ChatWindowProps) {
  const chat = useChat();
  const { hasPermission } = useAuth();
  const { showToast } = useToast();
  const [filter, setFilter] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [searchResults, setSearchResults] = useState<ChatMessage[] | null>(null);
  const active = chat.conversations.find((c) => c.id === chat.activeConversationId) || null;

  if (!chat.ready) return <div className="p-6 text-sm text-ui-muted">جارٍ تحميل الدردشة...</div>;
  if (!chat.canUse) {
    return (
      <div className="p-6 text-sm text-ui-muted text-center">
        {chat.enabled ? 'لا تملك صلاحية استخدام الدردشة الداخلية.' : 'الدردشة الداخلية معطلة حالياً من الإدارة.'}
      </div>
    );
  }

  const list = chat.conversations.filter((c) => !filter || chat.conversationTitle(c).includes(filter));

  const runSearch = async (q: string) => {
    if (q.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    const res = await apiRequest<{ results: ChatMessage[] }>(`/api/chat/search?q=${encodeURIComponent(q.trim())}`);
    setSearchResults(res.results);
  };

  const sidebar = (
    <div className={`flex flex-col border-ui-border bg-ui-surface ${compact ? 'w-full' : 'w-full md:w-80 md:border-l'} min-h-0`}>
      <div className="p-3 space-y-2 border-b border-ui-border">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-ui-muted absolute right-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void runSearch(filter)}
              placeholder="بحث في المحادثات (Enter للبحث في الرسائل)"
              className="w-full border border-ui-border-strong rounded-lg pr-8 pl-2 py-1.5 text-xs"
            />
          </div>
          <button type="button" onClick={() => setShowNew(true)} className="p-2 rounded-lg bg-ui-brand text-ui-on-brand cursor-pointer" title="محادثة جديدة" aria-label="محادثة جديدة">
            <Plus className="w-4 h-4" />
          </button>
        </div>
        <p className={`text-[10px] ${chat.connected ? 'text-ui-success' : 'text-ui-warn'}`}>
          {chat.connected ? '● متصل' : '● جارٍ إعادة الاتصال... الرسائل تُرسل وتُستكمل تلقائياً'}
        </p>
      </div>
      <div className="flex-1 overflow-y-auto min-h-0">
        {searchResults ? (
          <div>
            <button type="button" onClick={() => setSearchResults(null)} className="w-full text-right px-3 py-2 text-xs text-ui-link font-bold border-b border-ui-border cursor-pointer">
              ← العودة للمحادثات ({searchResults.length} نتيجة)
            </button>
            {searchResults.map((m) => (
              <button key={m.id} type="button" onClick={() => { chat.openConversation(m.conversationId); setSearchResults(null); }} className="w-full text-right px-3 py-2 border-b border-ui-border hover:bg-ui-surface-2 cursor-pointer">
                <p className="text-[11px] text-ui-muted">{m.senderName} · {timeLabel(m.createdAt)}</p>
                <p className="text-xs text-ui-text line-clamp-2">{m.body}</p>
              </button>
            ))}
          </div>
        ) : list.length === 0 ? (
          <p className="p-6 text-xs text-ui-muted text-center">لا توجد محادثات بعد. ابدأ محادثة جديدة من زر +</p>
        ) : (
          list.map((c) => {
            const other = c.type === 'direct' ? c.members.find((m) => m.uid !== chat.myUid) : null;
            const isOnline = other ? chat.online.has(other.uid) : false;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => chat.openConversation(c.id)}
                className={`w-full text-right px-3 py-2.5 border-b border-ui-border flex items-center gap-2.5 cursor-pointer ${c.id === chat.activeConversationId ? 'bg-ui-brand-soft' : 'hover:bg-ui-surface-2'}`}
              >
                <span className="relative w-9 h-9 rounded-full bg-ui-surface-2 text-ui-link flex items-center justify-center shrink-0 text-sm font-bold">
                  {c.type === 'announcement' ? <Megaphone className="w-4 h-4" /> : c.type === 'direct' ? chat.conversationTitle(c).slice(0, 1) : <Users className="w-4 h-4" />}
                  {other && <span className={`absolute bottom-0 left-0 w-2.5 h-2.5 rounded-full border-2 border-ui-surface ${isOnline ? 'bg-ui-success' : 'bg-ui-border-strong'}`} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-ui-text truncate">{chat.conversationTitle(c)}</span>
                    <span className="text-[10px] text-ui-muted shrink-0">{c.lastMessage ? timeLabel(c.lastMessageAt) : ''}</span>
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-ui-muted truncate">
                      {(chat.typing[c.id] || []).length ? 'يكتب الآن...' : c.lastMessage ? `${c.lastMessage.senderName}: ${c.lastMessage.preview}` : TYPE_LABEL[c.type]}
                    </span>
                    {c.unread > 0 && <span className="min-w-5 h-5 px-1.5 rounded-full bg-ui-success text-ui-surface text-[10px] font-bold flex items-center justify-center shrink-0">{c.unread}</span>}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className={`flex ${compact ? 'h-full' : 'h-[calc(100vh-11rem)] min-h-[480px]'} bg-ui-surface border border-ui-border rounded-xl overflow-hidden`} dir="rtl">
      {(!active || !compact) && <div className={`${active ? 'hidden md:flex' : 'flex'} ${compact ? 'w-full' : ''}`}>{sidebar}</div>}
      {active ? (
        <Thread
          key={active.id}
          conversation={active}
          compact={compact}
          employees={employees}
          requests={requests}
          archiveDocs={archiveDocs}
          onBack={() => chat.openConversation(null)}
        />
      ) : (
        !compact && (
          <div className="hidden md:flex flex-1 items-center justify-center text-sm text-ui-muted p-6 text-center">
            <div className="space-y-2 max-w-sm">
              <ShieldAlert className="w-8 h-8 mx-auto text-ui-warn" />
              <p>{chat.settings?.reviewNotice}</p>
              <p className="text-xs">اختر محادثة من القائمة أو ابدأ محادثة جديدة.</p>
            </div>
          </div>
        )
      )}
      {showNew && <NewConversationModal onClose={() => setShowNew(false)} secretariats={secretariats} requests={requests} hasRequests={hasPermission('requests.view')} showToast={showToast} />}
    </div>
  );
}

function Thread({
  conversation,
  compact,
  employees,
  requests,
  archiveDocs,
  onBack,
}: {
  conversation: ChatConversation;
  compact?: boolean;
  employees: Employee[];
  requests: RequestRecord[];
  archiveDocs: ArchiveDocument[];
  onBack: () => void;
}) {
  const chat = useChat();
  const { hasPermission } = useAuth();
  const { showToast } = useToast();
  const list = chat.messages[conversation.id] || [];
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [linkRequestId, setLinkRequestId] = useState('');
  const [shareDocId, setShareDocId] = useState('');
  const [showExtras, setShowExtras] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [taskFrom, setTaskFrom] = useState<ChatMessage | null>(null);
  const [recording, setRecording] = useState<MediaRecorder | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const readOnly = conversation.type === 'announcement' && !chat.canAnnounce;
  const byId = useMemo(() => new Map(list.map((m) => [m.id, m])), [list]);
  const others = conversation.members.filter((m) => m.uid !== chat.myUid);
  const pinned = list.filter((m) => m.isPinned && !m.deletedAt);
  const settings = chat.settings;
  const voiceSupported = !!settings?.allowVoice && typeof window !== 'undefined' && 'MediaRecorder' in window && !!navigator.mediaDevices?.getUserMedia;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [list.length]);
  useEffect(() => {
    chat.markRead(conversation.id);
  }, [conversation.id, list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = (m: ChatMessage) => {
    if (m.pending === 'sending') return <span className="text-[10px] text-ui-muted">جارٍ الإرسال</span>;
    if (m.pending === 'failed') {
      return (
        <button type="button" onClick={() => m.clientId && void chat.retry(conversation.id, m.clientId)} className="inline-flex items-center gap-0.5 text-[10px] text-ui-danger font-bold cursor-pointer">
          <RotateCcw className="w-3 h-3" /> إعادة الإرسال
        </button>
      );
    }
    if (m.senderUid !== chat.myUid || !others.length) return null;
    const allRead = others.every((o) => o.lastReadSeq >= m.seq);
    const allDelivered = others.every((o) => o.lastDeliveredSeq >= m.seq || o.lastReadSeq >= m.seq);
    return allRead ? (
      <CheckCheck className="w-3.5 h-3.5 text-ui-info" aria-label="تمت القراءة" />
    ) : allDelivered ? (
      <CheckCheck className="w-3.5 h-3.5 text-ui-muted" aria-label="تم الاستلام" />
    ) : (
      <Check className="w-3.5 h-3.5 text-ui-muted" aria-label="تم الإرسال" />
    );
  };

  const canModify = (m: ChatMessage) => {
    if (m.deletedAt || m.pending) return false;
    if (hasPermission('chat.settings')) return true;
    if (settings?.editDeletePolicy !== 'own_within_window' || m.senderUid !== chat.myUid) return false;
    return Date.now() - new Date(m.createdAt).getTime() <= (settings?.editWindowMinutes || 0) * 60_000;
  };

  const submit = async () => {
    const body = text.trim();
    if (editing) {
      if (!body) return;
      try {
        await apiRequest(`/api/chat/messages/${editing.id}`, { method: 'PUT', body: JSON.stringify({ body }) });
        setEditing(null);
        setText('');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'تعذر التعديل.', 'error');
      }
      return;
    }
    if (!body && files.length === 0 && !shareDocId) return;
    const maxBytes = (settings?.maxAttachmentMb || 15) * 1024 * 1024;
    for (const f of files) {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      if (!settings?.allowedExtensions.includes(ext)) {
        showToast(`نوع الملف ${f.name} غير مسموح به.`, 'error');
        return;
      }
      if (f.size > maxBytes) {
        showToast(`حجم ${f.name} يتجاوز ${settings?.maxAttachmentMb} ميجابايت.`, 'error');
        return;
      }
    }
    const attachments = await Promise.all(files.map(async (f) => ({ fileName: f.name, mimeType: f.type || 'application/octet-stream', dataUrl: await readFileAsDataUrl(f) })));
    void chat.send(conversation.id, {
      body,
      replyToId: replyTo?.id,
      requestId: linkRequestId || undefined,
      archiveDocId: shareDocId || undefined,
      attachments,
    });
    setText('');
    setFiles([]);
    setReplyTo(null);
    setLinkRequestId('');
    setShareDocId('');
    setShowExtras(false);
  };

  const toggleRecord = async () => {
    if (recording) {
      recording.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(null);
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        const ext = (rec.mimeType || 'audio/webm').includes('ogg') ? 'ogg' : 'webm';
        void chat.send(conversation.id, {
          body: '',
          attachments: [{ fileName: `رسالة_صوتية.${ext}`, mimeType: blob.type.split(';')[0], dataUrl: await readFileAsDataUrl(blob) }],
        });
      };
      rec.start();
      setRecording(rec);
    } catch {
      showToast('تعذر الوصول للميكروفون. الرسائل الصوتية تحتاج اتصالاً آمناً (HTTPS) وإذن الميكروفون.', 'warning');
    }
  };

  const act = async (m: ChatMessage, action: string) => {
    setMenuFor(null);
    try {
      if (action === 'reply') setReplyTo(m);
      if (action === 'edit') {
        setEditing(m);
        setText(m.body);
      }
      if (action === 'delete') await apiRequest(`/api/chat/messages/${m.id}`, { method: 'DELETE' });
      if (action === 'pin') await apiRequest(`/api/chat/messages/${m.id}/pin`, { method: 'POST' });
      if (action === 'forward') setForwarding(m);
      if (action === 'task') setTaskFrom(m);
      if (action === 'ack') await apiRequest(`/api/chat/messages/${m.id}/ack`, { method: 'POST' });
      if (action === 'copy') {
        await navigator.clipboard?.writeText(m.body);
        showToast('تم النسخ.', 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تنفيذ العملية.', 'error');
    }
  };

  const linkedRequest = conversation.requestId ? requests.find((r) => r.id === conversation.requestId) : null;
  const typingNames = (chat.typing[conversation.id] || []).map((t) => t.name);

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0">
      <div className="px-3 py-2.5 border-b border-ui-border flex items-center gap-2">
        <button type="button" onClick={onBack} className={`${compact ? '' : 'md:hidden'} p-1.5 rounded hover:bg-ui-surface-2 cursor-pointer`} aria-label="رجوع">
          <ArrowRight className="w-4 h-4" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-ui-text truncate">{chat.conversationTitle(conversation)}</p>
          <p className="text-[11px] text-ui-muted truncate">
            {typingNames.length
              ? `${typingNames.join('، ')} يكتب الآن...`
              : conversation.type === 'direct'
                ? others[0] && chat.online.has(others[0].uid)
                  ? 'متصل الآن'
                  : 'غير متصل'
                : `${TYPE_LABEL[conversation.type]} · ${conversation.members.length} عضو`}
            {linkedRequest ? ` · مرتبطة بالطلب ${linkedRequest.requestNumber}` : ''}
          </p>
        </div>
      </div>

      {pinned.length > 0 && (
        <div className="px-3 py-1.5 bg-ui-warn-soft border-b border-ui-warn text-[11px] text-ui-warn flex items-center gap-1.5 truncate">
          <Pin className="w-3 h-3 shrink-0" /> مثبتة: {pinned[pinned.length - 1].body.slice(0, 80) || 'مرفق'}
        </div>
      )}

      <div className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-2 bg-ui-bg">
        {list.length >= 60 && (
          <button type="button" onClick={() => void chat.loadMessages(conversation.id, { before: list.find((m) => m.seq)?.seq })} className="mx-auto block text-[11px] text-ui-link font-bold cursor-pointer">
            تحميل رسائل أقدم
          </button>
        )}
        {list.map((m) => {
          const mine = m.senderUid === chat.myUid;
          const quoted = m.replyToId ? byId.get(m.replyToId) : null;
          const req = m.requestId ? requests.find((r) => r.id === m.requestId) : null;
          const doc = m.archiveDocId ? archiveDocs.find((d) => d.id === m.archiveDocId) : null;
          if (m.kind === 'announcement') {
            return (
              <div key={m.id} className="rounded-xl border border-ui-warn bg-ui-warn-soft p-3 space-y-1.5">
                <p className="text-[11px] font-bold text-ui-warn flex items-center gap-1"><Megaphone className="w-3.5 h-3.5" /> إعلان إداري · {m.senderName} · {timeLabel(m.createdAt)}</p>
                <p className="text-sm text-ui-text whitespace-pre-wrap break-words">{m.body}</p>
                <div className="flex items-center gap-2 text-[11px]">
                  {m.ackedByMe ? (
                    <span className="text-ui-success font-bold">✓ تم تأكيد الاطلاع</span>
                  ) : (
                    !mine && <button type="button" onClick={() => void act(m, 'ack')} className="px-2.5 py-1 rounded-lg bg-ui-warn text-ui-surface font-bold cursor-pointer">تأكيد الاطلاع</button>
                  )}
                  {mine && <span className="text-ui-muted">اطلع عليه {m.ackCount || 0} من {conversation.members.length - 1}</span>}
                </div>
              </div>
            );
          }
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
              <div className={`group relative max-w-[85%] rounded-2xl px-3 py-2 shadow-sm ${mine ? 'bg-ui-success-soft rounded-tr-sm' : 'bg-ui-surface rounded-tl-sm'} ${m.isPinned ? 'ring-1 ring-ui-warn' : ''}`}>
                {!mine && conversation.type !== 'direct' && <p className="text-[11px] font-bold text-ui-link">{m.senderName}</p>}
                {m.forwardedFromId && <p className="text-[10px] text-ui-muted italic flex items-center gap-1"><Forward className="w-3 h-3" /> رسالة معاد توجيهها</p>}
                {quoted && (
                  <div className="mb-1 border-r-2 border-ui-brand bg-black/5 rounded px-2 py-1 text-[11px] text-ui-muted truncate">
                    {quoted.senderName}: {quoted.deletedAt ? 'رسالة محذوفة' : quoted.body.slice(0, 80) || 'مرفق'}
                  </div>
                )}
                {m.deletedAt ? (
                  <p className="text-xs italic text-ui-muted">تم حذف هذه الرسالة</p>
                ) : (
                  <>
                    {m.body && <p className="text-sm text-ui-text whitespace-pre-wrap break-words">{m.body}</p>}
                    {m.attachments.length > 0 && (
                      <div className="mt-1 space-y-1">{m.attachments.map((a) => <AttachmentView key={a.id} messageId={m.id} att={a} />)}</div>
                    )}
                    {req && <p className="mt-1 text-[11px] text-ui-link flex items-center gap-1"><Link2 className="w-3 h-3" /> الطلب {req.requestNumber} · {req.title}</p>}
                    {m.archiveDocId && (
                      <p className="mt-1 text-[11px] text-ui-link flex items-center gap-1"><FileText className="w-3 h-3" /> مستند من الأرشيف: {doc ? doc.fileName : 'غير متاح لك'}</p>
                    )}
                  </>
                )}
                <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10px] text-ui-muted">
                  {m.isPinned && <Pin className="w-3 h-3 text-ui-warn" />}
                  {m.editedAt && !m.deletedAt && <span>معدلة</span>}
                  <span>{timeLabel(m.createdAt)}</span>
                  {status(m)}
                </div>
                {!m.deletedAt && !m.pending && (
                  <button type="button" onClick={() => setMenuFor(menuFor === m.id ? null : m.id)} className="absolute top-1 left-1 p-0.5 rounded opacity-60 hover:opacity-100 cursor-pointer" aria-label="خيارات الرسالة">
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                )}
                {menuFor === m.id && (
                  <div className="absolute z-10 top-6 left-1 bg-ui-surface border border-ui-border rounded-lg shadow-lg py-1 text-xs min-w-40">
                    {[
                      ['reply', 'رد', CornerUpLeft, true],
                      ['forward', 'إعادة توجيه', Forward, true],
                      ['pin', m.isPinned ? 'إلغاء التثبيت' : 'تثبيت', Pin, true],
                      ['copy', 'نسخ النص', ClipboardList, !!m.body],
                      ['task', 'تحويل إلى تكليف', ClipboardList, true],
                      ['edit', 'تعديل', Pencil, canModify(m) && !!m.body],
                      ['delete', 'حذف', Trash2, canModify(m)],
                    ]
                      .filter((x) => x[3])
                      .map(([key, label, Icon]) => {
                        const I = Icon as typeof Pin;
                        return (
                          <button key={String(key)} type="button" onClick={() => void act(m, String(key))} className="w-full text-right px-3 py-1.5 hover:bg-ui-surface-2 flex items-center gap-2 cursor-pointer">
                            <I className="w-3.5 h-3.5" /> {String(label)}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {readOnly ? (
        <p className="p-3 text-center text-xs text-ui-muted border-t border-ui-border">قناة الإعلانات للقراءة فقط.</p>
      ) : (
        <div className="border-t border-ui-border p-2 space-y-1.5 bg-ui-surface">
          {(replyTo || editing) && (
            <div className="flex items-center justify-between gap-2 text-[11px] bg-ui-surface-2 rounded-lg px-2 py-1">
              <span className="truncate">{editing ? 'تعديل الرسالة' : `رد على ${replyTo!.senderName}: ${replyTo!.body.slice(0, 60)}`}</span>
              <button type="button" onClick={() => { setReplyTo(null); setEditing(null); setText(''); }} className="cursor-pointer" aria-label="إلغاء"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {files.map((f, i) => (
                <span key={i} className="inline-flex items-center gap-1 text-[11px] bg-ui-surface-2 rounded px-2 py-0.5">
                  {f.name}
                  <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} className="cursor-pointer" aria-label="إزالة"><X className="w-3 h-3" /></button>
                </span>
              ))}
            </div>
          )}
          {showExtras && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {hasPermission('requests.view') && (
                <select value={linkRequestId} onChange={(e) => setLinkRequestId(e.target.value)} className="border border-ui-border-strong rounded-lg px-2 py-1 text-xs bg-ui-surface">
                  <option value="">ربط الرسالة بطلب...</option>
                  {requests.slice(0, 300).map((r) => <option key={r.id} value={r.id}>{r.requestNumber} · {r.title}</option>)}
                </select>
              )}
              {hasPermission('archive.view') && (
                <select value={shareDocId} onChange={(e) => setShareDocId(e.target.value)} className="border border-ui-border-strong rounded-lg px-2 py-1 text-xs bg-ui-surface">
                  <option value="">مشاركة مستند من الأرشيف...</option>
                  {archiveDocs.slice(0, 300).map((d) => <option key={d.id} value={d.id}>{d.fileName}{d.citizenName ? ` · ${d.citizenName}` : ''}</option>)}
                </select>
              )}
            </div>
          )}
          <div className="flex items-end gap-1.5">
            <button type="button" onClick={() => fileInput.current?.click()} className="p-2 rounded-lg hover:bg-ui-surface-2 text-ui-muted cursor-pointer" title="إرفاق ملف" aria-label="إرفاق ملف"><Paperclip className="w-4 h-4" /></button>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => { setFiles([...files, ...Array.from(e.target.files || [])].slice(0, 5)); e.target.value = ''; }} />
            <button type="button" onClick={() => setShowExtras(!showExtras)} className="p-2 rounded-lg hover:bg-ui-surface-2 text-ui-muted cursor-pointer" title="ربط بطلب أو مستند" aria-label="ربط بطلب أو مستند"><Link2 className="w-4 h-4" /></button>
            {voiceSupported && (
              <button type="button" onClick={() => void toggleRecord()} className={`p-2 rounded-lg cursor-pointer ${recording ? 'bg-ui-danger text-ui-surface' : 'hover:bg-ui-surface-2 text-ui-muted'}`} title={recording ? 'إيقاف وإرسال' : 'رسالة صوتية'} aria-label="رسالة صوتية">
                {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}
            <textarea
              value={text}
              onChange={(e) => { setText(e.target.value); chat.notifyTyping(conversation.id); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
              rows={1}
              placeholder={recording ? 'جارٍ التسجيل...' : 'اكتب رسالة عمل...'}
              className="flex-1 resize-none border border-ui-border-strong rounded-xl px-3 py-2 text-sm max-h-32"
            />
            <button type="button" onClick={() => void submit()} className="p-2.5 rounded-full bg-ui-brand text-ui-on-brand cursor-pointer" aria-label="إرسال"><Send className="w-4 h-4" /></button>
          </div>
        </div>
      )}

      {forwarding && <ForwardModal message={forwarding} onClose={() => setForwarding(null)} />}
      {taskFrom && (
        <SendTaskModal
          isOpen
          onClose={() => setTaskFrom(null)}
          employees={employees}
          defaultTitle={`تكليف من الدردشة: ${chat.conversationTitle(conversation)}`}
          defaultMessage={`${taskFrom.senderName}: ${taskFrom.body}`}
          defaultSection={taskFrom.requestId ? 'requests' : 'messenger'}
          defaultRef={taskFrom.requestId || conversation.id}
        />
      )}
    </div>
  );
}

function ForwardModal({ message, onClose }: { message: ChatMessage; onClose: () => void }) {
  const chat = useChat();
  return (
    <div className="fixed inset-0 z-[80] bg-ui-overlay flex items-center justify-center p-4" dir="rtl">
      <div className="bg-ui-surface rounded-xl w-full max-w-sm p-4 space-y-3 max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-ui-link">إعادة توجيه إلى</h3><button type="button" onClick={onClose} className="cursor-pointer" aria-label="إغلاق"><X className="w-4 h-4" /></button></div>
        <div className="overflow-y-auto divide-y divide-ui-border">
          {chat.conversations.filter((c) => c.type !== 'announcement' || chat.canAnnounce).map((c) => (
            <button key={c.id} type="button" onClick={() => { void chat.send(c.id, { body: message.body, forwardedFromId: message.id, requestId: message.requestId || undefined }); onClose(); }} className="w-full text-right px-2 py-2 text-sm hover:bg-ui-surface-2 cursor-pointer">
              {chat.conversationTitle(c)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function NewConversationModal({
  onClose,
  secretariats,
  requests,
  hasRequests,
  showToast,
}: {
  onClose: () => void;
  secretariats: Secretariat[];
  requests: RequestRecord[];
  hasRequests: boolean;
  showToast: (t: string, v?: 'success' | 'error' | 'warning' | 'info') => void;
}) {
  const chat = useChat();
  const [mode, setMode] = useState<'direct' | 'group' | 'department' | 'announcement'>('direct');
  const [q, setQ] = useState('');
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [secretariatId, setSecretariatId] = useState('');
  const [requestId, setRequestId] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const people = chat.directory.filter((d) => d.uid !== chat.myUid && (!q || d.fullName.includes(q)));

  const create = async () => {
    try {
      const res = await apiRequest<{ conversation: ChatConversation }>('/api/chat/conversations', {
        method: 'POST',
        body: JSON.stringify({ type: mode, title, memberUids: selected, secretariatId: secretariatId || undefined, requestId: requestId || undefined, isPrivate: mode === 'announcement' ? isPrivate : true }),
      });
      await chat.refresh();
      chat.openConversation(res.conversation.id);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إنشاء المحادثة.', 'error');
    }
  };

  const tabs: Array<[typeof mode, string, boolean]> = [
    ['direct', 'محادثة فردية', true],
    ['group', 'مجموعة', chat.canCreateGroups],
    ['department', 'مجموعة قسم', chat.canCreateGroups],
    ['announcement', 'قناة إعلانات', chat.canAnnounce],
  ];

  return (
    <div className="fixed inset-0 z-[80] bg-ui-overlay flex items-center justify-center p-4" dir="rtl">
      <div className="bg-ui-surface rounded-xl w-full max-w-md p-4 space-y-3 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-ui-link">محادثة جديدة</h3><button type="button" onClick={onClose} className="cursor-pointer" aria-label="إغلاق"><X className="w-4 h-4" /></button></div>
        <div className="flex flex-wrap gap-1">
          {tabs.filter((t) => t[2]).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setMode(key)} className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${mode === key ? 'bg-ui-brand text-ui-on-brand' : 'bg-ui-surface-2 text-ui-text'}`}>{label}</button>
          ))}
        </div>
        {mode !== 'direct' && <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="اسم المحادثة" className="border border-ui-border-strong rounded-lg px-3 py-2 text-sm" />}
        {mode === 'department' && (
          <select value={secretariatId} onChange={(e) => setSecretariatId(e.target.value)} className="border border-ui-border-strong rounded-lg px-3 py-2 text-sm bg-ui-surface">
            <option value="">اختر القسم / الأمانة...</option>
            {secretariats.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {mode === 'announcement' && (
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} /> لأعضاء محددين فقط (بدون تحديد = كل الموظفين)</label>
        )}
        {mode !== 'direct' && hasRequests && (
          <select value={requestId} onChange={(e) => setRequestId(e.target.value)} className="border border-ui-border-strong rounded-lg px-3 py-2 text-xs bg-ui-surface">
            <option value="">ربط بطلب (اختياري)</option>
            {requests.slice(0, 300).map((r) => <option key={r.id} value={r.id}>{r.requestNumber} · {r.title}</option>)}
          </select>
        )}
        {(mode === 'direct' || mode === 'group' || (mode === 'announcement' && isPrivate)) && (
          <>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث عن موظف" className="border border-ui-border-strong rounded-lg px-3 py-1.5 text-sm" />
            <div className="overflow-y-auto divide-y divide-ui-border min-h-0 flex-1">
              {people.map((p) => (
                <button
                  key={p.uid}
                  type="button"
                  onClick={() => (mode === 'direct' ? void chat.openDirectWith(p.uid).then(onClose) : setSelected(selected.includes(p.uid) ? selected.filter((u) => u !== p.uid) : [...selected, p.uid]))}
                  className={`w-full text-right px-2 py-2 flex items-center justify-between gap-2 text-sm cursor-pointer ${selected.includes(p.uid) ? 'bg-ui-success-soft' : 'hover:bg-ui-surface-2'}`}
                >
                  <span><span className="font-semibold">{p.fullName}</span> <span className="text-[11px] text-ui-muted">{p.jobTitle}</span></span>
                  <span className={`w-2 h-2 rounded-full ${chat.online.has(p.uid) ? 'bg-ui-success' : 'bg-ui-border-strong'}`} />
                </button>
              ))}
            </div>
          </>
        )}
        {mode !== 'direct' && (
          <button type="button" onClick={() => void create()} className="px-4 py-2 rounded-lg bg-ui-brand text-ui-on-brand text-sm font-bold cursor-pointer">إنشاء</button>
        )}
      </div>
    </div>
  );
}
