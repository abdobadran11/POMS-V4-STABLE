// base64url صارم: بلا حشو '='، أبجدية url-safe فقط، وترميز قانوني وحيد (يرفض البتات الزائدة غير الصفرية).
const RE = /^[A-Za-z0-9_-]*$/;

export function encode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decode(str) {
  if (typeof str !== 'string' || !RE.test(str) || str.length % 4 === 1) {
    throw new TypeError('base64url غير صالح');
  }
  const std = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(std);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (encode(out) !== str) throw new TypeError('base64url غير قانوني');
  return out;
}
