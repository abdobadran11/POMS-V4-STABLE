// RFC 8785 (JCS) لمجموعة القيم المسموحة في العقد: null، منطقي، نص، عدد صحيح آمن، مصفوفة، كائن.
// أي عدد عشري أو undefined أو دالة يرفع خطأ بدل أن يُسلسل بصمت.
export function canonicalize(v) {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string':
      return JSON.stringify(v);
    case 'boolean':
      return v ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(v)) throw new TypeError('JCS: عدد غير صحيح غير مسموح في العقد');
      return String(v);
    case 'object': {
      if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']';
      const keys = Object.keys(v).sort(); // ترتيب وحدات UTF-16 كما يتطلب RFC 8785
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
    }
    default:
      throw new TypeError('JCS: نوع غير مدعوم');
  }
}

export const utf8 = (s) => new TextEncoder().encode(s);
