// Content-Security-Policy of the POMS web client (production build, served from dist/). Everything the client loads comes from its own origin: the audit found no external script, style, font,
// image or API call, so the policy can be strict. What the client really needs besides 'self':
//   script-src 'wasm-unsafe-eval'  — WebAssembly of the OCR / PDF engines (not eval of text);          style-src 'unsafe-inline' — React inline style attributes, charts;
//   img-src data: blob:           — generated QR codes, canvas / PDF page previews, uploads shown before sending;   media-src blob: — voice recording playback;
//   worker-src blob:              — OCR and PDF workers;   frame-src / object-src blob: — in-app PDF / print previews;   connect-src 'self' ws: wss: — the same-origin API and the chat WebSocket.
// Not allowed anywhere: inline scripts, eval, other origins, plugins from other origins, framing by other sites, <base> changes, form posts to other sites.
// POMS_CSP=report-only logs violations in the browser console without blocking (emergency / diagnosis), POMS_CSP=off removes the header. Default: enforce.
import type { NextFunction, Request, Response } from 'express';

export const CSP_DIRECTIVES: Record<string, string> = {
  'default-src': "'self'",
  'script-src': "'self' 'wasm-unsafe-eval'",
  'style-src': "'self' 'unsafe-inline'",
  'img-src': "'self' data: blob:",
  'font-src': "'self' data:",
  'connect-src': "'self' ws: wss: blob: data:",
  'media-src': "'self' blob: data:",
  'worker-src': "'self' blob:",
  'frame-src': "'self' blob: data:",
  'object-src': "'self' blob:",
  'manifest-src': "'self'",
  'base-uri': "'self'",
  'form-action': "'self'",
  'frame-ancestors': "'self'",
};
export const cspValue = () => Object.entries(CSP_DIRECTIVES).map(([k, v]) => `${k} ${v}`).join('; ');

export function contentSecurityPolicy() {
  const mode = (process.env.POMS_CSP || 'enforce').trim().toLowerCase();
  return (_req: Request, res: Response, next: NextFunction) => {
    if (mode !== 'off') res.setHeader(mode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy', cspValue());
    next();
  };
}
