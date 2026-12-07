// Static compression middleware (server/staticCompress.ts) on a throwaway dist folder: Brotli/gzip/identity, round trip, caching headers, 304, HEAD, path traversal, fall-through.
// run: npx tsx tests/e2e/test-static-compress.mts
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { compressedStatic, compressJsonResponses } from '../../server/staticCompress.ts';

const results: boolean[] = [];
const check = (name: string, ok: boolean, detail: unknown = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-dist-'));
fs.mkdirSync(path.join(dir, 'assets'));
const js = 'export const x = "' + 'abcdefghij'.repeat(5000) + '";\n';
fs.writeFileSync(path.join(dir, 'assets', 'app-ABC123.js'), js);
fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>t</title>' + '<p>مرحبا</p>'.repeat(200));
fs.writeFileSync(path.join(dir, 'tiny.js'), 'a=1');
fs.writeFileSync(path.join(dir, 'photo.jpg'), Buffer.alloc(5000, 7));
fs.writeFileSync(path.join(os.tmpdir(), 'poms-secret.txt'), 'secret '.repeat(500));

const app = express();
app.use(compressedStatic(dir));
app.use(express.static(dir));
const server = http.createServer(app);
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const get = (p: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
  const req = http.request(base + p, { method, headers }, (res) => { const chunks: Buffer[] = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) })); });
  req.on('error', reject); req.end();
});

