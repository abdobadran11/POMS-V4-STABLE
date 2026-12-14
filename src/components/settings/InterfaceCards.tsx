import { Info } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useUiFlags } from '../../context/UiFlagsContext';
import { useTheme, type Skin } from '../../context/ThemeContext';
import { Button, Card } from '../../ui';
import { AboutDialog } from '../layout/AboutDialog';

/** «وظائف قديمة»: one switch (system administrator only). Off = the older screens are hidden from menus and tabs; nothing is deleted and old direct links open the newer screen. */
export function LegacySwitchCard() {
  const { employee } = useAuth(); const { showLegacyUi, setShowLegacyUi } = useUiFlags(); const { showToast } = useToast(); const [busy, setBusy] = useState(false);
  if (employee?.role !== 'super_admin') return null;
  const toggle = async () => { if (busy) return; setBusy(true); try { await setShowLegacyUi(!showLegacyUi); showToast(!showLegacyUi ? 'ظهرت الشاشات القديمة للمكتب كله.' : 'اختفت الشاشات القديمة. بياناتها محفوظة ولم يُحذف شيء.', 'success'); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر تغيير الإعداد. أعد المحاولة.', 'error'); } finally { setBusy(false); } };
  return (
    <Card className="space-y-3 p-5" data-testid="legacy-card">
      <h2 className="text-base font-bold text-ui-link">وظائف قديمة</h2>
      <label className="flex min-h-11 items-center gap-3 text-base font-semibold">
        <input type="checkbox" role="switch" data-testid="legacy-switch" className="size-5" checked={showLegacyUi} disabled={busy} onChange={() => void toggle()} />
        إظهار الشاشات القديمة (الأرشيف التقليدي، سجل المواطنين التقليدي، اختصارات الرئيسية)
      </label>
    </Card>
  );
}

/** «المظهر»: the luxury identity (navy, gold, ivory) or the earlier look. Per device; nothing else changes. */
export function AppearanceCard() {
  const { skin, setSkin } = useTheme();
  const opts: { id: Skin; label: string }[] = [{ id: 'premium', label: 'فاخر (كحلي وذهبي)' }, { id: 'classic', label: 'كلاسيكي (المظهر السابق)' }];
  return (
    <Card className="space-y-3 p-5" data-testid="appearance-card">
      <h2 className="text-base font-bold text-ui-link">المظهر</h2>
      <div role="radiogroup" aria-label="المظهر" className="flex flex-wrap gap-3">
        {opts.map((o) => (
          <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-ui-sm border border-ui-border-strong bg-ui-surface px-4 text-base font-semibold has-[:checked]:border-ui-accent has-[:checked]:bg-ui-gold-soft has-[:checked]:text-ui-text">
            <input type="radio" name="poms-skin" data-testid={`skin-${o.id}`} className="size-5" checked={skin === o.id} onChange={() => setSkin(o.id)} />{o.label}
          </label>
        ))}
      </div>
    </Card>
  );
}

export function AboutButton() {
  const [open, setOpen] = useState(false);
  return (<><Button variant="secondary" icon={<Info className="size-4" aria-hidden="true" />} data-testid="settings-about" onClick={() => setOpen(true)}>حول البرنامج</Button><AboutDialog open={open} onClose={() => setOpen(false)} /></>);
}
