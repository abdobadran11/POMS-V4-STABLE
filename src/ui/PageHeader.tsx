import type { ReactNode } from 'react';
import { InfoHint } from './InfoHint';

/** Page title row: h1 (one per screen), optional description and an actions slot that wraps on phones. */
export function PageHeader({ title, description, actions, info }: { title: string; description?: string; actions?: ReactNode; /** reminders / legal notes: shown behind an (ⓘ) beside the title */ info?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><div className="flex items-center gap-1"><h1 className="text-2xl font-extrabold leading-9 text-ui-link">{title}</h1>{info && <InfoHint title={title}>{info}</InfoHint>}</div>{description && <p className="mt-1 text-sm text-ui-muted">{description}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
