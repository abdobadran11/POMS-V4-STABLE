// JSON.parse accepts duplicate keys (last wins), which lets two parties read the same text differently. The consumer refuses duplicates at every level; so does the publisher for what it ingests (enrolment requests).
export class DuplicateKeyError extends Error { constructor(public key: string) { super('duplicate JSON key'); } }
function scan(text: string) {
  const stack: ({ obj: true; keys: Set<string>; expectKey: boolean } | { obj: false })[] = [];
  const n = text.length; let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 0x22) {
      let j = i + 1;
      while (j < n) { const d = text.charCodeAt(j); if (d === 0x5c) j += 2; else if (d === 0x22) break; else j++; }
      const top = stack[stack.length - 1];
      if (top && top.obj && top.expectKey) { const key = JSON.parse(text.slice(i, j + 1)) as string; if (top.keys.has(key)) throw new DuplicateKeyError(key); top.keys.add(key); top.expectKey = false; }
      i = j + 1; continue;
    }
    if (c === 0x7b) stack.push({ obj: true, keys: new Set(), expectKey: true });
    else if (c === 0x5b) stack.push({ obj: false });
    else if (c === 0x7d || c === 0x5d) stack.pop();
    else if (c === 0x2c) { const top = stack[stack.length - 1]; if (top && top.obj) top.expectKey = true; }
    i++;
  }
}
export function parseStrict(text: string): unknown { const v = JSON.parse(text); scan(text); return v; }
