// Clean-up of the recognised text BEFORE the user sees it (the user can still edit it, and always sees the result before anything is searched).
// Rules are deliberately conservative: they never touch words that follow a person marker (citizen / name), because a "corrected" name finds the WRONG person.
//  1. drop known recogniser hallucinations on silence/noise (subtitle credits, "thanks for watching") and an echo of the context prompt;
//  2. Arabic-Indic digits -> 0-9;
//  3. spoken numbers -> digits after a number marker ("طلب رقم تلاتة اربعة خمسة" -> "طلب رقم 345"; "مية وخمسة وعشرين" -> 125), and any run of 3+ spoken digits;
//  4. a few office words that the recogniser spells in dialect form;
//  5. institution names after وزارة / هيئة / محافظة ... snapped to the closest known ministry when the match is clearly the same name.
export interface PostResult { text: string; raw: string; changes: string[] }
const key = (s: string) => s.toLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
const AR_DIG = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

const HALLUCINATION = [/اشترك(وا)? في (ال)?قناه?/, /ترجمه? (نانسي )?قنقر/, /ترجمه? (ال)?مترجم/, /شكرا (لك|لكم|على) (المشاهده|مشاهدتكم|متابعتكم)/, /thanks? for watching/i, /subtitles? by/i, /amara\.org/i, /^\s*(مرحبا|اهلا)\s*$/];

// ------------------------------------------------------------------------------------------ spoken numbers
const UNITS: Record<string, number> = { صفر: 0, واحد: 1, واحده: 1, وحده: 1, اتنين: 2, اثنين: 2, اثنان: 2, تنين: 2, اثنتين: 2, تلاته: 3, ثلاثه: 3, تلات: 3, ثلاث: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تمنيه: 8, تمان: 8, ثمان: 8, تسعه: 9, تسع: 9 };
const TEENS: Record<string, number> = { عشره: 10, عشر: 10, حداشر: 11, احدعشر: 11, اتناشر: 12, اثناعشر: 12, طناشر: 12, تلتاشر: 13, تلاتاشر: 13, ثلاثهعشر: 13, اربعتاشر: 14, اربعهعشر: 14, خمستاشر: 15, خمسهعشر: 15, ستاشر: 16, سطاشر: 16, سبعتاشر: 17, سبعهعشر: 17, تمنتاشر: 18, تمانتاشر: 18, ثمانيهعشر: 18, تسعتاشر: 19, تسعهعشر: 19 };
const TENS: Record<string, number> = { عشرين: 20, عشرون: 20, تلاتين: 30, ثلاثين: 30, اربعين: 40, خمسين: 50, ستين: 60, سبعين: 70, تمانين: 80, ثمانين: 80, تسعين: 90 };
const HUND: Record<string, number> = { ميه: 100, مايه: 100, مئه: 100, مائه: 100, ميت: 100, ميتين: 200, مئتين: 200, مائتين: 200, تلتميه: 300, تلاتميه: 300, ثلاثمائه: 300, ثلاثميه: 300, ربعميه: 400, اربعميه: 400, اربعمائه: 400, خمسميه: 500, خمسمائه: 500, ستميه: 600, ستمائه: 600, سبعميه: 700, سبعمائه: 700, تمنميه: 800, ثمانميه: 800, ثمانمائه: 800, تسعميه: 900, تسعمائه: 900 };
const THOU: Record<string, number> = { الف: 1000, الفين: 2000, الاف: 1000, آلاف: 1000 };
const K = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [key(k), v])) as Record<string, T>;
for (const o of [UNITS, TEENS, TENS, HUND, THOU]) { const n = K(o as Record<string, number>); for (const k of Object.keys(o)) delete (o as any)[k]; Object.assign(o, n); }
const MARKER = /^(رقم|نمره|نمرتها|الرقم|رقمه|كود|ملف|طلب|الطلب|شكوي|الشكوي|خطاب|الخطاب|صادر|وارد|الصادر|الوارد|بالرقم|برقم)$/;
const isNum = (t: string) => t in UNITS || t in TEENS || t in TENS || t in HUND || t in THOU || /^\d+$/.test(t);
function strip(t: string): string { return isNum(t) ? t : t.startsWith('و') && isNum(t.slice(1)) ? t.slice(1) : t; }
/** Value of a run of number words, or null when it is not a well-formed number. Digit-by-digit speech ("واحد اتنين تلاته") gives "123". */
export function parseSpoken(words: string[]): string | null {
  const w = words.map(strip); if (!w.length || !w.every(isNum)) return null;
  if (w.length >= 2 && w.every((t) => (t in UNITS || /^\d$/.test(t)) )) return w.map((t) => (t in UNITS ? UNITS[t] : t)).join('');
  if (w.length === 1 && /^\d+$/.test(w[0])) return w[0];
  let total = 0; let cur = 0;
  for (const t of w) {
    if (t in THOU) { total += (cur || 1) * (THOU[t] >= 2000 ? THOU[t] / 1000 : 1) * 1000; cur = 0; }
    else if (t in HUND) cur += HUND[t]; else if (t in TENS) cur += TENS[t]; else if (t in TEENS) cur += TEENS[t]; else if (t in UNITS) cur += UNITS[t]; else return null;
  }
  return String(total + cur);
}
function numbers(text: string, changes: string[]): string {
  const toks = text.split(/\s+/); const out: string[] = []; let i = 0;
  while (i < toks.length) {
    const k = key(toks[i]); const afterMarker = i > 0 && MARKER.test(key(toks[i - 1]));
    if (isNum(strip(k))) { // collect the maximal run
      let j = i; while (j < toks.length && isNum(strip(key(toks[j])))) j++;
      const run = toks.slice(i, j).map(key); const allUnits = run.length >= 3 && run.every((t) => strip(t) in UNITS || /^\d$/.test(t));
      if (afterMarker || allUnits) { const v = parseSpoken(run); if (v !== null && !(run.length === 1 && /^\d+$/.test(run[0]))) { out.push(v); changes.push(`${toks.slice(i, j).join(' ')} → ${v}`); i = j; continue; } }
      out.push(...toks.slice(i, j)); i = j; continue;
    }
    out.push(toks[i]); i++;
  }
  return out.join(' ');
}

