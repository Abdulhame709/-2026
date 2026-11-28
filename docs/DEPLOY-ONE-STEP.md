# النشر بخطوة واحدة — دليل عملي

> يكمل `docs/CLOUD-DEPLOYMENT.md` (الشرح الطويل). هنا الملفات الجاهزة والخطوات
> التنفيذية فقط. **لا تضع أي سر في Git**: `.env` مستثنى، والقيم الحقيقية تُدخل
> في مدير أسرار المنصة أو ملف `600` على الخادم.

## 1. ما أُضيف

| الملف | الغرض |
|---|---|
| `Dockerfile` | صورة واحدة تبني الواجهة والخادم وتخدمهما على أصل واحد |
| `.dockerignore` | استبعاد `node_modules` و`storage` والاختبارات والتوثيق من سياق البناء |
| `docker-compose.yml` | قاعدة PostgreSQL 16 + خدمة هجرات + خادم، مع أقراص دائمة |
| `.env.example` | نموذج الأسرار المطلوبة |
| `netlify.toml` | بناء الواجهة على Netlify وتمرير `/api/*` إلى خادم Leapcell |
| `backend/scripts/docker-entrypoint.sh` | هجرات تلقائية عند الإقلاع ثم تشغيل الخادم |
| `backend/src/infrastructure/storage/file-store.ts` | مخزن ملفات موحّد: قرص محلي أو قاعدة بيانات (`FILE_STORAGE=db`) |

الخادم يخدم `frontend/dist` من نفس الأصل عند وجودها (أو `SERVE_FRONTEND=1`)،
مع إعادة توجيه كل مسار غير `/api` إلى `index.html`، وكاش طويل لملفات `assets`
بلا كاش لـ`index.html` و`sw.js`. لذلك يبقى الكوكي `SameSite=Strict` بلا CORS.

**تخزين الملفات:** الكشوفات والشعار والنسخ الاحتياطية تمرّ عبر `FileStore`.
في التطوير والحاويات ذات القرص الدائم تبقى على القرص (`FILE_STORAGE=disk`،
`STORAGE_DIR=storage`). في الاستضافة ذات القرص غير الدائم (Leapcell وغيره)
اضبط `FILE_STORAGE=db` لتُخزَّن في جدول `file_blobs` داخل PostgreSQL نفسه —
فتنجو من إعادة النشر وتبقى النسخة الاحتياطية واحدة تشمل كل شيء.

## 2. تشغيل محلي كامل بالحاويات

```bash
cp .env.example .env          # ثم املأ PGPASSWORD وBACKUP_ENCRYPTION_KEY
docker compose up -d --build
curl http://localhost:3000/api/v1/health
```

- أول حساب مدير (لا تستخدم `db:seed` في الإنتاج):

```bash
docker compose exec api sh -lc "ADMIN_USERNAME=admin ADMIN_FULL_NAME='مدير النظام' \
  ADMIN_PASSWORD='<كلمة-مؤقتة-قوية>' ADMIN_CONFIRM='reconciliation/admin' \
  node --import tsx scripts/create-admin.ts --apply"
```

> إن لم تتوفر `tsx` في صورة الإنتاج، شغّل الأمر من نسخة التطوير أو أضف حزمة
> `tsx` كاعتماد إنتاج. البديل الموصى به: `npm run db:create-admin` على خادم
> فيه أدوات التطوير، ثم انسخ القاعدة/النسخة.

- الإيقاف مع الحفاظ على البيانات: `docker compose down` (لا تستخدم `-v`).
- النسخ الاحتياطي: من شاشة الإدارة أو `docker compose exec api node scripts/verify-backup.mjs`
  للتحقق، وانقل ملفات `.enc` خارج الجهاز دورياً.

## 3. النشر المجاني المعتمد: Netlify (الواجهة) + Leapcell (الخادم) + Neon (القاعدة)

المعمار: المتصفح يرى أصلاً واحداً فقط (`https://<site>.netlify.app`)، وNetlify
يخدم الملفات الثابتة ويُمرّر `/api/*` إلى Leapcell (HTTP 200 proxy). لذلك تبقى
الكوكي `SameSite=Strict` وتعمل بلا CORS.

