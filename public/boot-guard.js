/* POMS boot guard (classic script, same origin: allowed by the strict CSP).
   Why: if the application's JavaScript cannot start (an old browser, a stale cached page after an update, a blocked or half-downloaded file, a server that is still starting) the page used to stay BLANK WHITE.
   Now the page shows "loading" from the first moment, and an explicit Arabic message with a recovery button as soon as the start-up failed or takes too long.
   React replaces the contents of #root when it starts, which removes #boot: after a normal start nothing of this is visible. Plain ES5 on purpose, so that it also runs in a browser too old for the application. */
(function () {
  var WAIT_MS = 15000;
  function booting() { var r = document.getElementById('root'); return !!(r && r.querySelector('#boot')); }
  function reset() {
    var done = function () { try { location.reload(); } catch (e) { /* ignore */ } };
    try {
      var jobs = [];
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }));
      if (window.caches && caches.keys) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
      Promise.all(jobs).then(done, done);
    } catch (e) { done(); }
  }
  function el(tag, text, style) { var n = document.createElement(tag); if (text) n.textContent = text; if (style) n.setAttribute('style', style); return n; }
  function show(kind) {
    var b = document.getElementById('boot'); if (!b || b.getAttribute('data-failed')) return; b.setAttribute('data-failed', kind);
    var old = kind === 'old';
    var title = old ? 'متصفحك قديم ولا يستطيع تشغيل البرنامج' : 'تعذّر تشغيل البرنامج على هذه الصفحة';
    var lines = old
      ? ['البرنامج يعمل على Google Chrome (الإصدار 111 أو أحدث).', 'حدّث Chrome من قائمة ⋮ ← المساعدة ← «حول Google Chrome» ثم أعد فتح البرنامج.']
      : ['قد يكون الخادم ما زال يبدأ العمل (انتظر دقيقة ثم أعد المحاولة)، أو أن نسخة قديمة من الصفحة محفوظة في المتصفح بعد تحديث البرنامج.', 'اضغط «إعادة المحاولة». إن تكرر ذلك اضغط «مسح الذاكرة المؤقتة وإعادة التحميل». إن استمر فأبلغ مسؤول النظام.'];
    while (b.firstChild) b.removeChild(b.firstChild);
    b.setAttribute('role', 'alert');
    var box = el('div', '', 'max-width:460px;margin:0 auto;text-align:center;line-height:1.9');
    box.appendChild(el('h1', title, 'font-size:20px;margin:0 0 10px;color:#0F2C59'));
    lines.forEach(function (t) { box.appendChild(el('p', t, 'margin:6px 0;font-size:14px')); });
    if (!old) {
      var row = el('div', '', 'margin-top:14px');
      var a = el('button', 'إعادة المحاولة', 'margin:4px;padding:8px 18px;border:0;border-radius:8px;background:#0F2C59;color:#fff;font:inherit;cursor:pointer'); a.id = 'boot-retry'; a.type = 'button'; a.onclick = function () { location.reload(); };
      var c = el('button', 'مسح الذاكرة المؤقتة وإعادة التحميل', 'margin:4px;padding:8px 18px;border:1px solid #0F2C59;border-radius:8px;background:#fff;color:#0F2C59;font:inherit;cursor:pointer'); c.id = 'boot-reset'; c.type = 'button'; c.onclick = reset;
      row.appendChild(a); row.appendChild(c); box.appendChild(row);
    }
    b.appendChild(box);
  }
  if (typeof Promise === 'undefined' || !('noModule' in HTMLScriptElement.prototype)) { show('old'); return; }
  // a script (the application bundle or one of its parts) that fails to load
  window.addEventListener('error', function (e) { var t = e && e.target; if (t && t.tagName === 'SCRIPT' && booting()) show('load'); }, true);
  // a lazily loaded part missing after an update (stale cached page): reload ONCE, clearing the stale copy
  window.addEventListener('vite:preloadError', function (e) {
    try { if (e && e.preventDefault) e.preventDefault(); if (sessionStorage.getItem('poms_boot_reloaded')) return; sessionStorage.setItem('poms_boot_reloaded', '1'); setTimeout(function () { try { sessionStorage.removeItem('poms_boot_reloaded'); } catch (x) { /* ignore */ } }, 60000); reset(); } catch (x) { /* ignore */ }
  });
  var w = Number(document.currentScript && document.currentScript.getAttribute('data-wait-ms')); if (w > 0) WAIT_MS = w;
  setTimeout(function () { if (booting()) show('slow'); }, WAIT_MS);
})();
