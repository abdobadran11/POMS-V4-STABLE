import React, { lazy, Suspense } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { ArchiveDocument, Employee, RequestRecord, Secretariat } from '../../types/poms';
import { useChat } from './ChatContext';
const ChatWindow = lazy(() => import('./ChatWindow').then((m) => ({ default: m.ChatWindow }))); // the chat window loads when the panel is first opened

/** Fixed chat icon for the top bar, with the unread count. */
export function ChatTopbarButton() {
  const chat = useChat();
  if (!chat.canUse) return null;
  return (
    <button
      type="button"
      onClick={() => chat.setQuickOpen(!chat.quickOpen)}
      className="relative p-2 rounded-lg border border-ui-border text-ui-muted hover:bg-ui-surface-2 cursor-pointer"
      title="الدردشة الداخلية"
      aria-label="الدردشة الداخلية"
    >
      <MessageSquare className="w-4 h-4" />
      {chat.totalUnread > 0 && (
        <span className="absolute -top-1.5 -left-1.5 min-w-5 h-5 px-1 rounded-full bg-ui-success text-ui-surface text-[10px] font-bold flex items-center justify-center">
          {chat.totalUnread > 99 ? '99+' : chat.totalUnread}
        </span>
      )}
    </button>
  );
}

/** Quick chat window that floats over any page (full screen on phones). */
export function QuickChatPanel(props: {
  employees: Employee[];
  requests: RequestRecord[];
  archiveDocs: ArchiveDocument[];
  secretariats: Secretariat[];
}) {
  const chat = useChat();
  if (!chat.quickOpen || !chat.canUse) return null;
  return (
    <div className="fixed z-[55] inset-0 sm:inset-auto sm:bottom-4 sm:left-4 sm:w-[400px] sm:h-[600px] sm:max-h-[85vh] bg-ui-surface sm:rounded-xl shadow-2xl border border-ui-border flex flex-col" dir="rtl">
      <div className="flex items-center justify-between px-3 py-2 bg-ui-brand text-ui-on-brand sm:rounded-t-xl">
        <span className="text-sm font-bold flex items-center gap-1.5"><MessageSquare className="w-4 h-4" /> الدردشة الداخلية</span>
        <button type="button" onClick={() => chat.setQuickOpen(false)} className="p-1 rounded hover:bg-ui-surface/10 cursor-pointer" aria-label="إغلاق">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 min-h-0">
        <Suspense fallback={<div role="status" aria-live="polite" className="p-6 text-center text-xs text-ui-muted">جارٍ تحميل الدردشة…</div>}><ChatWindow compact {...props} /></Suspense>
      </div>
    </div>
  );
}