### 3.1 الخادم على Leapcell

1. أنشئ حساب Leapcell عبر GitHub، ثم **Create Service** من المستودع.
2. الإعدادات:
   - Root Directory: `backend`
   - Runtime: Node.js (22)
   - Build: `npm ci && npm run build`
   - Start: `node scripts/migrate.mjs && node dist/server.js`
   - Port: `3000`
3. متغيرات البيئة (Secrets):

```
DATABASE_URL=postgresql://...neon.tech/neondb?sslmode=require
BACKUP_ENCRYPTION_KEY=<64 حرفاً ست عشرياً — نفسه المحفوظ خارج المنصة>
FILE_STORAGE=db
STORAGE_DIR=/tmp/storage
SERVE_FRONTEND=0
TRUST_PROXY=true
PUBLIC_ORIGINS=https://<site>.netlify.app
NODE_ENV=production
```

> الكتابة على Leapcell متاحة في `/tmp` فقط؛ لذلك `FILE_STORAGE=db` إلزامي
> (الكشوفات والشعار والنسخ في `file_blobs`). `STORAGE_DIR=/tmp/storage` يبقى
> لملفات OCR المؤقتة (نماذج tesseract) القابلة لإعادة التوليد.
> الهجرات تعمل عند الإقلاع، وجدول `file_blobs` يأتي من `006_file_blobs.sql`.

### 3.2 الواجهة على Netlify

1. اربط المستودع (Deploy key) واضبط Build command `cd frontend && npm ci && npm run build`،
   Publish directory `frontend/dist` — كلها في `netlify.toml`.
2. ضع نطاق خدمة Leapcell في `netlify.toml` بدل `REPLACE-WITH-LEAPCELL-HOST`:

```toml
[[redirects]]
  from = "/api/*"
  to = "https://<service>.leapcell.dev/api/:splat"
  status = 200
  force = true
```

3. أعد النشر، ثم افتح `https://<site>.netlify.app/api/v1/health`.

### 3.3 حدود يجب معرفتها

- Leapcell Hobby: نحو 15 دقيقة لكل طلب، رفع حتى 100MB، استجابة حتى 5MB،
  وحصة ساعات تشغيل شهرية محدودة. لا تُشغّل الخدمة بلا حاجة.
- خطة Neon المجانية: تُجمَّد القاعدة عند تجاوز الحد — راقبها ولا تعتمد عليها
  لبيانات مالية حقيقية قبل الترقية.
- Render: كل محاولات الخطة المجانية تعيد `402 Payment Required` حالياً؛ لا تعتمد عليه.

## 4. نشر على VPS (بديل بلا حاويات)

اتبع `docs/CLOUD-DEPLOYMENT.md` القسم 3 كما هو (Node + PostgreSQL + Caddy).
الفرق الوحيد أن `backend/src/server.ts` صار قادراً على خدمة الواجهة بنفسه،
فيمكن الاستغناء عن كتلة `root * /srv/mushabaka/frontend/dist` في Caddy
واستخدام `reverse_proxy 127.0.0.1:3000` لكل المسارات مع `SERVE_FRONTEND=1`.

## 5. قائمة تحقق بعد النشر

- [ ] `/api/v1/health` يعيد `{"status":"ok","db":"up"}` عبر HTTPS فقط.
- [ ] فتح `/login` ثم `/sessions` يعمل بلا 404 (توجيه SPA).
- [ ] الكوكي: `Secure`, `HttpOnly`, `SameSite=Strict`.
- [ ] رفع كشف CSV/PDF ثم اعتماده، وتنزيل تقرير.
- [ ] إنشاء نسخة `.enc` ثم بروفة استعادة على قاعدة مؤقتة.
- [ ] في السحابة: `FILE_STORAGE=db`، وبقاء الملفات بعد إعادة نشر الخدمة.
- [ ] محلياً/الحاويات: `storage/` على قرص دائم، والمنافذ 5432/3000 غير مفتوحة للإنترنت.
- [ ] تدوير كلمة `admin` الأولى، وإبطال أي جلسات تجريبية.
