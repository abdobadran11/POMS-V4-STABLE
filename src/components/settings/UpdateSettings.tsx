import React, { Suspense, lazy } from 'react';
import { useTheme } from '../../context/ThemeContext';

// The Update Center panel (check, approved releases, download, install with automatic rollback) shown inside Settings. It is the very same component as the
// "التحديثات" tab of the System Center (one implementation), loaded only when this card is on screen.
const UpdatesTab = lazy(() => import('../system/SystemCenter').then((m) => ({ default: m.UpdatesTab })));

export function UpdateSettings() {
  const { dark } = useTheme();
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6" data-testid="settings-updates" dir="rtl">
      <h3 className="font-bold text-slate-800 mb-1">تحديث البرنامج</h3>
      <p className="text-sm text-slate-500 mb-4">فحص الإصدارات المعتمدة وتنزيلها وتثبيتها بنسخة احتياطية إلزامية وتراجع تلقائي عند الفشل.</p>
      <div className="c3" data-theme={dark ? 'dark' : 'light'}>
        <Suspense fallback={<div className="c3-muted">جارٍ التحميل…</div>}><UpdatesTab /></Suspense>
      </div>
    </section>
  );
}
