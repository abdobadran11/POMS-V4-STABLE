// Automated accessibility checks run inside the page (no third-party scanner: the rules below are the subset we can verify mechanically).
// They do NOT replace a screen-reader pass: reading order, announcements, and whether a name is *meaningful* need a person (see docs/ui/27-PHASE7-POLISH-REPORT.md §5).

/** Rules on the current DOM. Returns [{ rule, where, detail }]; empty = clean. */
export function a11yScan(page) {
  return page.evaluate(() => {
    const out = []; const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden],[inert]'); };
    const where = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
    const text = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const byId = (id) => document.getElementById(id);
    const labelledby = (el) => (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((i) => byId(i)?.textContent ?? '').join(' ').trim();
    const nameOf = (el) => {
      const lb = labelledby(el); if (lb) return lb;
      const al = el.getAttribute('aria-label')?.trim(); if (al) return al;
      if (el.labels?.length) { const t = [...el.labels].map(text).join(' ').trim(); if (t) return t; }
      if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type) && el.value) return el.value;
      const t = text(el); if (t) return t;
      const img = el.querySelector('img[alt]'); if (img?.alt.trim()) return img.alt.trim();
      const st = el.querySelector('svg title'); if (st?.textContent.trim()) return st.textContent.trim();
      return el.getAttribute('title')?.trim() ?? '';
    };
    // 1 — controls need an accessible name
    for (const el of document.querySelectorAll('button, a[href], [role=button], [role=tab], [role=menuitem], [role=link], [role=checkbox], [role=switch], [role=option], summary')) if (vis(el) && !nameOf(el)) out.push({ rule: 'control-name', where: where(el), detail: 'no accessible name' });
    // 2 — form fields need a label (placeholder alone is not a label)
    for (const el of document.querySelectorAll('input, select, textarea')) {
      if (!vis(el) || ['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type)) continue;
      if (!nameOf(el).replace(el.placeholder || '\u0000', '').trim() && !(el.getAttribute('aria-label') || labelledby(el) || el.labels?.length)) out.push({ rule: 'field-label', where: where(el), detail: `type=${el.type} placeholder=${el.placeholder ?? ''}` });
    }
    // 3 — images carry alt (empty alt = decorative is fine)
    for (const el of document.querySelectorAll('img')) if (vis(el) && !el.hasAttribute('alt')) out.push({ rule: 'img-alt', where: where(el), detail: el.getAttribute('src')?.slice(0, 60) ?? '' });
    // 4 — ids are unique and ARIA references resolve
    const seen = new Map(); for (const el of document.querySelectorAll('[id]')) seen.set(el.id, (seen.get(el.id) ?? 0) + 1);
    for (const [id, n] of seen) if (n > 1) out.push({ rule: 'duplicate-id', where: `#${id}`, detail: `${n} elements` });
    for (const el of document.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls]')) if (vis(el)) for (const a of ['aria-labelledby', 'aria-describedby', 'aria-controls']) for (const id of (el.getAttribute(a) ?? '').split(/\s+/).filter(Boolean)) if (!byId(id)) out.push({ rule: 'aria-ref', where: where(el), detail: `${a}="${id}" has no target` });
    // 5 — document language/direction and a single main landmark
    if (document.documentElement.lang !== 'ar') out.push({ rule: 'html-lang', where: 'html', detail: `lang="${document.documentElement.lang}"` });
    if (getComputedStyle(document.documentElement).direction !== 'rtl') out.push({ rule: 'html-dir', where: 'html', detail: 'not rtl' });
    const mains = [...document.querySelectorAll('main, [role=main]')].filter(vis); if (mains.length !== 1) out.push({ rule: 'main-landmark', where: 'document', detail: `${mains.length} main landmarks` });
    // 6 — open dialogs are named
    for (const el of document.querySelectorAll('dialog[open], [role=dialog]')) if (vis(el) && !nameOf(el)) out.push({ rule: 'dialog-name', where: where(el), detail: 'dialog without a name' });
    // 7 — never a positive tabindex
    for (const el of document.querySelectorAll('[tabindex]')) if (Number(el.getAttribute('tabindex')) > 0) out.push({ rule: 'tabindex', where: where(el), detail: `tabindex=${el.getAttribute('tabindex')}` });
    // 8 — data tables: header cells exist and the table has a name
    for (const t of document.querySelectorAll('table')) {
      if (!vis(t)) continue;
      if (!t.querySelector('th')) out.push({ rule: 'table-headers', where: where(t), detail: 'no <th>' });
      if (!(t.getAttribute('aria-label') || t.getAttribute('aria-labelledby') || t.querySelector('caption') || t.closest('[aria-label],[aria-labelledby]'))) out.push({ rule: 'table-name', where: where(t), detail: 'table has no name' });
    }
    // 9 — interactive roles are not nested inside each other (a button inside a button swallows clicks and confuses screen readers)
    for (const el of document.querySelectorAll('button, a[href]')) if (vis(el) && el.parentElement?.closest('button, a[href]')) out.push({ rule: 'nested-interactive', where: where(el), detail: `inside ${where(el.parentElement.closest('button, a[href]'))}` });
    // 10 — aria-hidden content must not hold focusable controls
    for (const el of document.querySelectorAll('[aria-hidden=true] button, [aria-hidden=true] a[href], [aria-hidden=true] input, [aria-hidden=true] select, [aria-hidden=true] textarea')) if (el.tabIndex >= 0 && !el.disabled && vis(el)) out.push({ rule: 'aria-hidden-focusable', where: where(el), detail: 'focusable inside aria-hidden' });
    // 11 — heading levels never jump down by more than one
    let prev = 0; for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')) { if (!vis(h)) continue; const lv = Number(h.tagName[1] || h.getAttribute('aria-level') || 0); if (prev && lv > prev + 1) out.push({ rule: 'heading-order', where: where(h), detail: `h${prev} → h${lv}` }); prev = lv; }
    return out;
  });
}

