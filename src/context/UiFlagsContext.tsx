import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiRequest } from '../lib/api';
import { useAuth } from './AuthContext';

interface UiFlagsValue { showLegacyUi: boolean; loaded: boolean; setShowLegacyUi: (on: boolean) => Promise<void> }
const Ctx = createContext<UiFlagsValue>({ showLegacyUi: false, loaded: false, setShowLegacyUi: async () => undefined });

/** Office-wide interface switches (GET /api/ui-flags). Older screens stay in the code and the data; this decides whether menus and tabs show them (default: hidden). */
export function UiFlagsProvider({ children }: { children: ReactNode }) {
  const { employee } = useAuth();
  const [flags, setFlags] = useState({ showLegacyUi: false, loaded: false });
  useEffect(() => {
    if (!employee) { setFlags({ showLegacyUi: false, loaded: false }); return; }
    let on = true;
    apiRequest<{ showLegacyUi: boolean }>('/api/ui-flags').then((f) => { if (on) setFlags({ showLegacyUi: f.showLegacyUi === true, loaded: true }); }).catch(() => { if (on) setFlags({ showLegacyUi: false, loaded: true }); });
    return () => { on = false; };
  }, [employee?.uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const setShowLegacyUi = useCallback(async (on: boolean) => {
    const f = await apiRequest<{ showLegacyUi: boolean }>('/api/ui-flags', { method: 'PUT', body: JSON.stringify({ showLegacyUi: on }) });
    setFlags({ showLegacyUi: f.showLegacyUi === true, loaded: true });
  }, []);
  const value = useMemo(() => ({ ...flags, setShowLegacyUi }), [flags, setShowLegacyUi]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useUiFlags = () => useContext(Ctx);
