# POMS — Windows T01: حزمة مختبر
- المستودع: abdobadran11/POMS-V4-STABLE
- الفرع: fix/v4.3-baseline
- الالتزام المختبر: 049c63cbe0a1e1e9aff4a7c2fec9cb986de1c4b9
- شجرة المصدر: d10291c1aea5762075c3c34f8b651236026deee7
- الالتزام المحلي الذي يحمل نفس الشجرة: e3b14637cf1630e48997749509aaae1595de0b00 (هو الرقم المضمّن المختصر داخل الملفات e3b14637cf16).
- إصدار البرنامج: 4.2.0-rc.3؛ حزمة اختبار T01 وليست إصدار 4.3.0 أو إصدار إنتاج.
- GitHub Actions السابق: https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024 (static + 11 مرحلة ناجحة).
- Full Gate اليدوية: https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49038109222 (المصدر نفسه مع تقرير توثيق إضافي، head 9b10e7529413a682e95f917de1d8471c2bc8522e). راجع الرابط لمعرفة النتيجة النهائية.

## المحتويات
1. POMS-Server-Setup.exe: المثبت الكامل (اسمه الأصلي POMS-Setup.exe).
2. POMS-Client-Setup.exe: مثبت الموظف.
3. POMS-Update.exe: مثبت التحديث.
4. POMS-Update-4.2.0-rc.3.zip: التحديث الموقّع داخليًا، استخدم أحد خياري التحديث فقط.
5. SHA256SUMS.txt وSHA256SUMS.sig والمفتاح العام: تحقق منفصل من ملفات التسليم.
6. BUILD.log وVERIFICATION.log وWINDOWS-10-11-CHECKLIST-AR.md ودليل HTML.

## التحقق
- نجاح بناء NSIS على Linux مع اعتماد حزم runtime المثبتة مسبقًا وقرّاء ويندوز مستخرجين من تحديث موقّع سابق مطابق لـ reader lock.
- فحص SHA256 لكل الملفات التنفيذية وحزمة ZIP.
- 3794 ملف بناء تطابقت مع الملفات الفعلية بعد استخراج مثبت السيرفر. فحص الأنماط الحساسة للمثبتات الثلاثة لم يجد تطابقات (فحص محدود، لا يضمن غياب جميع الأسرار أو العيوب).
- التحديث المضمّن في EXE مطابق لحزمة ZIP المستقلة؛ تحقق Ed25519 و2234 بصمة ملف، رفض تعديل payload ورفض تحديث إلى نفس رقم الإصدار.
- لا Authenticode في الملفات EXE الثلاثة؛ تحذيرات SmartScreen ممكنة. لم يتم شراء شهادة أو توقيع EXE.
- تحذيرات البناء: متغيرات NSIS غير مستخدمة ومفتاح LegalCopyright اختياري غير موجود في موارد عربية؛ لم تمنع البناء.
- **لم تُنفذ** مصفوفة Windows 10/11 على أجهزة مستقلة، ولا طباعة فعلية. لا تعتبر الحزمة صالحة للإنتاج حتى تتم هذه الاختبارات ويعتمد مركز التنسيق.
- لا تغييرات في main أو الإنتاج أو V5، ولم يبدأ T02؛ لم تُرفع الحزمة أو بيانات المكتب إلى GitHub.

## SHA-256 للملفات التنفيذية

```text
0cfe7600fd73c966abb7fd6f9db7ce6fb5282985b93eb1d2a5f780044394d8df  POMS-Server-Setup.exe
4eeb5ceb273b3afd772151e7b5aa4b1bcf42d4c38f4cf7845cf29b1201156f88  POMS-Client-Setup.exe
d6cd3a903fdc31117deda303cdeaf3c8c6880355363f05a7801f8470863464fc  POMS-Update.exe
f4d9b9376dde66da4e68e84d3198d95e27cd9d3222b0b9ba811f2a36a63aa7e0  POMS-Update-4.2.0-rc.3.zip
```

## SHA-256 لأرشيف التسليم المحلي

```text
56d856fbd52757f11efb5735276b159f1e7e7195d2c386caab5e9293fde65298  POMS-WINDOWS-T01-4.2.0-rc.3.zip
```

[مصفوفة قبول Windows](T01-WINDOWS-CHECKLIST-AR.md).

حالة T01: مفتوحة؛ لا بدء T02 حتى قرار المركز أو موافقة المالك.
