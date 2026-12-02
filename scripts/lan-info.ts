import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { isPrivateV4 } from '../server/network/lan.ts';

// Writes an offline HTML page with this server's office-network addresses (HTTPS when the local certificate exists), a QR code for each, the fingerprint of the
// office's local certificate authority (to compare on every new device) and the Client installer address.
//   node lan-info.js <port> <output.html> [lan|local] [tls-dir]
// Used by the Windows installer and the control panel.
async function main() {
  const port = Number(process.argv[2] || 3000);
  const out = process.argv[3] || 'connection-info.html';
  const lan = (process.argv[4] || 'lan') === 'lan';
  const tlsDir = process.argv[5] || '';
  const httpsPort = port + 343;
  const addresses: string[] = [];
  if (lan) {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal && isPrivateV4(a.address)) addresses.push(a.address);
      }
    }
  }
  let fp = ''; let httpsReady = false;
  try { if (tlsDir) { fp = new crypto.X509Certificate(fs.readFileSync(path.join(tlsDir, 'ca.crt'))).fingerprint256; httpsReady = fs.existsSync(path.join(tlsDir, 'server.crt')); } } catch { /* certificate not created yet */ }
  const cards = await Promise.all(
    addresses.map(async (ip) => {
      const url = httpsReady ? `https://${ip}:${httpsPort}` : `http://${ip}:${port}`;
      const qr = await QRCode.toDataURL(url, { margin: 3, width: 240 });
      return `<div class="card"><img src="${qr}" alt="QR" style="background:#fff;padding:6px"><p class="url">${url}</p><p class="note">تثبيت جهاز موظف: <span class="url" style="font-size:13px">http://${ip}:${port}/downloads/POMS-Client-Setup.exe</span></p></div>`;
    })
  );
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>عناوين الاتصال بنظام POMS Enterprise</title>
<style>body{font-family:"Segoe UI",Tahoma,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px}h1{color:#0f2c59;font-size:22px}
.card{display:inline-block;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:8px;text-align:center}
.url{font-family:Consolas,monospace;direction:ltr;font-size:18px;font-weight:bold}.note{color:#475569}.fp{font-family:Consolas,monospace;direction:ltr;word-break:break-all;background:#fff;border:1px solid #e2e8f0;padding:10px;border-radius:8px}</style></head><body>
<h1>عناوين الاتصال بنظام إدارة مكتب النائب محمد كليب</h1>
<p>على هذا الجهاز: <b class="url">http://localhost:${port}</b></p>
${lan ? `<p class="note">من أجهزة الموظفين والموبايلات على نفس الشبكة (واي فاي أو كابل): امسح الكود أو اكتب العنوان في Google Chrome.</p>${cards.join('')}` : '<p class="note">هذا الجهاز يعمل منفرداً: لا يسمح بالاتصال من أجهزة أخرى.</p>'}
${fp ? `<h2 style="color:#0f2c59;font-size:17px">بصمة شهادة المكتب (SHA-256)</h2><p class="note">قارنها بالبصمة التي يعرضها كل جهاز جديد قبل أن تثق بالشهادة. لا تثق بشهادة لا تطابق هذه البصمة:</p><div class="fp" data-testid="ca-fp">${fp}</div>` : ''}
<p class="note">إذا لم تفتح الأجهزة الأخرى النظام: اجعل نوع الشبكة في ويندوز «خاصة» (Private).</p>
</body></html>`;
  fs.writeFileSync(out, html, 'utf-8');
  console.log(addresses.map((ip) => `${httpsReady ? 'https' : 'http'}://${ip}:${httpsReady ? httpsPort : port}`).join('\n') || 'no LAN address');
}

void main();
