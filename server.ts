import 'dotenv/config';
import { startDmsWorker } from './server/dms/jobs.ts';
import { startRequestArchiveWorker } from './server/requestArchive.ts';
import { startArchiveStructureWorker } from './server/archive/index.ts';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { createPomsApp } from './server/app.ts';
import { compressedStatic } from './server/staticCompress.ts';
import { contentSecurityPolicy } from './server/securityHeaders.ts';
import { pool } from './src/db/index.ts';
import { startAutomatedBackupScheduler } from './server/backupService.ts';
import { startMonitorScheduler } from './server/monitor/routes.ts';
import { createLanController, httpsPortNum, tlsDirPath } from './server/network/lan.ts';
import { setRemoteProxy } from './server/system/security.ts';
import { installCrashGuards } from './server/crashGuards.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

async function startServer() {
  installCrashGuards();
  const { app, getLanAddresses, attachRealtime } = createPomsApp();
  const httpServer = http.createServer(app);
  attachRealtime(httpServer);
  // Optional HTTPS for the office LAN (browsers only allow the microphone on https:// or localhost). Certificate made by tools/https/make-cert.sh;
  // set POMS_HTTPS_PORT (e.g. 3443), POMS_TLS_CERT and POMS_TLS_KEY. The plain HTTP port keeps working.
  if (process.env.POMS_HTTPS_PORT && process.env.POMS_TLS_CERT && process.env.POMS_TLS_KEY) {
    try {
      const httpsServer = https.createServer({ cert: fs.readFileSync(process.env.POMS_TLS_CERT), key: fs.readFileSync(process.env.POMS_TLS_KEY), minVersion: 'TLSv1.2' }, app);
      attachRealtime(httpsServer);
      httpsServer.listen(Number(process.env.POMS_HTTPS_PORT), HOST, () => console.log(`POMS HTTPS listening on ${HOST}:${process.env.POMS_HTTPS_PORT}`));
    } catch (err) { console.warn('HTTPS not started:', (err as Error).message); }
  }
  // Smart Archive indexing queue; tolerates a database that has not been upgraded yet (migration 0006).
  startDmsWorker().catch((err) => console.warn('Smart Archive worker not started:', err?.message ?? err));
  startRequestArchiveWorker(); // back-fills requests that have no archive copy yet and retries failed ones
  startArchiveStructureWorker(); // organised archive: folders / cards / request files back-fill, daily archive at 00:05 Cairo, retries

  let shutdownStarted = false;

  const gracefulShutdown = (signal: string) => {
    if (shutdownStarted) return;
    shutdownStarted = true;

    console.log(`[POMS] Received ${signal}; shutting down gracefully...`);
    try { remoteServer.close(); remoteServer.closeAllConnections(); } catch { /* the remote-manager port was never opened */ }

    const forceCloseTimer = setTimeout(() => {
      console.error('[POMS] Shutdown timeout reached; closing remaining HTTP connections.');
      httpServer.closeAllConnections();
    }, 30000);

    forceCloseTimer.unref();

    httpServer.close(async (error) => {
      try {
        if (error) throw error;
        await pool.end();
        console.log('[POMS] HTTP server and PostgreSQL pool closed successfully.');
      } catch (err) {
        console.error('[POMS] Error during graceful shutdown:', err);
        process.exitCode = 1;
      } finally {
        clearTimeout(forceCloseTimer);
      }
    });
  };

  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  if (process.platform === 'win32') {
    process.once('SIGBREAK', () => gracefulShutdown('SIGBREAK'));
  }


  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(contentSecurityPolicy()); // strict CSP for the built client (server/securityHeaders.ts; POMS_CSP=report-only|off for diagnosis)
    app.use(compressedStatic(distDir)); // Brotli/gzip for the built client (node:zlib, cached in memory; POMS_STATIC_COMPRESS=off disables)
    app.use(express.static(distDir));
    app.all('/api/*', (_req, res) => { res.status(404).json({ error: 'المسار غير موجود.' }); }); // an unknown API path is a 404, never the HTML client with status 200
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  startAutomatedBackupScheduler();
  startMonitorScheduler();   // idle until the owner initialises and switches the local publisher on; writes local files only

  // Opt-in LAN mode (admin toggle, default OFF): private-address listeners are opened/closed at runtime without a restart. See server/network/lan.ts.
  const lan = createLanController({ app, attach: attachRealtime, port: PORT, bindHost: HOST, httpsPort: httpsPortNum(), tlsDir: tlsDirPath(), dbPort: Number(process.env.SQL_PORT) || 5432 });
  // Remote-manager proxy port: LOOPBACK ONLY, never reachable from the LAN. `tailscale serve` forwards here, and a request is "remote" because of this port (server/system/security.ts originOf), not because of a header.
  const REMOTE_PORT = Number(process.env.POMS_REMOTE_PORT) || PORT + 400;
  const remoteServer = http.createServer(app); attachRealtime(remoteServer);
  setRemoteProxy(REMOTE_PORT, false);
  remoteServer.on('error', (err) => { setRemoteProxy(REMOTE_PORT, false); console.warn(`Remote-manager port 127.0.0.1:${REMOTE_PORT} unavailable (${(err as NodeJS.ErrnoException).code ?? err.message}); remote access cannot be enabled until it is free.`); });
  remoteServer.listen(REMOTE_PORT, '127.0.0.1', () => { setRemoteProxy(REMOTE_PORT, true); });
  httpServer.listen(PORT, HOST, () => {
    lan.start();
    console.log(`POMS V4 Enterprise running on http://localhost:${PORT}`);
    console.log(`POMS V4 bind address: ${HOST}`);
    if (HOST === '0.0.0.0') {
      for (const lan of getLanAddresses()) {
        console.log(`POMS V4 LAN (${lan.interfaceName}): ${lan.appUrl}`);
      }
    }
  });
}

void startServer();
