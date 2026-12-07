/**
 * Accessibility retrofit for the hand-built modals that already exist (a `fixed inset-0` dim layer + a centred panel, ~34 of them).
 * It changes NO markup flow and NO behaviour of those screens; it only adds what assistive technology and keyboard users are missing:
 *   - role="dialog", aria-modal="true" and an accessible name (the panel's first heading) on the panel,
 *   - focus moves into the dialog when it opens (onto the panel itself unless the screen already focused a control, e.g. autoFocus),
 *   - Tab / Shift+Tab stay inside the topmost dialog,
 *   - Esc presses the dialog's own close button (never closes anything that has no close control),
 *   - focus returns to the control that opened it when the dialog goes away.
 * New code should use <Modal> (native <dialog>) instead; once every screen does, this file is deleted.
 * Dim layers that are not dialogs (mobile menu backdrop, click catchers) do not match the pattern below and are left alone.
 */
const OVERLAY = /(^|\s)fixed(\s|$)/;
const DIM = /bg-(slate-900|black)\/\d+/;
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const CLOSERS = 'button[aria-label="إغلاق"],button[aria-label="إغلاق النافذة"],button[aria-label="Close"]';

const isDialogOverlay = (el: Element): el is HTMLElement => {
  if (!(el instanceof HTMLElement)) return false;
  const c = el.className; if (typeof c !== 'string') return false;
  return OVERLAY.test(c) && c.includes('inset-0') && DIM.test(c) && /justify-center/.test(c);
};
const panelOf = (overlay: HTMLElement) => overlay.firstElementChild as HTMLElement | null;
const CLOSE_TEXT = new Set(['إغلاق', 'إلغاء', 'Close', 'Cancel']);
/** The dialog's own close control: a labelled close button, a plain «إغلاق / إلغاء» button, or the X icon button that sits in the heading row. A remove-chip X elsewhere never counts. */
function findCloser(panel: HTMLElement): HTMLElement | null {
  const labelled = panel.querySelector<HTMLElement>(CLOSERS); if (labelled) return labelled;
  const byText = [...panel.querySelectorAll<HTMLElement>('button')].find((b) => CLOSE_TEXT.has((b.textContent ?? '').trim()));
  if (byText) return byText;
  // climb from the heading to the smallest enclosing header row that holds exactly one X button and no form controls (a chip's remove-X elsewhere never counts)
  let el: HTMLElement | null = panel.querySelector<HTMLElement>('h1,h2,h3,h4');
  for (let i = 0; el && el !== panel && i < 6; i++, el = el.parentElement) {
    const xs = el.querySelectorAll<HTMLElement>('button:has(svg.lucide-x)');
    if (xs.length === 1 && !el.querySelector('input,textarea,select,table,form')) return xs[0];
    if (xs.length > 1) break;
  }
  return null;
}
const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

/** Keep Tab / Shift+Tab inside `box` (wraps last → first and back). Shared by the retrofit and by the native-<dialog> components. */
export function trapTab(e: { key: string; shiftKey: boolean; preventDefault: () => void }, box: HTMLElement) {
  if (e.key !== 'Tab') return;
  const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
  if (!items.length) { e.preventDefault(); box.focus(); return; }
  const first = items[0]; const last = items[items.length - 1]; const a = document.activeElement;
  if (!box.contains(a)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  else if (e.shiftKey && (a === first || a === box)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
}

export function installModalA11y(): () => void {
  if (typeof document === 'undefined') return () => {};
  const open = new Map<HTMLElement, { opener: HTMLElement | null }>(); // overlay -> info
  let lastOutside: HTMLElement | null = null; let seq = 0; let raf = 0;
  const insideAny = (n: Node | null) => { for (const o of open.keys()) if (n && o.contains(n)) return true; return false; };
  const top = () => { let t: HTMLElement | null = null; for (const o of open.keys()) t = o; return t; };

  const onFocusIn = (e: FocusEvent) => { if (e.target instanceof HTMLElement && !insideAny(e.target)) lastOutside = e.target; };
  document.addEventListener('focusin', onFocusIn, true);

  const enhance = (overlay: HTMLElement) => {
    const panel = panelOf(overlay); if (!panel || open.has(overlay)) return;
    open.set(overlay, { opener: lastOutside });
    if (!panel.getAttribute('role')) panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    if (!panel.hasAttribute('aria-label') && !panel.hasAttribute('aria-labelledby')) {
      const h = panel.querySelector<HTMLElement>('h1,h2,h3,h4');
      if (h) { if (!h.id) h.id = `ui-dlg-${++seq}`; panel.setAttribute('aria-labelledby', h.id); } else panel.setAttribute('aria-label', 'نافذة');
    }
    if (panel.tabIndex < 0 && !panel.hasAttribute('tabindex')) panel.tabIndex = -1;
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  };
  const release = (overlay: HTMLElement) => {
    const info = open.get(overlay); if (!info) return; open.delete(overlay);
    const to = info.opener;
    // only restore when nothing else took focus meanwhile (a screen that moved focus on purpose wins)
    queueMicrotask(() => { if (to && to.isConnected && (!document.activeElement || document.activeElement === document.body)) to.focus({ preventScroll: true }); });
  };

  // No MutationObserver: watching the whole page costs time on busy screens (dashboards). Dialogs open and close because of a click, a key press or a message,
  // so the page is checked after those events (one frame later, and again shortly after for renders that land late) plus once a second while visible.
  // The check is a live class lookup for `inset-0` (very few elements), not a scan of the DOM.
  const refresh = () => {
    const hits = document.getElementsByClassName('inset-0'); const present = new Set<HTMLElement>();
    for (let i = 0; i < hits.length; i++) { const el = hits[i]; if (isDialogOverlay(el)) { present.add(el); enhance(el); } }
    for (const o of [...open.keys()]) if (!present.has(o) || !o.isConnected) release(o);
  };
  const schedule = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; refresh(); setTimeout(refresh, 150); }); };
  const EVENTS = ['click', 'keyup', 'change', 'submit'] as const;
  EVENTS.forEach((t) => document.addEventListener(t, schedule, true));
  const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 1000);
  refresh();

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') refresh(); // a dialog that appeared since the last check is handled before the key is
    const overlay = top(); if (!overlay) return; const panel = panelOf(overlay); if (!panel) return;
    if (e.key === 'Escape' && !e.defaultPrevented && panel.contains(e.target as Node | null)) {
      const closer = findCloser(panel);
      if (closer && visible(closer)) { e.preventDefault(); closer.click(); }
      return;
    }
    trapTab(e, panel);
  };
  document.addEventListener('keydown', onKey);

  return () => { clearInterval(timer); if (raf) cancelAnimationFrame(raf); EVENTS.forEach((t) => document.removeEventListener(t, schedule, true)); document.removeEventListener('keydown', onKey); document.removeEventListener('focusin', onFocusIn, true); open.clear(); };
}
