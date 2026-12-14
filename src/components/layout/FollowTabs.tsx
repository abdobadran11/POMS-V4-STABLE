import type { ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Tabs } from '../../ui';
import type { AppSection } from '../../types/poms';
import { FOLLOW_TABS, itemVisible } from './navConfig';

/** One «المتابعة» entry in the sidebar: live presence, activity reports and missions are tabs of it (each keeps its own route and permission). */
export function FollowTabs({ active, onSelect, children }: { active: AppSection; onSelect: (s: AppSection) => void; children: ReactNode }) {
  const { hasPermission, employee } = useAuth();
  const tabs = FOLLOW_TABS.filter((t) => itemVisible(t, hasPermission, employee?.role === 'office_owner', employee?.role === 'super_admin'));
  return (
    <div data-testid="follow-hub">
      {tabs.length > 1 && <Tabs label="المتابعة" className="mb-4" items={tabs.map((t) => ({ id: t.id, label: t.label, testId: `follow-tab-${t.id}` }))} value={active} onChange={(v) => onSelect(v as AppSection)} />}
      {children}
    </div>
  );
}
