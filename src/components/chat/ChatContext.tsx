import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, getMemoryAuthToken, resolveApiUrl } from '../../lib/api';

export interface ChatAttachmentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'audio' | 'file';
}

export interface ChatMessage {
  id: string;
  seq: number;
  conversationId: string;
  senderUid: string;
  senderName: string;
  kind: string;
  body: string;
  attachments: ChatAttachmentInfo[];
  replyToId: string | null;
  forwardedFromId: string | null;
  requestId: string | null;
  ministryId: string | null;
  archiveDocId: string | null;
  clientId: string | null;
  isPinned: boolean;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  ackCount?: number;
  ackedByMe?: boolean;
  /** Local only: still being sent / failed to send. */
  pending?: 'sending' | 'failed';
}

export interface ChatMember {
  uid: string;
  role: string;
  lastReadSeq: number;
  lastDeliveredSeq: number;
}

export interface ChatConversation {
  id: string;
  type: 'direct' | 'group' | 'department' | 'announcement';
  title: string;
  description: string;
  isPrivate: boolean;
  requestId: string | null;
  ministryId: string | null;
  secretariatId: string | null;
  createdByUid: string;
  myRole: string;
  myLastReadSeq: number;
  unread: number;
  lastMessageAt: string;
  lastMessage: { seq: number; senderName: string; kind: string; preview: string } | null;
  members: ChatMember[];
}

export interface DirectoryEntry {
  uid: string;
  fullName: string;
  jobTitle: string;
  role: string;
  secretariatId: string | null;
  lastActivityAt: string | null;
}

export interface ChatClientSettings {
  maxAttachmentMb: number;
  allowedExtensions: string[];
  allowVoice: boolean;
  editWindowMinutes: number;
  editDeletePolicy: string;
  reviewNotice: string;
}

export interface OutgoingMessage {
  body: string;
  replyToId?: string;
  forwardedFromId?: string;
  requestId?: string;
  archiveDocId?: string;
  attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
}

