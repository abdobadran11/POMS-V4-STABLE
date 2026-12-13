// تحليل JSON صارم: يرفض المفاتيح المكررة في أي مستوى (بعد فك ترميز الهروب: "a" و"a" مكرر)
// قبل أي تحقق أو تطبيع. JSON.parse القياسي يقبل التكرار ويأخذ الأخير، وهذا يفتح باب اختلاف التفسير بين الأطراف.
// الخطوات: (1) JSON.parse للتأكد من صحة الصياغة، (2) مسح نصّي مستقل لاكتشاف التكرار. أي فشل يرفع Error برمز DUPLICATE_KEY.
export class DuplicateKeyError extends Error {
  constructor(key) { super('مفتاح JSON مكرر'); this.code = 'DUPLICATE_KEY'; this.key = key; }
}

function scanForDuplicateKeys(text) {
  const stack = []; // لكل كائن مفتوح: { keys:Set, expectKey:boolean }
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 0x22) { // "
      let j = i + 1;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 0x5c) j += 2; else if (d === 0x22) break; else j++;
      }
      const top = stack[stack.length - 1];
      if (top && top.obj && top.expectKey) {
        const key = JSON.parse(text.slice(i, j + 1));
        if (top.keys.has(key)) throw new DuplicateKeyError(key);
        top.keys.add(key);
        top.expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (c === 0x7b) stack.push({ obj: true, keys: new Set(), expectKey: true });
    else if (c === 0x5b) stack.push({ obj: false });
    else if (c === 0x7d || c === 0x5d) stack.pop();
    else if (c === 0x2c) { const top = stack[stack.length - 1]; if (top && top.obj) top.expectKey = true; }
    i++;
  }
}

/** يرفع SyntaxError لصياغة خاطئة أو DuplicateKeyError لمفتاح مكرر. */
export function parseStrict(text) {
  const v = JSON.parse(text);
  scanForDuplicateKeys(text);
  return v;
}
