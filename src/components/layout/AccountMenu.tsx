import { useAuth } from '../../context/AuthContext';
import { ChevronDown, Hash, KeyRound, LogOut } from 'lucide-react';
import { getNumerals, setNumerals } from '../../lib/locale';
import { Avatar, Menu, menuItemClass } from '../../ui';
import { ROLE_LABELS, type Employee } from '../../types/poms';

/** The signed-in person: name and job title in the top bar, and a menu with change-password and sign-out (same actions the sidebar footer used to hold). */
export function AccountMenu({ employee, onChangePassword, onSignOut }: { employee: Employee; onChangePassword: () => void; onSignOut: () => void }) {
  const { appActivity } = useAuth();
  const title = employee.jobTitle || ROLE_LABELS[employee.role];
  return (
    <Menu label="قائمة الحساب" trigger={(p) => (
      <button type="button" {...p} data-testid="account-menu" className="ui-focus ui-motion flex items-center gap-2 rounded-ui-sm border border-transparent py-1 ps-1 pe-2 hover:bg-ui-surface-2" title={`${employee.fullName} — ${title}`}>
        <Avatar name={employee.fullName} />
        <span className="hidden min-w-0 text-start xl:block"><span className="block max-w-36 truncate text-xs font-bold text-ui-text">{employee.fullName}</span><span className="block max-w-36 truncate text-[11px] text-ui-muted">{title}</span></span>
        <ChevronDown className="hidden size-3.5 text-ui-muted xl:block" aria-hidden="true" />
        <span className="sr-only">قائمة الحساب</span>
      </button>
    )}>
      {(close) => (
        <>
          <div className="flex items-center gap-3 border-b border-ui-border px-3 pb-3 pt-2">
            <Avatar name={employee.fullName} className="size-10" />
            <div className="min-w-0"><p className="truncate text-sm font-bold">{employee.fullName}</p><p className="truncate text-xs text-ui-muted">{title}</p><p className="truncate text-[11px] text-ui-muted">{ROLE_LABELS[employee.role]}</p></div>
          </div>
          <div className="px-3 py-2 text-xs text-ui-muted border-b border-ui-border" dir="rtl">
            <p className="font-bold text-ui-text">نشاط التطبيق اليوم (توقيت القاهرة)</p>
            <p>{appActivity?.state === 'active' ? 'نشاط مرصود' : appActivity?.state === 'idle' ? 'خمول مرصود' : 'الحالة غير معروفة'}</p>
            <p>{appActivity?.observed ? 'نشاط: ' + Math.floor(appActivity.activeSeconds/60) + ' د، خمول: ' + Math.floor(appActivity.idleSeconds/60) + ' د' : 'لا قياس مؤكد متاح'}</p>
            <p>بعد دقيقتين من عدم التفاعل يبدأ الخمول. القياس محدود بالتطبيق المرئي ولا يسجل محتوى الكتابة أو التطبيقات الأخرى، ولا يمثل تقييمًا للأداء.</p>
          </div>
          <div className="pt-1.5">
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => { close(); onChangePassword(); }}><KeyRound className="size-4 text-ui-muted" aria-hidden="true" />تغيير كلمة المرور</button>
            <button type="button" role="menuitem" className={menuItemClass} data-testid="numerals-toggle" onClick={() => { setNumerals(getNumerals() === 'arab' ? 'latn' : 'arab'); window.location.reload(); }}><Hash className="size-4 text-ui-muted" aria-hidden="true" />{getNumerals() === 'arab' ? 'الأرقام: عربية ١٢٣ (اضغط للتغيير إلى 123)' : 'الأرقام: لاتينية 123 (اضغط للتغيير إلى ١٢٣)'}</button>
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => { close(); onSignOut(); }}><LogOut className="size-4 text-ui-muted" aria-hidden="true" />تسجيل الخروج</button>
          </div>
        </>
      )}
    </Menu>
  );
}