// ------------------------------------------------------------------------------------------ office words
// Only dialect spellings of OFFICE VOCABULARY. Never names. (Extend from benchmark output: tools/voice/bench.mts prints the diffs.)
const OFFICE: [RegExp, string][] = [[/(^|\s)سادر(?=\s|$)/g, '$1صادر'], [/(^|\s)الساد(ر)(?=\s|$)/g, '$1الصادر'], [/(^|\s)الوارت(?=\s|$)/g, '$1الوارد'], [/(^|\s)(ال)?شكاوه(?=\s|$)/g, '$1الشكاوى'], [/(^|\s)الارشف(?=\s|$)/g, '$1الأرشيف'], [/(^|\s)الارشيب(?=\s|$)/g, '$1الأرشيف'], [/(^|\s)وزارت(?=\s)/g, '$1وزارة']];
// Words after which a PERSON NAME follows: nothing after them is ever rewritten.
const NAME_MARKER = /^(المواطن|مواطن|المواطنه|السيد|السيده|الاستاذ|الاستاذه|الدكتور|الدكتوره|المهندس|الحاج|الحاجه|الاسم|باسم|اسمه|اسمها|مدام|مستر|الموظف|الموظفه)$/;
const INSTITUTION = /^(وزاره|وزارت|هيئه|مصلحه|محافظه|جهاز|صندوق|مجلس|مديريه|ديوان|بنك|الهيئه|المصلحه|الجهاز|المجلس)$/;
const lev = (a: string, b: string) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
function snapMinistries(text: string, ministries: string[], changes: string[]): string {
  if (!ministries.length) return text; const toks = text.split(/\s+/); const names = ministries.map((m) => ({ m, k: m.split(/\s+/).map(key) })).map(({ m, k }) => ({ m: m.split(/\s+/), k })).map(({ m, k }) => (INSTITUTION.test(k[0]) ? { m: m.slice(1), k: k.slice(1) } : { m, k })).filter((n) => n.k.length);
  for (let i = 0; i < toks.length - 1; i++) {
    if (!INSTITUTION.test(key(toks[i])) || (i > 0 && NAME_MARKER.test(key(toks[i - 1])))) continue;
    let best: { len: number; m: string[]; score: number } | null = null;
    for (const n of names) for (let len = Math.max(1, n.k.length - 1); len <= Math.min(n.k.length + 1, toks.length - i - 1); len++) {
      const heard = toks.slice(i + 1, i + 1 + len).map(key).join(' '); const want = n.k.join(' '); const d = lev(heard, want); const score = d / Math.max(heard.length, want.length);
      if (d > 0 && score <= 0.2 && (!best || score < best.score)) best = { len, m: n.m, score };
      if (d === 0 && len === n.k.length) { best = null; break; } // already exact
    }
    if (best) { const from = toks.slice(i + 1, i + 1 + best.len).join(' '); toks.splice(i + 1, best.len, ...best.m); changes.push(`${from} → ${best.m.join(' ')}`); }
  }
  return toks.join(' ');
}

/** Removes an echo of the context prompt (the recogniser sometimes repeats it on silence or noise). */
export function dropPromptEcho(text: string, prompt: string): string {
  const t = key(text).replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); if (!t) return ''; const p = key(prompt).replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ');
  return t.length >= 8 && p.includes(t) && t.split(' ').length >= 3 ? '' : text;
}
export function postProcess(raw: string, o: { ministries?: string[]; prompt?: string } = {}): PostResult {
  const changes: string[] = []; let t = raw.replace(/\s+/g, ' ').trim();
  if (HALLUCINATION.some((r) => r.test(key(t)))) { return { text: '', raw, changes: ['تجاهل نص غير مفهوم'] }; }
  if (o.prompt) { const d = dropPromptEcho(t, o.prompt); if (d !== t) return { text: '', raw, changes: ['تجاهل نص غير مفهوم'] }; }
  const a = AR_DIG(t); if (a !== t) { changes.push('أرقام عربية → 0-9'); t = a; }
  t = numbers(t, changes);
  for (const [re, to] of OFFICE) { const n = t.replace(re, to); if (n !== t) { changes.push(`تصحيح كلمة مكتبية`); t = n; } }
  t = snapMinistries(t, o.ministries ?? [], changes);
  return { text: t.replace(/\s+/g, ' ').trim(), raw, changes };
}
