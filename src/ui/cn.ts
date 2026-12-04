import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// tell tailwind-merge about our colour/shadow/radius tokens so `text-ui-muted` and `text-sm` are not treated as the same group
const merge = extendTailwindMerge({
  extend: {
    theme: {
      color: ['ui-bg', 'ui-surface', 'ui-surface-2', 'ui-raised', 'ui-border', 'ui-border-strong', 'ui-text', 'ui-muted', 'ui-brand', 'ui-brand-hover', 'ui-on-brand', 'ui-brand-soft', 'ui-link', 'ui-accent', 'ui-on-accent', 'ui-success', 'ui-success-soft', 'ui-warn', 'ui-warn-soft', 'ui-danger', 'ui-danger-soft', 'ui-info', 'ui-info-soft', 'ui-focus', 'ui-overlay', 'ui-side-bg', 'ui-side-hover', 'ui-side-active', 'ui-side-text', 'ui-side-muted', 'ui-side-gold', 'ui-side-border'],
      shadow: ['ui-1', 'ui-2'],
      radius: ['ui-sm', 'ui-md', 'ui-lg'],
    },
  },
});

export const cn = (...inputs: ClassValue[]) => merge(clsx(inputs));
