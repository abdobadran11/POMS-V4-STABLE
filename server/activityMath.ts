// Whole seconds measured by server; client clocks and client durations are never accepted.
export const PULSE_MS = 20_000;
export const MAX_GAP_MS = 35_000;
export const IDLE_MS = 120_000;
export type Span = [number, number];
export type ActivityState = 'active' | 'idle' | 'unknown';
export interface Pulse { seq: number; visible: boolean; interacted: boolean; continuous: boolean }
export interface Checkpoint { seq: number; wall: number; mono: number; visible: boolean; visibleSince: number; lastInput: number | null }
export function transition(previous: Checkpoint | undefined, pulse: Pulse, wall: number, mono: number) {
  if (previous && pulse.seq <= previous.seq) return null;
  const delta = previous ? wall - previous.wall : 0;
  const continuous = !!previous && pulse.seq === previous.seq + 1 && pulse.continuous && previous.visible && pulse.visible
    && delta > 0 && delta <= MAX_GAP_MS && mono > previous.mono && Math.abs(delta - (mono - previous.mono)) <= 1000;
  const lastInput = pulse.visible && pulse.interacted ? wall : continuous ? previous!.lastInput : null;
  const visibleSince = continuous ? previous!.visibleSince : wall;
  const next: Checkpoint = { seq: pulse.seq, wall, mono, visible: pulse.visible, visibleSince, lastInput };
  // No inference from a single pulse or across a discontinuity. Input only becomes effective on receipt.
  const spans: Array<{ state: 'active' | 'idle'; span: Span }> = [];
  if (continuous) {
    const a = Math.floor(previous!.wall / 1000), b = Math.floor(wall / 1000);
    const cut = previous!.lastInput === null ? a : Math.max(a, Math.min(b, Math.floor((previous!.lastInput + IDLE_MS) / 1000)));
    if (cut > a) spans.push({ state: 'active', span: [a, cut] });
    // A focused tab with no input starts as unknown, then becomes idle after the same threshold.
    const idleStart = previous!.lastInput === null ? Math.max(a, Math.floor((previous!.visibleSince + IDLE_MS) / 1000)) : cut;
    // A new interaction may have happened anywhere between samples: never call the ambiguous portion idle.
    if (b > idleStart && !pulse.interacted) spans.push({ state: 'idle', span: [idleStart, b] });
  }
  return { next, spans };
}
export function union(spans: Span[]): Span[] {
  const result: Span[] = [];
  for (const [a, b] of spans.filter(([a,b]) => b > a).sort((x,y) => x[0] - y[0] || x[1] - y[1])) {
    const last = result.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else result.push([a,b]);
  }
  return result;
}
export function seconds(spans: Span[]) { return spans.reduce((sum, [a,b]) => sum + b-a, 0); }
// Active always wins overlaps. Unknown is not billed as work or idle.
export function aggregate(active: Span[], idle: Span[]) {
  const a = union(active), i = union(idle), observed = seconds(union([...a,...i]));
  return { active: a, idle: i, activeSeconds: seconds(a), idleSeconds: observed - seconds(a), observedSeconds: observed };
}
