import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';

const themeKey = 'poms_theme';
const skinKey = 'poms_skin';
export type Skin = 'premium' | 'classic';
const ThemeContext = createContext<{ dark: boolean; toggle: () => void; skin: Skin; setSkin: (s: Skin) => void }>({ dark: false, toggle: () => {}, skin: 'premium', setSkin: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem(themeKey);
      return saved ? saved === 'dark' : ['poms_c3_dark', 'dms_dark'].some((key) => localStorage.getItem(key) === '1');
    } catch {
      return false;
    }
  });

  // «المظهر»: the luxury identity is the default; «كلاسيكي» brings back the earlier colours (tokens.css, html[data-poms-skin="classic"]). Per device, like the dark switch.
  const [skin, setSkinState] = useState<Skin>(() => { try { return localStorage.getItem(skinKey) === 'classic' ? 'classic' : 'premium'; } catch { return 'premium'; } });
  useLayoutEffect(() => {
    if (skin === 'classic') document.documentElement.dataset.pomsSkin = 'classic'; else delete document.documentElement.dataset.pomsSkin;
    try { localStorage.setItem(skinKey, skin); } catch { /* the choice lasts for this session */ }
  }, [skin]);

  useLayoutEffect(() => {
    const theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.pomsTheme = theme;
    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      // The theme remains available for the current session.
    }
  }, [dark]);

  return <ThemeContext.Provider value={{ dark, toggle: () => setDark((current) => !current), skin, setSkin: setSkinState }}>{children}</ThemeContext.Provider>;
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
