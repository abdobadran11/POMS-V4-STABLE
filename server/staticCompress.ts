import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import type { RequestHandler } from 'express';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** Text formats worth compressing. Images, fonts (woff2) and archives are already compressed. */
const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|webmanifest|txt)$/i;
const MIN_BYTES = 1024;
const MIME: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };

interface Entry { mtimeMs: number; size: number; br?: Promise<Buffer>; gz?: Promise<Buffer> }

/**
 * Serves the built client (dist/) with Brotli or gzip when the browser accepts it. No dependency: node:zlib only.
 * Each file is compressed once (after the first request) and kept in memory until the file changes; the whole client is a few MB, so the cache stays small.
 * Hashed build files under /assets/ are immutable (cache for a year); everything else (index.html, sw.js, manifest) must be revalidated.
 * Anything it does not handle (images, fonts, small files, unknown paths) falls through to the next handler, so express.static keeps working as before.
 * Switch off with POMS_STATIC_COMPRESS=off.
 */
export function compressedStatic(distDir: string): RequestHandler {
  const root = path.resolve(distDir) + path.sep;
  const cache = new Map<string, Entry>();
  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || process.env.POMS_STATIC_COMPRESS === 'off') return next();
    const accept = String(req.headers['accept-encoding'] ?? '');
    const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
    if (!enc) return next();
    let rel: string; try { rel = decodeURIComponent(req.path); } catch { return next(); }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    const ext = path.extname(file).toLowerCase();
    if (!file.startsWith(root) || !COMPRESSIBLE.test(file)) return next();
    let st: fs.Stats; try { st = fs.statSync(file); } catch { return next(); }
    if (!st.isFile() || st.size < MIN_BYTES) return next();
    let e = cache.get(file);
    if (!e || e.mtimeMs !== st.mtimeMs || e.size !== st.size) { e = { mtimeMs: st.mtimeMs, size: st.size }; if (cache.size > 300) cache.clear(); cache.set(file, e); }
    const entry = e;
    const body = enc === 'br'
      ? (entry.br ??= fs.promises.readFile(file).then((b) => brotli(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length } })))
      : (entry.gz ??= fs.promises.readFile(file).then((b) => gzip(b, { level: 9 })));
    const etag = `W/"${st.size.toString(16)}-${Math.round(st.mtimeMs).toString(16)}-${enc}"`;
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
    body.then((buf) => {
      res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', String(buf.length));
      res.end(req.method === 'HEAD' ? undefined : buf);
    }, () => next());
  };
}

/**
 * Compresses large JSON answers of GET /api/* (the data request alone is several MB with thousands of records; JSON shrinks ~15x) with Brotli or gzip.
 * Only JSON bodies above `minBytes`, only when the browser accepts it, never downloads (Content-Disposition) and never an already-encoded answer.
 * Compression runs off the main thread (async zlib). Same switch as the static files: POMS_STATIC_COMPRESS=off.
 */
export function compressJsonResponses(minBytes = 16 * 1024): RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET' || process.env.POMS_STATIC_COMPRESS === 'off') return next();
    const accept = String(req.headers['accept-encoding'] ?? '');
    const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
    if (!enc) return next();
    const send = res.send.bind(res) as (b?: unknown) => typeof res;
    res.send = ((body?: unknown) => {
      const type = String(res.getHeader('Content-Type') ?? '');
      const buf = typeof body === 'string' ? Buffer.from(body) : Buffer.isBuffer(body) ? body : null;
      if (!buf || buf.length < minBytes || !/json/i.test(type) || res.getHeader('Content-Encoding') || res.getHeader('Content-Disposition') || res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 304) return send(body);
      const pack = enc === 'br' ? brotli(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }) : gzip(buf, { level: 6 });
      pack.then((out) => {
        if (res.writableEnded || res.destroyed) return;
        const vary = String(res.getHeader('Vary') ?? ''); if (!/accept-encoding/i.test(vary)) res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
        res.setHeader('Content-Encoding', enc); res.removeHeader('Content-Length'); res.removeHeader('ETag'); send(out);
      }, () => { if (!res.writableEnded) send(body); });
      return res;
    }) as typeof res.send;
    next();
  };
}
