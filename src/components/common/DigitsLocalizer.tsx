import { useEffect } from 'react';
import { getNumerals } from '../../lib/locale';

const INDIC = '٠١٢٣٤٥٦٧٨٩';
const SKIP = 'input, textarea, select, code, pre, script, style, bdi, [dir="ltr"], [data-keep-latin], [contenteditable="true"]';

/** Only when the person chose Arabic-Indic digits: converts the digits of plain screen text (counters, tiles, tables). Numbers that must stay exact (IDs, phones, request numbers, fields) sit in LTR isolates / inputs and are left alone. */
export function DigitsLocalizer() {
  useEffect(() => {
    if (getNumerals() !== 'arab') return;
    const convert = (root: Node) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
        if (!/[0-9]/.test(n.data)) continue;
        const el = n.parentElement; if (!el || el.closest(SKIP)) continue;
        n.data = n.data.replace(/[0-9]/g, (d) => INDIC[Number(d)]);
      }
    };
    const mo = new MutationObserver((list) => { for (const m of list) { if (m.type === 'characterData') convert(m.target.parentNode ?? m.target); else m.addedNodes.forEach((a) => convert(a)); } });
    convert(document.body);
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => mo.disconnect();
  }, []);
  return null;
}
