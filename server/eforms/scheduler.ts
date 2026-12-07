// Periodic sync: a light tick (default 60 s) picks the forms whose next_run_at has come and syncs them ONE AT A TIME (no parallel load on a slow office PC).
// Failures reschedule themselves with back-off (sync.ts), so when the internet comes back the next due retry runs by itself. POMS_EFORMS_SCHEDULER=off disables it.
import { q } from '../dms/store.ts';
import { markInterruptedRuns, syncForm } from './sync.ts';

let timer: NodeJS.Timeout | null = null; let busy = false;
export async function schedulerTick(): Promise<number> {
  if (busy) return 0; busy = true; let ran = 0;
  try {
    const due = await q<{ id: string }>(`SELECT f.id FROM ef_forms f JOIN ef_credentials c ON c.id = f.credential_id AND c.revoked_at IS NULL
      WHERE f.enabled AND f.status <> 'disconnected' AND f.interval_minutes > 0 AND (f.next_run_at IS NULL OR f.next_run_at <= now()) ORDER BY f.next_run_at NULLS FIRST LIMIT 3`);
    for (const f of due) { await syncForm(f.id, 'auto').catch((e) => console.warn('[POMS] e-forms auto sync failed:', String(e?.message ?? e).slice(0, 120))); ran++; }
  } finally { busy = false; }
  return ran;
}
export function startEformsScheduler() {
  if (timer || process.env.POMS_EFORMS_SCHEDULER === 'off') return;
  void markInterruptedRuns();
  const ms = Number(process.env.POMS_EFORMS_TICK_MS) >= 200 ? Number(process.env.POMS_EFORMS_TICK_MS) : 60_000;
  timer = setInterval(() => { void schedulerTick().catch(() => undefined); }, ms); timer.unref?.();
}
