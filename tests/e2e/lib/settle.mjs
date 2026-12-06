// Waits for a STATE instead of a fixed time: the page is "settled" when the DOM has been quiet for `quiet` ms (longer than the app's 250 ms typing debounce, so a debounced request has already started),
// no CSS animation/transition is running and the network is idle - checked once more after the network went quiet. A hard timeout keeps a page with a permanent ticker from hanging a suite.
export async function settle(page, { quiet = 300, timeout = 6000 } = {}) {
  const t0 = Date.now();
  const stable = async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await page.evaluate(({ quiet: q, timeout: t }) => new Promise((resolve) => {
          let timer; const done = () => { mo.disconnect(); clearTimeout(timer); clearTimeout(hard); resolve(true); };
          const again = () => { clearTimeout(timer); timer = setTimeout(() => (document.getAnimations().length ? again() : done()), q); };
          const mo = new MutationObserver(again); mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
          const hard = setTimeout(done, t); again();
        }), { quiet, timeout: Math.max(1000, timeout - (Date.now() - t0)) });
      } catch { await new Promise((r) => setTimeout(r, 200)); }   // the page navigated while we were asking: ask again
    }
    return false;
  };
  await stable();
  await page.waitForLoadState('networkidle', { timeout: Math.max(1000, timeout - (Date.now() - t0)) }).catch(() => undefined);
  await stable();
}
