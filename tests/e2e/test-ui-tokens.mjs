// Design-token contrast gate (pure Node, no server): every text/background pair the components use must meet WCAG AA in BOTH themes.
// Reads src/ui/tokens.css. 4.5:1 for text, 3:1 for UI boundaries and the focus ring.
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../../src/ui/tokens.css', import.meta.url), 'utf8');
const block = (re) => { const m = re.exec(css); if (!m) throw new Error('block not found: ' + re); return Object.fromEntries([...m[1].matchAll(/--ui-([\w-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)].map((x) => [x[1], x[2]])); };
const light = block(/:root\s*\{([^}]*)\}/);
const dark = { ...light, ...block(/:root\[data-poms-theme="dark"\]\s*\{([^}]*)\}/) };
const classic = { ...light, ...block(/:root\[data-poms-skin="classic"\]\s*\{([^}]*)\}/) }; // «المظهر الكلاسيكي»: the earlier palette must stay readable too
const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

let fails = 0, total = 0;
const check = (theme, t, fg, bg, min) => { total++; const r = ratio(t[fg], t[bg]); const ok = r >= min; if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} [${theme}] ${fg} on ${bg} = ${r.toFixed(2)} (need ${min})`); };
for (const [theme, t] of [['light', light], ['dark', dark], ['classic', classic]]) {
  for (const bg of ['bg', 'surface', 'surface-2', 'raised']) check(theme, t, 'text', bg, 4.5);
  for (const bg of ['bg', 'surface', 'surface-2', 'raised']) check(theme, t, 'muted', bg, 4.5);
  check(theme, t, 'on-brand', 'brand', 4.5); check(theme, t, 'on-brand', 'brand-hover', 4.5);
  check(theme, t, 'on-accent', 'accent', 4.5);
  for (const bg of ['bg', 'surface', 'surface-2', 'gold-soft']) check(theme, t, 'gold-ink', bg, 4.5); // gold used as TEXT on light surfaces (the plain gold is only a fill / marker)
  check(theme, t, 'link', 'bg', 4.5); check(theme, t, 'link', 'surface', 4.5); check(theme, t, 'link', 'brand-soft', 4.5);
  for (const tone of ['success', 'warn', 'danger', 'info']) { check(theme, t, tone, `${tone}-soft`, 4.5); check(theme, t, tone, 'surface', 4.5); }
  check(theme, t, 'surface', 'danger', 4.5); // text on the solid danger button
  check(theme, t, 'focus', 'bg', 3); check(theme, t, 'focus', 'surface', 3);
  for (const [fg, bg] of [['side-text', 'side-bg'], ['side-muted', 'side-bg'], ['side-text', 'side-hover'], ['side-muted', 'side-hover'], ['side-gold', 'side-active'], ['side-gold', 'side-bg'], ['accent', 'side-bg']]) check(theme, t, fg, bg, 4.5); // sidebar
  check(theme, t, 'side-border', 'side-bg', 1.2);
  check(theme, t, 'border-strong', 'surface', 3); // form control boundary (WCAG 1.4.11)
}
console.log(`${total - fails}/${total} token contrast checks passed`);
process.exit(fails ? 1 : 0);
