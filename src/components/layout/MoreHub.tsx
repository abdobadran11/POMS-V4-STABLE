import { useAuth } from '../../context/AuthContext';
import { PageHeader } from '../../ui';
import type { AppSection } from '../../types/poms';
import { MORE_ITEMS, itemVisible } from './navConfig';

/** «المزيد»: every secondary screen as one large, labelled button (only the ones the account may open). */
export function MoreHub({ onSelect }: { onSelect: (s: AppSection) => void }) {
  const { hasPermission, employee } = useAuth();
  const items = MORE_ITEMS.filter((i) => itemVisible(i, hasPermission, employee?.role === 'office_owner', employee?.role === 'super_admin'));
  return (
    <div data-testid="more-hub">
      <PageHeader title="المزيد" />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((i) => {
          const Icon = i.icon;
          return (
            <li key={i.id}>
              <button type="button" data-testid={`more-${i.id}`} onClick={() => onSelect(i.id)}
                className="ui-focus ui-motion flex min-h-16 w-full items-center gap-3 rounded-ui-md border border-ui-border bg-ui-surface px-4 py-3 text-start text-base font-bold text-ui-text shadow-ui-1 hover:border-ui-brand hover:bg-ui-surface-2">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-ui-sm bg-ui-brand-soft text-ui-link"><Icon className="size-5" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">{i.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
