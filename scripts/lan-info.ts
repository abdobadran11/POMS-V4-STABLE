import fs from 'node:fs';
import os from 'node:os';
import QRCode from 'qrcode';

// Writes an offline HTML page with this server's office-network addresses and a QR code for each
// (used by the Windows installer and control panel):  node lan-info.js <port> <output.html> [lan|local]
async function main() {
  const port = Number(process.argv[2] || 3000);
  const out = process.argv[3] || 'connection-info.html';
  const lan = (process.argv[4] || 'lan') === 'lan';
  const addresses: string[] = [];
  if (lan) {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) addresses.push(a.address);
      }
    }
  }
  const cards = await Promise.all(
    addresses.map(async (ip) => {
      const url = `http://${ip}:${port}`;
      const qr = await QRCode.toDataURL(url, { margin: 1, width: 240 });
      return `<div class="card"><img src="${qr}" alt="QR"><p class="url">${url}</p></div>`;
    })
  );
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>عناوين الاتصال بنظام POMS V4</title>
<style>body{font-family:"Segoe UI",Tahoma,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px}h1{color:#0f2c59;font-size:22px}
.card{display:inline-block;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:8px;text-align:center}
.url{font-family:Consolas,monospace;direction:ltr;font-size:18px;font-weight:bold}.note{color:#475569}</style></head><body>
<h1>عناوين الاتصال بنظام إدارة مكتب النائب محمد كليب</h1>
<p>على هذا الجهاز: <b class="url">http://localhost:${port}</b></p>
${lan ? `<p class="note">من أجهزة الموظفين والموبايلات على نفس الشبكة (واي فاي أو كابل): امسح الكود أو اكتب العنوان في المتصفح.</p>${cards.join('') || '<p>لم يتم العثور على شبكة. تأكد من اتصال الجهاز بالشبكة ثم افتح لوحة التحكم لتحديث العناوين.</p>'}` : '<p class="note">التثبيت «مستقل»: النظام متاح على هذا الجهاز فقط.</p>'}
<p class="note">إذا لم تفتح الأجهزة الأخرى النظام: اجعل نوع الشبكة في ويندوز «خاصة» (Private).</p>
</body></html>`;
  fs.writeFileSync(out, html, 'utf-8');
  console.log(addresses.map((ip) => `http://${ip}:${port}`).join('\n') || 'no LAN address');
}

void main();