try {
  const br = await get('/assets/app-ABC123.js', { 'Accept-Encoding': 'gzip, deflate, br' });
  check('Brotli is chosen when the browser accepts it', br.headers['content-encoding'] === 'br', br.headers);
  check('Brotli body round-trips to the original file', zlib.brotliDecompressSync(br.body).toString() === js);
  check('compressed body is much smaller than the file', br.body.length < js.length / 10, { sent: br.body.length, file: js.length });
  check('Content-Length matches the compressed body', Number(br.headers['content-length']) === br.body.length);
  check('JavaScript content type', /text\/javascript/.test(String(br.headers['content-type'])));
  check('Vary: Accept-Encoding', /Accept-Encoding/i.test(String(br.headers['vary'])));
  check('hashed /assets/ file is cached for a year (immutable)', /max-age=31536000/.test(String(br.headers['cache-control'])) && /immutable/.test(String(br.headers['cache-control'])), br.headers['cache-control']);

  const gz = await get('/assets/app-ABC123.js', { 'Accept-Encoding': 'gzip' });
  check('gzip when only gzip is accepted', gz.headers['content-encoding'] === 'gzip' && zlib.gunzipSync(gz.body).toString() === js);

  const plain = await get('/assets/app-ABC123.js');
  check('no Accept-Encoding: the plain file is served by the normal static handler', !plain.headers['content-encoding'] && plain.body.toString() === js);

  const idx = await get('/', { 'Accept-Encoding': 'br' });
  check('/ serves index.html compressed and must be revalidated', idx.headers['content-encoding'] === 'br' && /no-cache/.test(String(idx.headers['cache-control'])) && zlib.brotliDecompressSync(idx.body).toString().includes('مرحبا'), idx.headers);

  const etag = String(br.headers['etag']);
  const again = await get('/assets/app-ABC123.js', { 'Accept-Encoding': 'br', 'If-None-Match': etag });
  check('If-None-Match with the same ETag answers 304 without a body', again.status === 304 && again.body.length === 0, again.status);

  const head = await get('/assets/app-ABC123.js', { 'Accept-Encoding': 'br' }, 'HEAD');
  check('HEAD returns the headers and no body', head.status === 200 && head.body.length === 0 && head.headers['content-encoding'] === 'br');

  const tiny = await get('/tiny.js', { 'Accept-Encoding': 'br' });
  check('tiny files are not compressed', !tiny.headers['content-encoding'] && tiny.body.toString() === 'a=1');

  const jpg = await get('/photo.jpg', { 'Accept-Encoding': 'br' });
  check('images are left alone', !jpg.headers['content-encoding'] && jpg.body.length === 5000);

  const trav = await get('/..%2fposms-secret.txt', { 'Accept-Encoding': 'br' });
  const trav2 = await get('/assets/..%2f..%2fposms-secret.txt', { 'Accept-Encoding': 'br' });
  check('path traversal never reaches files outside dist', trav.status !== 200 && trav2.status !== 200 && !trav.body.toString().includes('secret secret') && !zlibSafe(trav2.body, trav2.headers['content-encoding']).includes('secret secret'), { a: trav.status, b: trav2.status });

  const missing = await get('/nope.js', { 'Accept-Encoding': 'br' });
  check('unknown file falls through (404 from the next handler)', missing.status === 404, missing.status);

  fs.writeFileSync(path.join(dir, 'assets', 'app-ABC123.js'), js + '// changed\n');
  const future = new Date(Date.now() + 5000); fs.utimesSync(path.join(dir, 'assets', 'app-ABC123.js'), future, future);
  const changed = await get('/assets/app-ABC123.js', { 'Accept-Encoding': 'br' });
  check('a changed file is compressed again (cache follows mtime/size)', zlib.brotliDecompressSync(changed.body).toString().endsWith('// changed\n') && changed.headers['etag'] !== etag);

  process.env.POMS_STATIC_COMPRESS = 'off';
  const off = await get('/assets/app-ABC123.js', { 'Accept-Encoding': 'br' });
  check('POMS_STATIC_COMPRESS=off disables it', !off.headers['content-encoding']);

  // ---- JSON answers of the API
  process.env.POMS_STATIC_COMPRESS = 'on';
  const api = express(); api.use('/api', compressJsonResponses()); const rows = Array.from({ length: 4000 }, (_, i) => ({ id: i, name: 'مواطن اختبار ' + i, status: 'بيانات كاملة' }));
  api.get('/api/big', (_req, res) => { res.setHeader('ETag', 'W/"x"'); res.json({ rows }); }); api.get('/api/small', (_req, res) => res.json({ ok: true })); api.get('/api/file', (_req, res) => { res.setHeader('Content-Disposition', 'attachment; filename="a.json"'); res.json({ rows }); });
  api.post('/api/big', express.json(), (_req, res) => res.json({ rows })); api.get('/api/text', (_req, res) => res.type('text/plain').send('x'.repeat(40000))); api.get('/api/status', (_req, res) => res.status(404).json({ error: 'غير موجود', pad: 'x'.repeat(40000) }));
  const server2 = http.createServer(api); await new Promise<void>((r) => server2.listen(0, '127.0.0.1', r)); const base2 = `http://127.0.0.1:${(server2.address() as { port: number }).port}`;
  const get2 = (p: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => { const req = http.request(base2 + p, { method, headers }, (res) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(c) })); }); req.on('error', reject); req.end(); });
  try {
    const raw = JSON.stringify({ rows }); const j = await get2('/api/big', { 'Accept-Encoding': 'gzip, deflate, br' });
    check('API JSON: a big GET answer is Brotli-compressed and parses back identically', j.headers['content-encoding'] === 'br' && zlib.brotliDecompressSync(j.body).toString() === raw, j.headers);
    check('API JSON: at least 10x smaller', j.body.length < raw.length / 10, { sent: j.body.length, raw: raw.length });
    check('API JSON: content type stays JSON, Vary and Content-Length are right, the stale ETag is dropped', /application\/json/.test(String(j.headers['content-type'])) && /Accept-Encoding/i.test(String(j.headers['vary'])) && Number(j.headers['content-length']) === j.body.length && j.headers['etag'] !== 'W/"x"');
    const g = await get2('/api/big', { 'Accept-Encoding': 'gzip' }); check('API JSON: gzip when only gzip is accepted', g.headers['content-encoding'] === 'gzip' && zlib.gunzipSync(g.body).toString() === raw);
    const p0 = await get2('/api/big'); check('API JSON: without Accept-Encoding the answer is plain', !p0.headers['content-encoding'] && p0.body.toString() === raw);
    const sm = await get2('/api/small', { 'Accept-Encoding': 'br' }); check('API JSON: small answers are not compressed', !sm.headers['content-encoding'] && JSON.parse(sm.body.toString()).ok === true);
    const fl = await get2('/api/file', { 'Accept-Encoding': 'br' }); check('API JSON: downloads (Content-Disposition) are left alone', !fl.headers['content-encoding']);
    const po = await get2('/api/big', { 'Accept-Encoding': 'br' }, 'POST'); check('API JSON: only GET is compressed', !po.headers['content-encoding']);
    const tx = await get2('/api/text', { 'Accept-Encoding': 'br' }); check('API JSON: non-JSON answers are left alone', !tx.headers['content-encoding']);
    const er = await get2('/api/status', { 'Accept-Encoding': 'br' }); check('API JSON: error answers keep their status and still decode', er.status === 404 && JSON.parse(zlib.brotliDecompressSync(er.body).toString()).error === 'غير موجود', er.status);
    process.env.POMS_STATIC_COMPRESS = 'off'; const of = await get2('/api/big', { 'Accept-Encoding': 'br' }); check('API JSON: POMS_STATIC_COMPRESS=off disables it', !of.headers['content-encoding']);
  } finally { server2.close(); }
} finally {
  server.close(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(path.join(os.tmpdir(), 'poms-secret.txt'), { force: true });
}
function zlibSafe(b: Buffer, enc?: string | string[]) { try { return enc === 'br' ? zlib.brotliDecompressSync(b).toString() : b.toString(); } catch { return ''; } }
const failed = results.filter((x) => !x).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
