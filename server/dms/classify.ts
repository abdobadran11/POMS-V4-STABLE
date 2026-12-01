// Local, rule-based document analysis: title, type, ministry, date, issue number, keywords, confidentiality, related request/citizen and a
// short extractive summary. No model download, no external service: citizen data never leaves the machine.
import { normalizeArabic, q } from './store.ts';

const TYPES: [string, string[]][] = [
  ['خطاب رسمي', ['خطاب', 'كتاب رسمي', 'السيد الاستاذ', 'تحيه طيبه وبعد', 'تحية طيبة']], ['طلب', ['طلب', 'التماس', 'نرجو التكرم', 'يرجي التكرم']],
  ['شكوى', ['شكوي', 'تظلم', 'اتقدم بشكوي']], ['تقرير', ['تقرير', 'نتائج', 'ملخص تنفيذي']], ['قرار', ['قرار رقم', 'قرر', 'يصدر القرار']],
  ['محضر', ['محضر', 'اجتماع رقم', 'الحضور']], ['مذكرة', ['مذكره', 'مذكرة داخليه']], ['عقد', ['عقد', 'الطرف الاول', 'الطرف الثاني']],
  ['تزكية', ['تزكيه', 'توصيه', 'يزكي', 'نزكي']], ['فاتورة', ['فاتوره', 'اجمالي المبلغ']], ['بيان', ['بيان صحفي', 'بيان']],
];
const STOP = new Set(normalizeArabic('في من علي الي الى عن مع هذا هذه ذلك التي الذي الذين ان انه كان كانت تم يتم او ثم قد لا ما هو هي كل بعد قبل بين عند حتي لقد وقد كما لدي لدى فقط جدا هناك انا نحن حيث اذا اذ ايضا غير الا بعض').split(' '));
const ARDIG = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));

export interface Suggestion {
  title: string; docType: string; ministryId: string | null; ministryName: string; docDate: string | null; issueNo: string; keywords: string[];
  category: string; confidentiality: number; requestId: string | null; requestNumber: string | null; citizenId: string | null; citizenName: string | null; summary: string; reasons: string[];
}
export async function analyze(fileName: string, fullText: string): Promise<{ s: Suggestion; confidence: number }> {
  const text = fullText.slice(0, 20000);
  const norm = normalizeArabic(text);
  const reasons: string[] = [];
  const lines = text.split(/\n+/).map((l) => l.trim()).filter((l) => l.length > 3);
  const title = (lines.find((l) => l.length <= 120) ?? fileName.replace(/\.[^.]+$/, '')).slice(0, 120);

  let docType = ''; let best = 0;
  for (const [t, keys] of TYPES) { const sc = keys.reduce((n, k) => n + (norm.includes(normalizeArabic(k)) ? 1 : 0), 0); if (sc > best) { best = sc; docType = t; } }
  if (docType) reasons.push(`النوع: ${docType}`);

  let ministryId: string | null = null; let ministryName = ''; let mBest = 0;
  for (const m of await q<{ id: string; name: string }>('SELECT id, name FROM ministries')) {
    const n = normalizeArabic(m.name).replace(/^(وزاره|هيئه|محافظه)\s+/, '');
    if (n.length < 4) continue;
    const hits = norm.split(n).length - 1;
    if (hits > mBest) { mBest = hits; ministryId = m.id; ministryName = m.name; }
  }
  if (ministryId) reasons.push(`الجهة: ${ministryName}`);

  let docDate: string | null = null;
  const dm = ARDIG(text).match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/) ?? ARDIG(text).match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (dm) {
    const [y, m, d] = dm[1].length === 4 ? [dm[1], dm[2], dm[3]] : [dm[3], dm[2], dm[1]];
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (!Number.isNaN(Date.parse(iso)) && Number(m) <= 12 && Number(d) <= 31) docDate = iso;
  }
  const im = ARDIG(text).match(/(?:رقم\s*(?:ال)?(?:صادر|وارد)|(?:صادر|وارد)\s*رقم|الرقم|رقم)\s*[:：]?\s*([A-Za-z0-9؀-ۿ]{1,12}(?:[/\\-]\s?\d{1,6}){0,2})/);
  const issueNo = im ? im[1].trim() : '';

  const freq = new Map<string, number>();
  for (const w of norm.split(/[^\p{L}\p{N}]+/u)) if (w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const keywords = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, 6).map(([w]) => w);

  const w = (x: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${x})(?![\\p{L}\\p{N}])`, 'u');
  const conf = w('سري للغايه|سري جدا|top secret').test(norm) ? 3 : w('سري|سريه|confidential').test(norm) ? 2 : w('خاص|محدود التداول|للاستخدام الداخلي').test(norm) ? 1 : 0;
  if (conf) reasons.push(`درجة السرية المقترحة: ${conf}`);

  // Only exact, reliable matches are proposed as links.
  let requestId: string | null = null; let requestNumber: string | null = null; let citizenId: string | null = null; let citizenName: string | null = null;
  const rn = text.match(/\b([A-Za-z]{2,5}-?\d{4}-?\d{3,8}|REQ[-_]?\w{3,})\b/);
  if (rn) { const r = (await q<{ id: string; request_number: string }>('SELECT id, request_number FROM requests WHERE request_number = $1 LIMIT 1', [rn[1]]))[0]; if (r) { requestId = r.id; requestNumber = r.request_number; reasons.push(`مرتبط بالطلب ${r.request_number}`); } }
  const nid = ARDIG(text).match(/\b\d{14}\b/);
  if (nid) { const c = (await q<{ id: string; full_name: string }>('SELECT id, full_name FROM citizens WHERE national_id = $1 LIMIT 1', [nid[0]]))[0]; if (c) { citizenId = c.id; citizenName = c.full_name; reasons.push('مطابقة الرقم القومي لمواطن'); } }

  const sentences = text.replace(/\s+/g, ' ').split(/(?<=[.!؟?۔\n])\s+/).filter((x) => x.length > 25 && x.length < 400);
  const kw = new Set(keywords);
  const scored = sentences.map((x, i) => ({ x, i, sc: normalizeArabic(x).split(/[^\p{L}\p{N}]+/u).filter((w) => kw.has(w)).length / Math.sqrt(x.length) }));
  const summary = scored.sort((a, b) => b.sc - a.sc).slice(0, 3).sort((a, b) => a.i - b.i).map((s) => s.x).join(' ').slice(0, 700);

  const signals = [docType, ministryId, docDate, issueNo, keywords.length >= 3, summary].filter(Boolean).length;
  return { s: { title, docType, ministryId, ministryName, docDate, issueNo, keywords, category: docType, confidentiality: conf, requestId, requestNumber, citizenId, citizenName, summary, reasons }, confidence: Math.round((signals / 6) * 100) / 100 };
}
