# النشر الحيّ — وفاق الموردين

آخر تحديث: 2026-11-30

## الروابط

| المكوّن | الرابط |
| --- | --- |
| واجهة المنتج | https://wafaq-almawridin.netlify.app |
| تسجيل الدخول | https://wafaq-almawridin.netlify.app/login |
| الشريحة الرفيعة | https://wafaq-almawridin.netlify.app/demo |
| واجهة برمجة المنتج (Express) | https://wafaq-almawridin-api.vercel.app |
| فحص صحة الخادم | https://wafaq-almawridin-api.vercel.app/kaithhealth |

## المعمارية المعتمدة

```
المتصفح
  │  (أصل واحد: نطاق Netlify)
  ▼
Netlify — واجهة Vite (frontend/dist) + /demo
  │  /api/*  ← تمرير (netlify.toml، قبل قاعدة SPA)
  ▼
Vercel — Express داخل دالة serverless (backend/api/index.js)
  │
  ▼
Neon Postgres (ap-southeast-1) — البيانات + ملفات file_blobs
```

- الأصل واحد من منظور المتصفح، لذا تبقى الكوكيز `SameSite=Strict` صالحة بلا CORS.
- لا قرص دائم على الاستضافة: `FILE_STORAGE=db` يخزّن المرفقات في جدول `file_blobs`.
- بناء Vercel يشغّل الترحيلات تلقائياً: `npm run build && node scripts/migrate.mjs`.

## متغيرات البيئة على Vercel

| المتغير | القيمة |
| --- | --- |
| `DATABASE_URL` | سلسلة اتصال Neon (pooler، `sslmode=require`) |
| `BACKUP_ENCRYPTION_KEY` | مفتاح تشفير النسخ (64 حرفاً سداسياً) — يُحفظ خارج المستودع |
| `FILE_STORAGE` | `db` |
| `SERVE_FRONTEND` | `0` (الواجهة تُخدَم من Netlify) |
| `TRUST_PROXY` | `true` |
| `PUBLIC_ORIGINS` | `https://wafaq-almawridin.netlify.app` |
| `NODE_ENV` | `production` |

## إعادة النشر

1. **الخادم:** أي دفع إلى `main` ينشر تلقائياً على Vercel (تكامل GitHub App).
2. **الواجهة:** Netlify غير موصول بتطبيق GitHub، لذلك يعمل `.github/workflows/deploy-netlify.yml`
   تلقائياً بعد نجاح CI على `main` ويستدعي Build Hook.
   - لبناء يدوي فوري: `curl -X POST -d '{}' https://api.netlify.com/build_hooks/6b0ca205915fdd5db2b04a5d`
3. **الشريحة الرفيعة:** تُبنى مع الواجهة (نسخ `demo/index.html` + دالة `netlify/functions/analyze.mjs`).

## تحقق بعد كل نشر

```bash
curl -fsS https://wafaq-almawridin-api.vercel.app/kaithhealth
curl -fsS -X POST https://wafaq-almawridin.netlify.app/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<كلمة المرور>"}'
curl -fsS 'https://wafaq-almawridin.netlify.app/demo/api/analyze?action=sample'
```

## حدود يجب معرفتها

- دالة Vercel: مهلة 60 ثانية وذاكرة 1 غيغابايت. العمليات الثقيلة (OCR لملف كبير) قد تتجاوز المهلة.
- الرفع يمر عبر تمرير Netlify؛ الملفات الكبيرة جداً قد ترفضها الحافة. الحد الحالي للخادم 10 ميغابايت للطلب.
- الشريحة الرفيعة تعمل بقواعد حتمية؛ المكوّن الذكي الحقيقي يحتاج `GEMINI_API_KEY` في Netlify.
- حساب Vercel على خطة Hobby (مجانية، بلا بطاقة).

## تنظيف مطلوب

- مشروع Vercel إضافي باسم `2026` أُنشئ أثناء المحاولات الأولى؛ يمكن حذفه من لوحة Vercel
  (Settings → Delete Project) إن لم يُرغب في بقاء نشر مزدوج.
