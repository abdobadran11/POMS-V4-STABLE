// Egyptian national ID (14 digits): [century 2|3][YYMMDD][governorate 2][serial 3][gender digit][check digit].
// Birth date + gender are only SUGGESTED from a structurally valid number (the user reviews them); nothing is inferred from names, photos or guesses.
export interface NidInfo { valid: boolean; reason?: string; birthDate?: string; gender?: 'male' | 'female' }
const AR = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
export function parseNid(raw: string, today = new Date()): NidInfo {
  const n = AR(String(raw ?? '')).replace(/\s+/g, ''); if (!/^\d{14}$/.test(n)) return { valid: false, reason: 'الرقم القومي يجب أن يكون 14 رقماً' };
  const c = n[0]; if (c !== '2' && c !== '3') return { valid: false, reason: 'رقم القرن غير صحيح' };
  const y = (c === '2' ? 1900 : 2000) + Number(n.slice(1, 3)); const m = Number(n.slice(3, 5)); const d = Number(n.slice(5, 7));
  const dt = new Date(Date.UTC(y, m - 1, d)); if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return { valid: false, reason: 'تاريخ الميلاد داخل الرقم غير صحيح' };
  if (dt.getTime() > today.getTime()) return { valid: false, reason: 'تاريخ الميلاد في المستقبل' };
  return { valid: true, birthDate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, gender: Number(n[12]) % 2 === 1 ? 'male' : 'female' };
}
/** Age in whole years on `today` (Cairo calendar day is close enough for a service file). */
export function ageOn(birth: string | Date | null | undefined, today = new Date()): number | null {
  if (!birth) return null; const b = typeof birth === 'string' ? new Date(`${birth.slice(0, 10)}T00:00:00Z`) : birth; if (Number.isNaN(b.getTime())) return null;
  let a = today.getUTCFullYear() - b.getUTCFullYear(); const md = today.getUTCMonth() - b.getUTCMonth(); if (md < 0 || (md === 0 && today.getUTCDate() < b.getUTCDate())) a--; return a < 0 ? null : a;
}