/** Every visible interactive element smaller than `min` px in either direction (inline text links, sr-only, and checkboxes/radios inside a big-enough label are exempt). */
export function touchTargets(page, min = 44) {
  return page.evaluate((min) => {
    const sel = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=option], [role=link]';
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      const cs = getComputedStyle(el); let r = el.getBoundingClientRect();
      if (cs.visibility === 'hidden' || cs.display === 'none' || el.closest('[hidden],[inert]') || r.width <= 1 || r.height <= 1) continue;
      if (el.matches('a[href]') && cs.display === 'inline' && el.closest('p, li, td, span, div') && el.parentElement && getComputedStyle(el.parentElement).display !== 'flex') continue; // inline link inside running text (WCAG 2.5.8 exception)
      if (el.matches('input[type=checkbox],input[type=radio]')) { const lb = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null); if (lb) { const lr = lb.getBoundingClientRect(); if (lr.width >= min && lr.height >= min) continue; r = lr; } }
      if (el.matches('input[type=file]') && cs.opacity === '0') continue;
      if (r.bottom < 0 || r.top > innerHeight * 3) continue;
      if (r.width + 0.5 < min || r.height + 0.5 < min) {
        const inTable = !!el.closest('td, th, [role=cell], [role=gridcell]');
        out.push({ tag: el.tagName.toLowerCase(), name: ((el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim()).slice(0, 30), w: Math.round(r.width), h: Math.round(r.height), inTable, cls: (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter((c) => !/^(ui-focus|ui-motion)$/.test(c)).slice(0, 4).join(' ') });
      }
    }
    return out;
  }, min);
}

/** Press Tab up to `max` times and describe what happened: distinct stops, whether focus ever got stuck, and whether each stop shows a visible indicator. */
export async function tabWalk(page, max = 60) {
  const stops = []; let stuck = 0; let last = '';
  await page.evaluate(() => { document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); });
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body) return { id: 'body', visible: true, ring: true, name: '', segments: 1 };
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== 'none' && cs.boxShadow !== '') || el.matches('input,textarea,select') || !!el.closest('[data-has-focus-style]');
      return { id: `${el.tagName}#${el.id}|${el.getAttribute('data-testid') ?? ''}|${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}|${Math.round(r.x)},${Math.round(r.y)}`, visible: r.width > 0 && r.height > 0, ring, name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30), tag: el.tagName.toLowerCase(), segments: el.matches('input[type=date],input[type=time],input[type=month],input[type=week],input[type=datetime-local]') ? 5 : 1 };
    });
    if (s.id === last) { if (++stuck >= s.segments + 1) break; } else stuck = 0; last = s.id; stops.push(s); // a date field keeps focus while Tab walks its day/month/year segments: that is not a trap
    if (s.id === 'body' && stops.length > 3) break; // wrapped around to the browser UI
  }
  return { stops, stuck: stuck >= 2 && stops[stops.length - 1].segments === 1 || stuck >= 6, distinct: new Set(stops.map((s) => s.id)).size, noRing: stops.filter((s) => !s.ring), offscreen: stops.filter((s) => !s.visible) };
}

/** Controls whose own content spills out of them (a label squeezed by a neighbour, text cut or overlapping): scrollWidth beyond clientWidth on buttons, tabs, links and fields. */
export function squeezed(page) {
  return page.evaluate(() => [...document.querySelectorAll('button, [role=tab], a[href], summary, select')].filter((el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width <= 1 || r.height <= 1 || cs.visibility === 'hidden' || el.closest('[hidden],[inert]') || cs.overflow !== 'visible' || cs.textOverflow === 'ellipsis') return false;
    if ([...el.querySelectorAll('*')].some((d) => getComputedStyle(d).position === 'absolute')) return false; // a badge that is meant to stick out (the unread counter) is not a squeezed label
    return el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && !el.matches('select');
  }).map((el) => ({ tag: el.tagName.toLowerCase(), name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), w: el.clientWidth, sw: el.scrollWidth })));
}
