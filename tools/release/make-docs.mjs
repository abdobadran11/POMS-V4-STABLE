// Turns the Arabic guides (windows/docs/guides/*.md + any extra .md given on the command line) into RTL PDFs with Google Chrome (headless).
//   node tools/release/make-docs.mjs <out-dir> [--var NAME=VALUE ...] [--md <file>=<Output name.pdf> ...]
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import os from 'node:os';
const args = process.argv.slice(2); const outDir = path.resolve(args[0]); fs.mkdirSync(outDir, { recursive: true });
const vars = {}; const extra = []; for (let i = 1; i < args.length; i++) { if (args[i] === '--var') { const [k, ...v] = args[++i].split('='); vars[k] = v.join('='); } else if (args[i] === '--md') { const [f, ...n] = args[++i].split('='); extra.push([f, n.join('=')]); } }
const guides = new URL('../../windows/docs/guides/', import.meta.url).pathname;
const NAMES = { '01': 'دليل تثبيت البرنامج.pdf', '02': 'دليل توصيل أجهزة الموظفين.pdf', '03': 'دليل تشغيل النظام من الهاتف.pdf', '04': 'دليل الوصول من خارج المكتب.pdf', '05': 'دليل التحديث من GitHub والفلاشة.pdf', '06': 'دليل تشخيص الأعطال.pdf', '07': 'المشكلات المعروفة.pdf', '08': 'قائمة فحص التجربة داخل المكتب.pdf' };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code dir="ltr">$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
function md(text) {
  const out = []; const lines = text.split('\n'); let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^#{1,3} /.test(l)) { const n = l.match(/^#+/)[0].length; out.push(`<h${n}>${inline(l.replace(/^#+ /, ''))}</h${n}>`); i++; }
    else if (/^\|.*\|$/.test(l) && /^\|[\s:|-]+\|$/.test(lines[i + 1] ?? '')) { const hdr = l.split('|').slice(1, -1); i += 2; const rows = []; while (i < lines.length && /^\|.*\|$/.test(lines[i])) { rows.push(lines[i].split('|').slice(1, -1)); i++; } out.push(`<table><thead><tr>${hdr.map((c) => `<th>${inline(c.trim())}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c.trim())}</td>`).join('')}</tr>`).join('')}</tbody></table>`); }
    else if (/^(- |\d+\. )/.test(l)) { const ord = /^\d+\./.test(l); const items = []; while (i < lines.length && /^(\s*- |\s*\d+\. )/.test(lines[i])) { items.push(lines[i].replace(/^\s*(- |\d+\. )/, '')); i++; } out.push(`<${ord ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x.replace(/^\[ \]/, '☐').replace(/^\[x\]/, '☑'))}</li>`).join('')}</${ord ? 'ol' : 'ul'}>`); }
    else if (/^> /.test(l)) { const q = []; while (i < lines.length && /^> /.test(lines[i])) { q.push(lines[i].slice(2)); i++; } out.push(`<blockquote>${inline(q.join(' '))}</blockquote>`); }
    else if (l.trim() === '') i++;
    else { const p = []; while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,3} |- |\d+\. |> |\|)/.test(lines[i])) { p.push(lines[i]); i++; } out.push(`<p>${inline(p.join(' '))}</p>`); }
  }
  return out.join('\n');
}
const CSS = `@page{size:A4;margin:18mm 16mm}body{font-family:"Noto Naskh Arabic","Noto Sans Arabic","DejaVu Sans","Segoe UI",Tahoma,sans-serif;direction:rtl;color:#0f172a;line-height:1.85;font-size:13px}
h1{color:#0f2c59;border-bottom:3px solid #c5a253;padding-bottom:6px;font-size:23px}h2{color:#0f2c59;font-size:17px;margin-top:20px}h3{color:#334155;font-size:14px}
table{border-collapse:collapse;width:100%;margin:10px 0;font-size:12px}th{background:#0f2c59;color:#fff}th,td{border:1px solid #cbd5e1;padding:5px 8px;text-align:right;vertical-align:top}tr:nth-child(even) td{background:#f8fafc}
code{background:#f1f5f9;padding:1px 5px;border-radius:4px;font-family:Consolas,"DejaVu Sans Mono",monospace;font-size:12px;direction:ltr;unicode-bidi:embed}blockquote{border-right:4px solid #c5a253;background:#fffbeb;margin:10px 0;padding:6px 12px}
ul,ol{padding-right:22px}.foot{margin-top:28px;border-top:1px solid #e2e8f0;padding-top:6px;color:#64748b;font-size:11px}`;
const chrome = ['google-chrome', 'google-chrome-stable'].find((c) => { try { execFileSync('which', [c], { stdio: 'pipe' }); return true; } catch { return false; } });
if (!chrome) { console.error('Google Chrome is required to create the PDFs'); process.exit(1); }
const sub = (t) => t.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
const jobs = fs.readdirSync(guides).filter((f) => f.endsWith('.md')).sort().map((f) => [path.join(guides, f), NAMES[f.slice(0, 2)] ?? f.replace(/\.md$/, '.pdf')]).concat(extra.map(([f, n]) => [path.resolve(f), n]));
for (const [file, name] of jobs) {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(name)}</title><style>${CSS}</style></head><body>${md(sub(fs.readFileSync(file, 'utf8')))}<div class="foot">POMS Enterprise ${vars.VERSION ?? ''} — مكتب النائب محمد كليب — تطوير وتنفيذ: عبده بدران</div></body></html>`;
  const tmp = path.join(os.tmpdir(), `poms-doc-${process.pid}-${Math.random().toString(36).slice(2)}.html`); fs.writeFileSync(tmp, html); if (process.env.POMS_DOCS_HTML) { fs.mkdirSync(process.env.POMS_DOCS_HTML, { recursive: true }); fs.copyFileSync(tmp, path.join(process.env.POMS_DOCS_HTML, name.replace(/\.pdf$/, '.html'))); }
  execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${path.join(outDir, name)}`, `file://${tmp}`], { stdio: 'pipe' }); fs.rmSync(tmp, { force: true });
  console.log(`${name}  ${(fs.statSync(path.join(outDir, name)).size / 1024).toFixed(0)} KB`);
}
