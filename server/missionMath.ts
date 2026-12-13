export type MissionStatus = 'pending'|'approved'|'running'|'submitted'|'completed'|'rejected'|'cancelled';
export type MissionAction = 'approve'|'reject'|'start'|'submit'|'complete'|'cancel'|'correct'|'close_stale';
export function nextMissionState(status: MissionStatus, action: MissionAction, owns: boolean, manages: boolean): MissionStatus | null {
  if (action === 'start' && owns && status === 'approved') return 'running';
  if (action === 'submit' && owns && status === 'running') return 'submitted';
  if (action === 'cancel' && owns && status === 'pending') return 'cancelled';
  if (!manages || owns) return null;
  if (action === 'approve' && status === 'pending') return 'approved';
  if (action === 'reject' && status === 'pending') return 'rejected';
  if (action === 'complete' && status === 'submitted') return 'completed';
  // The employee forgot to record the return: a manager (never the owner of the mission) records the true return time, with a reason; the result then goes through the normal review.
  if (action === 'close_stale' && status === 'running') return 'submitted';
  if (action === 'cancel' && ['pending','approved','running','submitted'].includes(status)) return 'cancelled';
  if (action === 'correct' && ['submitted','completed'].includes(status)) return status;
  return null;
}
export const MAX_MISSION_MS=72*3600000;
export function validMissionRange(a: Date,b: Date){return Number.isFinite(+a)&&Number.isFinite(+b)&&+b>+a&&+b-+a<=MAX_MISSION_MS;}
export function cairoInstant(value: string): Date|null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const d=new Date(value); if(!Number.isFinite(+d))return null;
  const expected=value.slice(0,16);
  const zone=value.endsWith('Z')?'UTC':'Africa/Cairo';
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`===expected?d:null;
}
