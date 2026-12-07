import type { ReactNode } from 'react';

/** Page title row: h1 (one per screen), optional description and an actions slot that wraps on phones. */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h1 className="text-xl font-extrabold text-ui-text">{title}</h1>{description && <p className="mt-1 text-sm text-ui-muted">{description}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
