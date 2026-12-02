import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';

const themeKey = 'poms_theme';
const ThemeContext = createContext({ dark: false, toggle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem(themeKey);
      return saved ? saved === 'dark' : ['poms_c3_dark', 'dms_dark'].some((key) => localStorage.getItem(key) === '1');
    } catch {
      return false;
    }
  });

  useLayoutEffect(() => {
    const theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.pomsTheme = theme;
    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      // The theme remains available for the current session.
    }
  }, [dark]);

  return <ThemeContext.Provider value={{ dark, toggle: () => setDark((current) => !current) }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { dark, toggle } = useTheme();
  return (
    <button type="button" className={`poms-theme-toggle no-print ${className}`} aria-label="الوضع الداكن للنظام" aria-pressed={dark} title={dark ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'} onClick={toggle}>
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
