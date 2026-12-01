// Minimal streaming ZIP writer (stored, UTF-8 names, data descriptors): exports whole folders without loading them into memory.
// Limits: no ZIP64, so at most 65,535 entries and 4 GB per export.
import fs from 'node:fs';
import zlib from 'node:zlib';
import type { Writable } from 'node:stream';

const dosTime = (d: Date) => ({ t: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), d: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() });
const write = (out: Writable, b: Buffer) => new Promise<void>((res, rej) => { out.write(b, (e) => (e ? rej(e) : res())); });

export async function streamZip(out: Writable, entries: Array<{ name: string; file?: string; mtime?: Date }>) {
  if (entries.length > 65535) throw new Error('عدد العناصر أكبر من حد ZIP (65535). صدّر على دفعات.');
  const central: Buffer[] = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name + (e.file ? '' : '/'), 'utf8'); const { t, d } = dosTime(e.mtime ?? new Date());
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(t, 10); lh.writeUInt16LE(d, 12); lh.writeUInt16LE(name.length, 26);
    await write(out, Buffer.concat([lh, name])); const start = offset; offset += 30 + name.length;
    let crc = 0; let size = 0;
    if (e.file) for await (const c of fs.createReadStream(e.file)) { crc = zlib.crc32(c as Buffer, crc); size += (c as Buffer).length; offset += (c as Buffer).length; await write(out, c as Buffer); }
    if (size > 0xfffffffe) throw new Error('ملف أكبر من 4GB لا يدخل ZIP بدون ZIP64');
    const dd = Buffer.alloc(16); dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(size, 8); dd.writeUInt32LE(size, 12);
    await write(out, dd); offset += 16;
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0808, 8);
    ch.writeUInt16LE(t, 12); ch.writeUInt16LE(d, 14); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(size, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28);
    if (!e.file) ch.writeUInt32LE(0x10, 38); ch.writeUInt32LE(start, 42);
    central.push(Buffer.concat([ch, name]));
  }
  if (offset > 0xfffffffe) throw new Error('حجم التصدير أكبر من 4GB. صدّر على دفعات.');
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  await write(out, Buffer.concat([cd, end]));
}
