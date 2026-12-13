// CSV hardening unit tests: formula-looking text stays text, RFC 4180 quoting, numbers untouched.
import assert from 'node:assert/strict';
import { csvCell, toCsv } from '../../src/lib/csv.ts';
let count = 0; const test = (n: string, f: () => void) => { f(); count++; console.log('PASS', n); };
test('text starting with a formula character gets a leading apostrophe', () => { for (const t of ['=1+1', '+1', '-1', '@SUM(A1)', '\tcmd', '\rx', ' =1+1']) assert.ok(csvCell(t).replace(/^"/, '').startsWith(`'`), t); });
test('ordinary Arabic text is left alone', () => { assert.equal(csvCell('محمد علي'), 'محمد علي'); assert.equal(csvCell('لا قياس'), 'لا قياس'); });
test('comma, quote and line break are quoted; quotes doubled', () => { assert.equal(csvCell('عبد الله، "المحمد"'), '"عبد الله، ""المحمد"""'); assert.equal(csvCell('a\nb'), '"a\nb"'); });
test('a formula with a comma is both neutralised and quoted', () => assert.equal(csvCell('=HYPERLINK("x","y")'), `"'=HYPERLINK(""x"",""y"")"`));
test('numbers (even negative) are written as numbers, null as empty', () => { assert.equal(csvCell(-5), '-5'); assert.equal(csvCell(null), ''); assert.equal(csvCell(NaN), ''); });
test('the file starts with a BOM and uses CRLF', () => { const f = toCsv([['a', 1], ['b', 2]]); assert.equal(f.charCodeAt(0), 0xfeff); assert.equal(f.slice(1), 'a,1\r\nb,2'); });
console.log(count + '/' + count + ' passed');
