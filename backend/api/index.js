/**
 * نقطة دخول Vercel (serverless) — تستورد تطبيق Express المبني في dist/server.js.
 * لا منفذ ولا listen: Vercel يشغّل الدالة عند الطلب. البناء:
 *   npm run build && node scripts/migrate.mjs
 * ثم تُمرَّر كل المسارات إلى هذه الدالة (vercel.json).
 */
import app from '../dist/server.js';

export default app;
