import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base = 'ui-focus ui-motion inline-flex items-center justify-center gap-2 rounded-ui-sm font-semibold whitespace-nowrap select-none transition-colors disabled:cursor-not-allowed disabled:opacity-55';
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-ui-brand text-ui-on-brand hover:bg-ui-brand-hover',
  secondary: 'border border-ui-border-strong bg-ui-surface text-ui-text hover:bg-ui-surface-2',
  ghost: 'text-ui-link hover:bg-ui-brand-soft',
  danger: 'bg-ui-danger text-ui-surface hover:opacity-90',
  accent: 'bg-ui-accent text-ui-on-accent hover:opacity-90',
};
const sizes: Record<ButtonSize, string> = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm', lg: 'h-12 px-6 text-base' };

/** The look of a Button for elements that cannot be one (links, <summary>, file-picker labels). */
export const buttonClass = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'sm', className?: string) => cn(base, variants[variant], sizes[size], className);

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('ui-motion inline-block size-4 rounded-full border-2 border-current border-t-transparent', className)} style={{ animation: 'ui-spin .7s linear infinite' }} />;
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
  const dim = size === 'sm' ? 'size-8' : size === 'lg' ? 'size-12' : 'size-10';
  return (
    <button type={type} aria-label={label} title={label} className={cn(base, variants[variant], dim, 'p-0', className)} {...rest}>
      {children}
    </button>
  );
}
