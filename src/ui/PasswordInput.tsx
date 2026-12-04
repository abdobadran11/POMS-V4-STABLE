import { Eye, EyeOff } from 'lucide-react';
import { useState, type InputHTMLAttributes } from 'react';
import { Input } from './Field';
import { cn } from './cn';

/** Password field with a show/hide button. The whole control is left-to-right (a password is typed LTR), so the button sits at its trailing end and never covers the typed characters. */
export function PasswordInput({ className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'dir'>) {
  const [show, setShow] = useState(false);
  return (
    <div dir="ltr" className="relative">
      <Input {...rest} type={show ? 'text' : 'password'} dir="ltr" className={cn('pe-11 text-start', className)} />
      <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-label={show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
        className="ui-focus absolute end-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-ui-sm text-ui-muted hover:bg-ui-surface-2 hover:text-ui-text">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
