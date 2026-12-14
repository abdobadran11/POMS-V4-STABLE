// INTEGRATION POINT (print centre ↔ UI simplification).
// The old letters screen (LetterBuilderView) stays in the code and keeps its routes; it is only HIDDEN. The UI-simplification branch owns the switch «showLegacyUi» (UiFlagsContext).
// On this branch that context does not exist yet, so the old screen is reachable through a local switch (a browser-side value, used by the old test suites). When the two branches are merged, replace the body of
// this one function by:    return useUiFlags().showLegacyUi;     (import { useUiFlags } from '../../context/UiFlagsContext')
export function useShowLegacyLetters(): boolean {
  try { return window.localStorage.getItem('poms_show_legacy_ui') === '1'; } catch { return false; }
}
