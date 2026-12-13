// إعداد البناء. يُستبدل هذا الملف عند البناء (tools/build.mjs). الافتراضي في شجرة المصدر: نموذج صناعي.
// profile = synthetic: لا يقبل إلا مكتبًا يبدأ بـ synthetic- ومصدرًا نسبيًا داخل ./fixtures/، ولا ربط حي مهما كانت الحزمة.
// profile = production: لا ربط حي ما لم يكن liveEnabled صريحًا (لا يُفعَّل قبل اعتماد المالك وحسم العقد).
export const BUILD = Object.freeze({ profile: 'synthetic', liveEnabled: false });
