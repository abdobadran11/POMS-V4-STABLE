import { useTheme } from '../../context/ThemeContext';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Mic, Moon, RotateCcw, Search, Square, Sun, X } from 'lucide-react';
import { Filters, Hit, Interpretation, SearchResponse, searchApi } from './searchApi';
import { Recorder, micSupport, toWav16k, type VoiceState } from './voice';
import { useAuth } from '../../context/AuthContext';
import './search.css';

const AR: Record<string, string> = { 'ا': '[اأإآٱ]', 'ي': '[يى]', 'ه': '[هة]', 'و': '[وؤ]' };
const loose = (t: string) => [...t].map((c) => (AR[c] ?? c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + '[\\u064B-\\u065F\\u0670\\u0640]*').join('');
function Mark({ text, tokens }: { text: string; tokens: string[] }) {
  const toks = tokens.filter((t) => t.length > 1); if (!toks.length) return <>{text}</>;
  const re = new RegExp(`(${toks.map(loose).join('|')})`, 'giu'); return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <React.Fragment key={i}>{p}</React.Fragment>))}</>;
}
export interface OpenRef { section: string; [k: string]: unknown }

export function GlobalSearch({ onOpen }: { onOpen: (ref: OpenRef) => void }) {
  const [text, setText] = useState(''); const [open, setOpen] = useState(false); const [mobile, setMobile] = useState(false);
  const [res, setRes] = useState<SearchResponse | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [intent, setIntent] = useState<Interpretation | null>(null); const [full, setFull] = useState(false); const [more, setMore] = useState<Record<string, Hit[]>>({});
  const { dark, toggle: toggleDark } = useTheme();
  const [voice, setVoice] = useState<{ enabled: boolean; available: boolean; maxSeconds: number; reason?: string | null } | null>(null); const [fix, setFix] = useState(false); const { hasPermission } = useAuth();
  const [vs, setVs] = useState<VoiceState>('idle'); const [secs, setSecs] = useState(0); const [verr, setVerr] = useState(''); const [review, setReview] = useState(false); const [notes, setNotes] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null); const abort = useRef<AbortController | null>(null); const rec = useRef(new Recorder()); const tick = useRef<number | null>(null); const lastQuery = useRef<{ q: string; sources?: string[]; filters?: Filters; browse?: boolean } | null>(null);
  const mic = useMemo(() => micSupport(), []); const submitting = useRef(false); // an Enter-submitted search must not be overwritten by a late live suggestion
  const loadVoice = useCallback(() => searchApi.voiceStatus().then((v) => { setVoice(v); return v; }).catch(() => { const v = { enabled: false, available: false, maxSeconds: 20, reason: 'unreachable' }; setVoice(v); return v; }), []);
  useEffect(() => { void loadVoice(); const r = rec.current; return () => r.cancel(); }, []);
  useEffect(() => { if (open && mobile) input.current?.focus(); }, [open, mobile]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); setMobile(window.innerWidth < 768); input.current?.focus(); /* the field already exists on a desktop layout: focus it NOW, not after a timer (a slow machine used to miss the 30 ms window); the phone overlay is focused by the effect below once it is rendered */ } if (e.key === 'Escape') { setOpen(false); setMobile(false); stopTimer(); rec.current.cancel(); setVs('idle'); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  const stopTimer = () => { if (tick.current) window.clearInterval(tick.current); tick.current = null; };

  // live suggestions: debounced, and the previous request is aborted as soon as a new one starts
  useEffect(() => {
    if (full || vs !== 'idle') return; const q = text.trim(); setIntent(null);
    if (q.length < 2) { abort.current?.abort(); setRes(null); setBusy(false); return; }
    const t = window.setTimeout(() => { if (submitting.current) return; abort.current?.abort(); const c = new AbortController(); abort.current = c; setBusy(true); setErr('');
      searchApi.suggest(q, c.signal).then((r) => { setRes(r); setBusy(false); }).catch((e) => { if (e?.name !== 'AbortError') { setErr(e instanceof Error ? e.message : 'تعذر البحث'); setBusy(false); } }); }, 180);
    return () => window.clearTimeout(t);
  }, [text, full, vs]);

  const runFull = useCallback(async (q: string, sources?: string[], filters?: Filters, browse = false) => {
    abort.current?.abort(); const c = new AbortController(); abort.current = c; setBusy(true); setErr(''); setFull(true); setMore({}); lastQuery.current = { q, sources, filters, browse };
    try { setRes(await searchApi.search({ q, sources, filters, limit: 10, browse }, c.signal)); } catch (e) { if ((e as Error)?.name !== 'AbortError') setErr(e instanceof Error ? e.message : 'تعذر البحث'); } finally { setBusy(false); }
  }, []);
  const loadMore = async (name: string, shown: number) => { const l = lastQuery.current; if (!l) return; try { const r = await searchApi.search({ ...l, sources: [name], limit: 10, offset: shown }); setMore((m) => ({ ...m, [name]: [...(m[name] ?? []), ...(r.sections[name]?.hits ?? [])] })); } catch { /* keep what we have */ } };
  /** Enter / "search": the text goes through the local command parser (searching, viewing, navigating, filtering only). */
  const submit = async (t = text) => {
    const q = t.trim(); if (!q) return; submitting.current = true; setBusy(true); setErr('');
    try {
      const it = await searchApi.interpret(q); setIntent(it);
      if (it.kind === 'refused') { setRes(null); setFull(false); setBusy(false); return; }
      if (it.kind === 'navigate') { onOpen({ section: it.navigate! }); close(); return; }
      await runFull(it.q, it.sources, it.filters, !it.q);
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذر تنفيذ الأمر'); setBusy(false); } finally { submitting.current = false; }
  };
  const close = () => { setOpen(false); setMobile(false); setFull(false); setRes(null); setIntent(null); setReview(false); setText(''); abort.current?.abort(); };

  // voice
  const startVoice = async () => {
    setVerr(''); setReview(false); setOpen(true); // the panel must be visible to show recording state or an error
    try { await rec.current.start(voice?.maxSeconds ?? 20, () => void finishVoice()); setVs('recording'); setSecs(0); stopTimer(); tick.current = window.setInterval(() => setSecs((s) => s + 1), 1000); setOpen(true); }
    catch (e) { setVerr((e as DOMException)?.name === 'NotAllowedError' ? 'تم رفض إذن الميكروفون. اسمح به من إعدادات Chrome أو اكتب بحثك.' : 'تعذر تشغيل الميكروفون. اكتب بحثك.'); }
  };
  const cancelVoice = () => { stopTimer(); rec.current.cancel(); setVs('idle'); };
  const finishVoice = async () => {
    stopTimer(); setVs('processing');
    try { const blob = await rec.current.stop(); const wav = await toWav16k(blob); const r = await searchApi.transcribe(wav); setText(r.text); setNotes(r.changes ?? []); setReview(true); setVerr(r.text ? '' : 'لم أسمع كلاماً واضحاً. أعد المحاولة أو اكتب بحثك.'); }
    catch (e) { setVerr(e instanceof Error ? e.message : 'تعذر التعرف على الصوت'); } finally { setVs('idle'); window.setTimeout(() => input.current?.focus(), 30); }
  };
  const reasonText = (v: typeof voice, m = mic): string | null => !m.ok ? `${m.reason}. افتح البرنامج من رابط https:// (انظر الإعدادات ← الشبكة المحلية) أو من نفس الجهاز عبر localhost.` : !v ? 'جارٍ التحقق من البحث الصوتي…' : v.reason === 'unreachable' ? 'تعذر الاتصال بخدمة الصوت على الخادم. تأكد من الاتصال ثم أعد الفحص.' : !v.enabled ? 'البحث الصوتي متوقف من الإدارة.' : v.reason === 'engine-missing' || !v.available && v.reason !== 'model-missing' ? 'محرك التعرف على الصوت (whisper.cpp) غير مثبت على الخادم.' : v.reason === 'model-missing' ? 'لا يوجد نموذج صوتي في مجلد النماذج على الخادم.' : null;
  const voiceBlockedReason = reasonText(voice); const canFix = hasPermission('settings.manage');
  /** The microphone button is never dead: when voice cannot start it shows the exact Arabic reason (after re-checking the server) and where to fix it. */
  const onMic = async () => {
    if (vs === 'recording') return void finishVoice();
    const v = voice?.enabled && voice.available ? voice : await loadVoice(); const why = reasonText(v);
    if (why) { setReview(false); setOpen(true); setFix(true); setVerr(`${why}${canFix || !v || v.reason === 'unreachable' ? '' : ' اطلب من مسؤول النظام تفعيله.'}`); return; }
    setFix(false); void startVoice();
  };
  const sections = res ? Object.entries(res.sections) : [];
  const panelOpen = open && (text.trim().length > 0 || vs !== 'idle' || verr || review || intent);

  const panel = (
    <div className={`gs-panel ${dark ? 'gs-dark' : ''}`} role="dialog" aria-label="نتائج البحث" onMouseDown={(e) => e.preventDefault()}>
      <div className="gs-head"><span className="gs-muted">Ctrl+K</span><button type="button" className="gs-icon" aria-label="الوضع الليلي" aria-pressed={dark} onClick={toggleDark}>{dark ? <Sun size={14} /> : <Moon size={14} />}</button>{mobile && <button type="button" className="gs-icon" aria-label="إغلاق" onClick={close}><X size={14} /></button>}</div>
      {vs === 'recording' && <div className="gs-voice" role="status"><span className="gs-pulse" /> <b>جارٍ التسجيل… {secs} ث</b><span className="gs-muted"> (الحد {voice?.maxSeconds ?? 20} ث)</span>
        <button type="button" className="gs-btn gs-primary" onClick={() => void finishVoice()}><Square size={13} />إيقاف وتحويل لنص</button><button type="button" className="gs-btn" onClick={cancelVoice}>إلغاء</button></div>}
      {vs === 'processing' && <div className="gs-voice" role="status"><Loader2 className="gs-spin" size={16} /> جارٍ تحويل الصوت إلى نص على الخادم المحلي…</div>}
      {review && vs === 'idle' && <div className="gs-voice">راجع النص وعدّله إن لزم ثم اضغط بحث:{notes.length > 0 && <span className="gs-muted" data-testid="gs-notes" title={notes.join(' · ')}> (تم تعديل تلقائي: {notes.length} — مرّر للتفاصيل)</span>} <button type="button" className="gs-btn gs-primary" onClick={() => { setReview(false); void submit(); }}><Check size={13} />بحث</button><button type="button" className="gs-btn" onClick={() => { setReview(false); void startVoice(); }}><RotateCcw size={13} />إعادة التسجيل</button></div>}
      {verr && <div className="gs-err" role="alert" data-testid="gs-verr">{verr}{fix && <span className="gs-fix">{canFix && <button type="button" className="gs-btn gs-primary" data-testid="gs-voice-settings" onClick={() => { setOpen(false); setVerr(''); setFix(false); onOpen({ section: 'settings' }); }}>الانتقال إلى إعدادات الصوت</button>}<button type="button" className="gs-btn" onClick={() => { setVerr(''); setFix(false); void loadVoice(); }}>إعادة الفحص</button></span>}</div>}
      {intent?.kind === 'refused' && <div className="gs-err" role="alert">{intent.refusal}</div>}
      {intent && intent.kind === 'search' && intent.explain.length > 0 && <div className="gs-intent">فهمت: {intent.label}</div>}
      {err && <div className="gs-err">{err}</div>}
      {busy && <div className="gs-muted gs-pad"><Loader2 className="gs-spin" size={14} /> جارٍ البحث…</div>}
      {!busy && res && sections.length === 0 && !err && <div className="gs-muted gs-pad">لا توجد نتائج مطابقة.</div>}
      {sections.map(([name, s]) => {
        const hits = [...s.hits, ...(more[name] ?? [])]; const shown = full ? hits : hits.slice(0, 3);
        return (
          <div key={name} className="gs-sec" data-section={name}>
            <div className="gs-sec-h"><b>{s.label}</b><span className="gs-count">{s.total}{s.capped ? '+' : ''}</span></div>
            {shown.map((h) => (
              <button key={`${h.source}:${h.id}`} type="button" className="gs-hit" data-testid="gs-hit" onClick={() => { onOpen(h.ref as OpenRef); close(); }}>
                <span className="gs-title"><Mark text={h.title} tokens={res!.tokens} />{h.fuzzy && <i className="gs-chip">تقريبي</i>}{h.where && <i className="gs-chip">{h.where.label}</i>}</span>
                {h.subtitle && <span className="gs-sub">{h.subtitle}</span>}
                {h.snippet && <span className="gs-snip" dir="auto"><Mark text={h.snippet} tokens={res!.tokens} /></span>}
              </button>))}
            {full && s.total > hits.length && <button type="button" className="gs-more" onClick={() => void loadMore(name, hits.length)}>عرض المزيد ({s.total - hits.length}{s.capped ? '+' : ''})</button>}
            {!full && s.total > 3 && <button type="button" className="gs-more" onClick={() => void runFull(text.trim() || res!.query, [name], undefined)}>عرض كل نتائج {s.label} ({s.total}{s.capped ? '+' : ''})</button>}
          </div>); })}
      {res && !full && sections.length > 0 && <button type="button" className="gs-more gs-all" onClick={() => void submit()}>عرض كل النتائج مقسمة حسب القسم ↵</button>}
    </div>
  );
  const field = (
    <div className={`gs-field ${dark ? 'gs-dark' : ''}`}>
      <Search size={15} className="gs-ico" />
      <input ref={input} type="text" role="combobox" aria-label="بحث شامل" aria-expanded={!!panelOpen} value={text} placeholder="بحث شامل… اكتب أو قل «هات طلبات وزارة الصحة»  (Ctrl+K)" autoComplete="off" dir="auto"
        onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setFull(false); setOpen(true); setReview(false); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }} />
      {text && <button type="button" className="gs-icon" aria-label="مسح" onClick={() => { setText(''); setRes(null); setFull(false); setIntent(null); input.current?.focus(); }}><X size={14} /></button>}
      <button type="button" className={`gs-mic ${vs === 'recording' ? 'on' : ''} ${voiceBlockedReason ? 'gs-off' : ''}`} aria-label="بحث صوتي" title={voiceBlockedReason ?? 'بحث صوتي (يعمل محلياً)'} data-unavailable={voiceBlockedReason ? 'true' : undefined} disabled={vs === 'processing'} data-testid="gs-mic"
        onClick={() => void onMic()}>{vs === 'processing' ? <Loader2 className="gs-spin" size={16} /> : <Mic size={16} />}</button>
    </div>
  );
  return (
    <>
      <div className="gs-root hidden md:block">{field}{panelOpen && panel}{open && <div className="gs-backdrop" onMouseDown={() => setOpen(false)} />}</div>
      <button type="button" className="gs-mobile-btn md:hidden" aria-label="فتح البحث الشامل" onClick={() => { setMobile(true); setOpen(true); window.setTimeout(() => input.current?.focus(), 50); }}><Search size={16} /></button>
      {mobile && <div className={`gs-overlay ${dark ? 'gs-dark' : ''}`}><div className="gs-overlay-in">{field}<div className="gs-overlay-body">{panel}</div></div></div>}
    </>
  );
}
