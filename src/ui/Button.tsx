import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base = 'ui-focus ui-motion inline-flex items-center justify-center gap-2 rounded-ui-sm font-semibold whitespace-nowrap select-none transition-colors disabled:cursor-not-allowed disabled:opacity-55';
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-ui-brand text-ui-on-brand shadow-ui-1 hover:bg-ui-brand-hover',
  secondary: 'border border-ui-border-strong bg-ui-surface text-ui-text hover:bg-ui-surface-2',
  ghost: 'text-ui-link hover:bg-ui-brand-soft',
  danger: 'bg-ui-danger text-ui-surface hover:opacity-90',
  accent: 'bg-ui-accent text-ui-on-accent shadow-ui-1 hover:opacity-90',
};
// identity: the standard button is 44 px high (touch target) with 16 px text; `sm` (40 px) is for dense toolbars and grows to 44 px on touch screens (tokens.css)
const sizes: Record<ButtonSize, string> = { sm: 'h-10 px-3.5 text-sm', md: 'h-11 px-5 text-base', lg: 'h-12 px-6 text-base' };

/** The look of a Button for elements that cannot be one (links, <summary>, file-picker labels). */
export const buttonClass = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'sm', className?: string) => cn(base, variants[variant], sizes[size], className);

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('ui-spin inline-block size-4 rounded-full border-2 border-current border-t-transparent', className)} />;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

/** `type` defaults to "button" so a Button inside a <form> never submits by accident; pass type="submit" explicitly. */
export function Button({ variant = 'primary', size = 'md', loading = false, icon, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cn(base, variants[variant], sizes[size], className)} {...rest}>
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
}

/** Icon-only button: `label` is mandatory because it is the accessible name. */
export function IconButton({ label, variant = 'ghost', size = 'md', className, children, type = 'button', ...rest }: Omit<ButtonProps, 'icon' | 'loading'> & { label: string }) {
  const dim = size === 'sm' ? 'size-10' : size === 'lg' ? 'size-12' : 'size-11';
  return (
    <button type={type} aria-label={label} title={label} className={cn(base, variants[variant], dim, 'p-0', className)} {...rest}>
      {children}
    </button>
  );
}
