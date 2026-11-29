import assert from 'node:assert/strict';
import handler, { analyze, sampleText, validateExtraction } from '../../netlify/functions/analyze.mjs';

/**
 * اختبارات الشريحة الرفيعة بلا شبكة: MOCK_AI=1 يستبدل استخراج Gemini بمحلّل محلي
 * يقرأ كشف المثال نفسه — فتختبر القواعد والتحقق والمطابقة والسيناريوهات الثلاثة.
 */
process.env.MOCK_AI = '1';

const supplierId = 'noor';
const period = '2026-10';

const run = (text) => analyze({ supplierId, period, text });

// ===== 1) السيناريو العادي =====
{
  const { status, body } = await run(sampleText());
  assert.equal(status, 200, JSON.stringify(body).slice(0, 400));
  assert.equal(body.ok, true);
  assert.equal(body.statement.lineCount, 9);
  assert.equal(body.matchedCount, 7);
  assert.equal(body.differences.length, 3, 'ثلاثة فروق منطقية: بند ناقص، مبلغ مختلف، إشعار دائن');
  const types = body.differences.map((d) => d.type).sort();
  assert.deepEqual(types, ['amount_mismatch', 'ledger_only', 'statement_only']);
  assert.equal(body.totalsDifference, 230000, 'رصيد الكشف أعلى من الدفتر بـ230,000 (فروق غير مسجلة)');
  const mismatch = body.differences.find((d) => d.type === 'amount_mismatch');
  assert.equal(Math.abs(mismatch.delta), 10000);
  assert.ok(mismatch.explanation.length > 10, 'لكل فرق شرح عربي');
  assert.ok(mismatch.action.length > 5, 'لكل فرق إجراء مقترح');
  const missing = body.lines.find((l) => l.reference === 'INV-1005');
  assert.equal(missing.status, 'statement_only');
  console.log('PASS normal: 7 matched, 3 differences, 230,000 gap');
}

// ===== 2) السيناريو الحدّي: كشف مطابق تماماً =====
{
  const text = [
    'كشف حساب مورد',
    'المورد: مؤسسة النور للتوريدات',
    'الفترة: 2026-10-01 إلى 2026-10-31',
    'العملة: YER',
    'الرصيد الافتتاحي: 0.00',
    '',
    'التاريخ | المرجع | البيان | مدين | دائن',
    '2026-10-02 | INV-1001 | فاتورة توريد أرز | 1,250,000.00 | 0.00',
    '2026-10-05 | INV-1002 | فاتورة توريد سكر | 640,500.00 | 0.00',
    '2026-10-09 | PAY-9001 | سداد دفعة أولى | 0.00 | 500,000.00',
    '2026-10-12 | INV-1003 | فاتورة توريد زيت | 980,000.00 | 0.00',
    '2026-10-15 | INV-1004 | فاتورة توريد دقيق | 320,750.00 | 0.00',
    '2026-10-19 | PAY-9002 | سداد دفعة ثانية | 0.00 | 310,000.00',
    '2026-10-27 | INV-1006 | فاتورة توريد شاي | 88,400.00 | 0.00',
    '2026-10-30 | PAY-9003 | سداد دفعة ثالثة | 0.00 | 200,000.00',
    '2026-10-31 | CN-7001 | إشعار دائن خصم كمية | 0.00 | 75,000.00',
    '',
    'الرصيد الختامي: 2,194,650.00',
  ].join('\n');
  const { status, body } = await run(text);
  assert.equal(status, 200, JSON.stringify(body).slice(0, 400));
  assert.equal(body.differences.length, 0, 'لا فروق حين يطابق الكشف الدفتر');
  assert.equal(body.totalsDifference, 0);
  assert.equal(body.matchedCount, 9);
  console.log('PASS edge: zero differences, totals match to the cent');
}

// ===== 3) سيناريو الفشل: كشف غير متوازن =====
{
  const broken = sampleText().replace('الرصيد الختامي: 2,424,650.00', 'الرصيد الختامي: 2,436,650.00');
  const { status, body } = await run(broken);
  assert.equal(status, 422);
  assert.equal(body.code, 'EXTRACTION_INVALID');
  assert.ok(body.details.some((detail) => detail.includes('غير متوازن')), 'رسالة الفرق الحسابي واضحة');
  console.log('PASS failure: unbalanced statement rejected with a clear Arabic message');
}

// ===== 4) تحقق المدخلات =====
{
  const short = await run('قصير');
  assert.equal(short.status, 422);
  assert.equal(short.body.code, 'TEXT_TOO_SHORT');

  const badPeriod = await analyze({ supplierId, period: '2026-13', text: sampleText() });
  assert.equal(badPeriod.status, 422);
  assert.equal(badPeriod.body.code, 'PERIOD_INVALID');

  const badSupplier = await analyze({ supplierId: 'unknown', period, text: sampleText() });
  assert.equal(badSupplier.status, 422);
  assert.equal(badSupplier.body.code, 'SUPPLIER_REQUIRED');

  const outside = sampleText().replace('2026-10-02', '2026-12-02');
  const validation = validateExtraction(
    { openingBalance: 0, closingBalance: 2424650, lines: [{ date: '2026-12-02', reference: 'X', description: 'بند', debit: 10, credit: 0 }] },
    { period, text: outside },
  );
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error) => error.includes('خارج فترة')));
  console.log('PASS validation: required fields, period, and date window enforced');
}

// ===== 5) المكوّن الذكي غير مهيأ =====
{
  delete process.env.MOCK_AI;
  delete process.env.GEMINI_API_KEY;
  const { status, body } = await run(sampleText());
  assert.equal(status, 503);
  assert.equal(body.code, 'AI_NOT_CONFIGURED');
  process.env.MOCK_AI = '1';
  console.log('PASS config: missing GEMINI_API_KEY yields a clear 503, not a fake result');
}

// ===== 6) المسار HTTP نفسه (Netlify Function v2) =====
{
  const url = 'https://demo.test/demo/api/analyze';
  const sampleResponse = await handler(new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'sample' }),
  }));
  assert.equal(sampleResponse.status, 200);
  const sampleBody = await sampleResponse.json();
  assert.ok(sampleBody.text.includes('مؤسسة النور للتوريدات'));

  const analyzeResponse = await handler(new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ supplierId, period, text: sampleBody.text }),
  }));
  assert.equal(analyzeResponse.status, 200);
  const analyzeBody = await analyzeResponse.json();
  assert.equal(analyzeBody.differences.length, 3);
  assert.equal(analyzeBody.supplier.nameAr, 'مؤسسة النور للتوريدات');
  console.log('PASS http: sample + analyze through the Netlify function handler');
}

console.log('\nALL PASS: thin-slice rules, AI contract, and the three scenarios');