interface ChatContextValue {
  ready: boolean;
  connected: boolean;
  canUse: boolean;
  enabled: boolean;
  canCreateGroups: boolean;
  canAnnounce: boolean;
  myUid: string;
  settings: ChatClientSettings | null;
  conversations: ChatConversation[];
  directory: DirectoryEntry[];
  online: Set<string>;
  typing: Record<string, { uid: string; name: string; at: number }[]>;
  messages: Record<string, ChatMessage[]>;
  totalUnread: number;
  activeConversationId: string | null;
  quickOpen: boolean;
  setQuickOpen: (open: boolean) => void;
  openConversation: (id: string | null) => void;
  openDirectWith: (uid: string, opts?: { quick?: boolean }) => Promise<void>;
  loadMessages: (conversationId: string, opts?: { before?: number }) => Promise<void>;
  send: (conversationId: string, msg: OutgoingMessage) => Promise<void>;
  retry: (conversationId: string, clientId: string) => Promise<void>;
  markRead: (conversationId: string) => void;
  notifyTyping: (conversationId: string) => void;
  refresh: () => Promise<void>;
  nameOf: (uid: string) => string;
  conversationTitle: (c: ChatConversation) => string;
  /** Subscribe to raw realtime events (e.g. the dashboard's live activity feed). */
  subscribe: (fn: (event: Record<string, unknown>) => void) => () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

function uuid() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function mergeMessages(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  // Keyed by id, and pending local copies are replaced by the stored message with the same clientId.
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) {
    if (m.clientId) {
      for (const [id, existing] of byId) {
        if (existing.pending && existing.clientId === m.clientId) byId.delete(id);
      }
    }
    byId.set(m.id, { ...byId.get(m.id), ...m, pending: undefined });
  }
  return Array.from(byId.values()).sort((a, b) => (a.seq || Number.MAX_SAFE_INTEGER) - (b.seq || Number.MAX_SAFE_INTEGER));
}

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { employee } = useAuth();
  const { showToast } = useToast();
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [boot, setBoot] = useState<{
    myUid: string;
    enabled: boolean;
    canUse: boolean;
    canCreateGroups: boolean;
    canAnnounce: boolean;
    settings: ChatClientSettings;
    directory: DirectoryEntry[];
  } | null>(null);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [typing, setTyping] = useState<ChatContextValue['typing']>({});
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({});
  const [activeConversationId, setActive] = useState<string | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const activeRef = useRef<string | null>(null);
  const messagesRef = useRef(messages);
  const listeners = useRef(new Set<(e: Record<string, unknown>) => void>());
  const lastTypingSent = useRef<Record<string, number>>({});
  messagesRef.current = messages;
  activeRef.current = activeConversationId;

  const refresh = useCallback(async () => {
    if (!employee) return;
    try {
      const res = await apiRequest<{
        myUid: string;
        enabled: boolean;
        canUse: boolean;
        canCreateGroups: boolean;
        canAnnounce: boolean;
        settings: ChatClientSettings;
        directory: DirectoryEntry[];
        online: string[];
        conversations: ChatConversation[];
      }>('/api/chat/bootstrap');
      setBoot(res);
      setConversations(res.conversations);
      setOnline(new Set(res.online));
      setReady(true);
    } catch {
      setReady(true);
    }
  }, [employee]);

  const loadMessages = useCallback(async (conversationId: string, opts?: { before?: number }) => {
    const qs = opts?.before ? `?beforeSeq=${opts.before}&limit=60` : '?limit=60';
    const res = await apiRequest<{ messages: ChatMessage[] }>(`/api/chat/conversations/${conversationId}/messages${qs}`);
    setMessages((prev) => ({ ...prev, [conversationId]: mergeMessages(prev[conversationId] || [], res.messages) }));
  }, []);

  // After a reconnect, fetch only what was missed in the conversations already on screen.
  const catchUp = useCallback(async () => {
    await refresh();
    for (const [convId, list] of Object.entries(messagesRef.current)) {
      const lastSeq = list.filter((m) => !m.pending).reduce((max, m) => Math.max(max, m.seq || 0), 0);
      try {
        const res = await apiRequest<{ messages: ChatMessage[] }>(
          `/api/chat/conversations/${convId}/messages?afterSeq=${lastSeq}&limit=200`
        );
        if (res.messages.length) setMessages((prev) => ({ ...prev, [convId]: mergeMessages(prev[convId] || [], res.messages) }));
      } catch {
        // conversation may have been removed
      }
    }
  }, [refresh]);

  const markRead = useCallback((conversationId: string) => {
    const list = messagesRef.current[conversationId] || [];
    const seq = list.filter((m) => !m.pending).reduce((max, m) => Math.max(max, m.seq || 0), 0);
    if (!seq) return;
    setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, unread: 0, myLastReadSeq: Math.max(c.myLastReadSeq, seq) } : c)));
    void apiRequest(`/api/chat/conversations/${conversationId}/read`, { method: 'POST', body: JSON.stringify({ seq }) }).catch(() => undefined);
  }, []);

  // ------------------------------------------------------------------ websocket with automatic reconnect
  useEffect(() => {
    if (!employee || !boot?.canUse) return;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      const token = getMemoryAuthToken();
      if (!token || stopped) return;
      const url = resolveApiUrl('/api/chat/ws');
      const wsUrl = url.startsWith('http')
        ? url.replace(/^http/, 'ws')
        : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}${url}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
      ws.onmessage = (ev) => {
        let e: Record<string, unknown>;
        try {
          e = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        for (const fn of listeners.current) fn(e);
        switch (e.type) {
          case 'ready': {
            const reconnecting = attempt > 0;
            attempt = 0;
            setConnected(true);
            setOnline(new Set(e.online as string[]));
            if (reconnecting) void catchUp();
            pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 25_000);
            break;
          }
          case 'message': {
            const m = e.message as ChatMessage;
            setMessages((prev) => (prev[m.conversationId] ? { ...prev, [m.conversationId]: mergeMessages(prev[m.conversationId], [m]) } : prev));
            const mine = m.senderUid === employee.uid;
            const viewing = activeRef.current === m.conversationId && document.visibilityState === 'visible';
            setConversations((prev) => {
              const exists = prev.some((c) => c.id === m.conversationId);
              if (!exists) {
                void refresh();
                return prev;
              }
              const updated = prev.map((c) =>
                c.id === m.conversationId
                  ? {
                      ...c,
                      lastMessageAt: m.createdAt,
                      unread: mine || viewing ? c.unread : c.unread + 1,
                      lastMessage: { seq: m.seq, senderName: m.senderName, kind: m.kind, preview: m.body.slice(0, 120) || '📎 مرفق' },
                    }
                  : c
              );
              return updated.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
            });
            if (!mine && wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'delivered', conversationId: m.conversationId, seq: m.seq }));
            }
            if (!mine && viewing) markRead(m.conversationId);
            if (!mine && !viewing && m.kind === 'announcement') showToast(`إعلان إداري: ${m.body.slice(0, 80)}`, 'info');
            break;
          }
          case 'message_updated': {
            const m = e.message as ChatMessage;
            setMessages((prev) => (prev[m.conversationId] ? { ...prev, [m.conversationId]: mergeMessages(prev[m.conversationId], [m]) } : prev));
            break;
          }
          case 'ack': {
            setMessages((prev) => {
              const next = { ...prev };
              for (const [cid, list] of Object.entries(prev)) {
                if (list.some((m) => m.id === e.messageId)) {
                  next[cid] = list.map((m) =>
                    m.id === e.messageId
                      ? { ...m, ackCount: Number(e.ackCount), ackedByMe: m.ackedByMe || e.uid === employee.uid }
                      : m
                  );
                }
              }
              return next;
            });
            break;
          }
          case 'read':
          case 'delivered': {
            const field = e.type === 'read' ? 'lastReadSeq' : 'lastDeliveredSeq';
            setConversations((prev) =>
              prev.map((c) =>
                c.id === e.conversationId
                  ? { ...c, members: c.members.map((mm) => (mm.uid === e.uid ? { ...mm, [field]: Math.max(mm[field], Number(e.seq)) } : mm)) }
                  : c
              )
            );
            break;
          }
          case 'typing': {
            const cid = String(e.conversationId);
            setTyping((prev) => ({
              ...prev,
              [cid]: [...(prev[cid] || []).filter((t) => t.uid !== e.uid), { uid: String(e.uid), name: String(e.name), at: Date.now() }],
            }));
            break;
          }
          case 'presence': {
            setOnline((prev) => {
              const next = new Set(prev);
              if (e.online) next.add(String(e.uid));
              else next.delete(String(e.uid));
              return next;
            });
            break;
          }
          case 'conversation':
          case 'settings':
            void refresh();
            break;
          default:
            break;
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (stopped) return;
        attempt += 1;
        // Back off up to 30 s; the LAN server may be restarting.
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
      };
    };
    connect();
    const onOnline = () => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        if (timer) clearTimeout(timer);
        connect();
      }
    };
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (pingTimer) clearInterval(pingTimer);
      window.removeEventListener('online', onOnline);
      wsRef.current?.close();
    };
  }, [employee, boot?.canUse, catchUp, refresh, markRead, showToast]);

  useEffect(() => {
    if (employee) void refresh();
    else {
      setBoot(null);
      setConversations([]);
      setMessages({});
      setReady(false);
    }
  }, [employee, refresh]);

  // Typing indicators expire after a few seconds.
  useEffect(() => {
    const t = setInterval(() => {
      setTyping((prev) => {
        const now = Date.now();
        const next: typeof prev = {};
        let changed = false;
        for (const [cid, list] of Object.entries(prev)) {
          const kept = list.filter((x) => now - x.at < 4000);
          if (kept.length !== list.length) changed = true;
          if (kept.length) next[cid] = kept;
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => clearInterval(t);
  }, []);

  const postMessage = useCallback(
    async (conversationId: string, clientId: string, msg: OutgoingMessage) => {
      try {
        const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/conversations/${conversationId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ clientId, ...msg }),
        });
        if (res.message) {
          setMessages((prev) => ({ ...prev, [conversationId]: mergeMessages(prev[conversationId] || [], [res.message]) }));
        }
      } catch (err) {
        setMessages((prev) => ({
          ...prev,
          [conversationId]: (prev[conversationId] || []).map((m) => (m.clientId === clientId && m.pending ? { ...m, pending: 'failed' } : m)),
        }));
        showToast(err instanceof Error ? err.message : 'تعذر إرسال الرسالة. ستتمكن من إعادة المحاولة.', 'error');
      }
    },
    [showToast]
  );

  const pendingPayloads = useRef(new Map<string, OutgoingMessage>());

  const send = useCallback(
    async (conversationId: string, msg: OutgoingMessage) => {
      if (!employee) return;
      const clientId = uuid();
      pendingPayloads.current.set(clientId, msg);
      const optimistic: ChatMessage = {
        id: `local-${clientId}`,
        seq: 0,
        conversationId,
        senderUid: employee.uid,
        senderName: employee.fullName,
        kind: 'text',
        body: msg.body,
        attachments: (msg.attachments || []).map((a, i) => ({
          id: `local-${i}`,
          fileName: a.fileName,
          mimeType: a.mimeType,
          size: 0,
          kind: a.mimeType.startsWith('image/') ? 'image' : a.mimeType.startsWith('audio/') ? 'audio' : 'file',
        })),
        replyToId: msg.replyToId || null,
        forwardedFromId: msg.forwardedFromId || null,
        requestId: msg.requestId || null,
        ministryId: null,
        archiveDocId: msg.archiveDocId || null,
        clientId,
        isPinned: false,
        editedAt: null,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        pending: 'sending',
      };
      setMessages((prev) => ({ ...prev, [conversationId]: [...(prev[conversationId] || []), optimistic] }));
      await postMessage(conversationId, clientId, msg);
    },
    [employee, postMessage]
  );

  // A retry reuses the same clientId, so the server stores the message only once.
  const retry = useCallback(
    async (conversationId: string, clientId: string) => {
      const payload = pendingPayloads.current.get(clientId);
      if (!payload) return;
      setMessages((prev) => ({
        ...prev,
        [conversationId]: (prev[conversationId] || []).map((m) => (m.clientId === clientId ? { ...m, pending: 'sending' } : m)),
      }));
      await postMessage(conversationId, clientId, payload);
    },
    [postMessage]
  );

  const notifyTyping = useCallback((conversationId: string) => {
    const now = Date.now();
    if (now - (lastTypingSent.current[conversationId] || 0) < 2500) return;
    lastTypingSent.current[conversationId] = now;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'typing', conversationId }));
    }
  }, []);

  const openConversation = useCallback(
    (id: string | null) => {
      setActive(id);
      if (id && !messagesRef.current[id]) void loadMessages(id).then(() => markRead(id));
      else if (id) markRead(id);
    },
    [loadMessages, markRead]
  );

  useEffect(() => { // lets the global search open a conversation found by a message search
    const h = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (typeof id === 'string') openConversation(id); };
    window.addEventListener('poms:open-conversation', h); return () => window.removeEventListener('poms:open-conversation', h);
  }, [openConversation]);

  const openDirectWith = useCallback(
    async (uid: string, opts?: { quick?: boolean }) => {
      try {
        const res = await apiRequest<{ conversation: ChatConversation }>('/api/chat/conversations/direct', {
          method: 'POST',
          body: JSON.stringify({ employeeUid: uid }),
        });
        await refresh();
        openConversation(res.conversation.id);
        if (opts?.quick) setQuickOpen(true);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'تعذر فتح المحادثة.', 'error');
      }
    },
    [refresh, openConversation, showToast]
  );

  const directoryMap = useMemo(() => new Map((boot?.directory || []).map((d) => [d.uid, d])), [boot?.directory]);
  const nameOf = useCallback((uid: string) => directoryMap.get(uid)?.fullName || 'موظف', [directoryMap]);
  const conversationTitle = useCallback(
    (c: ChatConversation) => {
      if (c.type !== 'direct') return c.title || 'مجموعة';
      const other = c.members.find((m) => m.uid !== boot?.myUid);
      return other ? nameOf(other.uid) : 'محادثة';
    },
    [boot?.myUid, nameOf]
  );

  const subscribe = useCallback((fn: (event: Record<string, unknown>) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const value: ChatContextValue = {
    ready,
    connected,
    canUse: !!boot?.canUse,
    enabled: !!boot?.enabled,
    canCreateGroups: !!boot?.canCreateGroups,
    canAnnounce: !!boot?.canAnnounce,
    myUid: boot?.myUid || employee?.uid || '',
    settings: boot?.settings || null,
    conversations,
    directory: boot?.directory || [],
    online,
    typing,
    messages,
    totalUnread: conversations.reduce((n, c) => n + c.unread, 0),
    activeConversationId,
    quickOpen,
    setQuickOpen,
    openConversation,
    openDirectWith,
    loadMessages,
    send,
    retry,
    markRead,
    notifyTyping,
    refresh,
    nameOf,
    conversationTitle,
    subscribe,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
