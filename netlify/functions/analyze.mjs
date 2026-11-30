/**
 * الشريحة الرفيعة لـ«وفاق الموردين» — المكوّن الذكي + قواعد المطابقة.
 *
 * المسار: /demo/api/analyze  (Netlify Function v2 — بلا أي حزم خارجية)
 * الدور: يستقبل كشف مورد نصياً، يستخرجه المكوّن الذكي (Gemini) بصيغة JSON،
 *        ثم يتحقق منه حسابياً ويطابقه مع دفتر تجريبي بقاعدة «لا تسامح في المبالغ»،
 *        ثم يطلب من المكوّن الذكي شرح الفروق. كل البيانات اصطناعية.
 *
 * متغيرات البيئة: GEMINI_API_KEY (إلزامي)، GEMINI_MODEL (اختياري)،
 *                MOCK_AI=1 (لاختبارات محلية بلا شبكة).
 */

const SUPPLIERS = [
  { id: 'noor', nameAr: 'مؤسسة النور للتوريدات', currency: 'YER' },
];

/** دفتر الشركة التجريبي — القيود التي سُجلت فعلاً (بيانات اصطناعية) */
const LEDGER = [
  { date: '2026-10-02', reference: 'INV-1001', description: 'فاتورة توريد أرز', debit: 1250000, credit: 0 },
  { date: '2026-10-05', reference: 'INV-1002', description: 'فاتورة توريد سكر', debit: 640500, credit: 0 },
  { date: '2026-10-09', reference: 'PAY-9001', description: 'سداد دفعة أولى', debit: 0, credit: 500000 },
  { date: '2026-10-12', reference: 'INV-1003', description: 'فاتورة توريد زيت', debit: 980000, credit: 0 },
  { date: '2026-10-15', reference: 'INV-1004', description: 'فاتورة توريد دقيق', debit: 320750, credit: 0 },
  { date: '2026-10-19', reference: 'PAY-9002', description: 'سداد دفعة ثانية', debit: 0, credit: 310000 },
  { date: '2026-10-27', reference: 'INV-1006', description: 'فاتورة توريد شاي', debit: 88400, credit: 0 },
  { date: '2026-10-30', reference: 'PAY-9003', description: 'سداد دفعة ثالثة', debit: 0, credit: 200000 },
  { date: '2026-10-31', reference: 'CN-7001', description: 'إشعار دائن خصم كمية', debit: 0, credit: 75000 },
];

/** بنود كشف المورد التجريبي (ما وصل من المورد) */
const STATEMENT_LINES = [
  { date: '2026-10-02', reference: 'INV-1001', description: 'فاتورة توريد أرز', debit: 1250000, credit: 0 },
  { date: '2026-10-05', reference: 'INV-1002', description: 'فاتورة توريد سكر', debit: 640500, credit: 0 },
  { date: '2026-10-09', reference: 'PAY-9001', description: 'سداد دفعة أولى', debit: 0, credit: 500000 },
  { date: '2026-10-12', reference: 'INV-1003', description: 'فاتورة توريد زيت', debit: 980000, credit: 0 },
  { date: '2026-10-15', reference: 'INV-1004', description: 'فاتورة توريد دقيق', debit: 320750, credit: 0 },
  { date: '2026-10-19', reference: 'PAY-9002', description: 'سداد دفعة ثانية', debit: 0, credit: 300000 },
  { date: '2026-10-22', reference: 'INV-1005', description: 'فاتورة توريد معلبات', debit: 145000, credit: 0 },
  { date: '2026-10-27', reference: 'INV-1006', description: 'فاتورة توريد شاي', debit: 88400, credit: 0 },
  { date: '2026-10-30', reference: 'PAY-9003', description: 'سداد دفعة ثالثة', debit: 0, credit: 200000 },
];

const PERIOD = '2026-10';
const MAX_TEXT = 4000;

const round2 = (n) => Math.round(n * 100) / 100;
const sum = (rows, key) => round2(rows.reduce((total, row) => total + Number(row[key] || 0), 0));
const amountText = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function sampleText() {
  const opening = 0;
  const debit = sum(STATEMENT_LINES, 'debit');
  const credit = sum(STATEMENT_LINES, 'credit');
  const closing = round2(opening + debit - credit);
  const rows = STATEMENT_LINES.map((line) =>
    `${line.date} | ${line.reference} | ${line.description} | ${amountText(line.debit)} | ${amountText(line.credit)}`);
  return [
    'كشف حساب مورد',
    'المورد: مؤسسة النور للتوريدات',
    'الفترة: 2026-10-01 إلى 2026-10-31',
    'العملة: YER',
    `الرصيد الافتتاحي: ${amountText(opening)}`,
    '',
    'التاريخ | المرجع | البيان | مدين | دائن',
    ...rows,
    '',
    `الرصيد الختامي: ${amountText(closing)}`,
  ].join('\n');
}

export function sampleLedger() {
  return {
    opening: 0,
    closing: round2(sum(LEDGER, 'debit') - sum(LEDGER, 'credit')),
    debitTotal: sum(LEDGER, 'debit'),
    creditTotal: sum(LEDGER, 'credit'),
    lines: LEDGER,
  };
}

/** الأمر الكامل بأجزائه الستة — يُعرض في الواجهة كإثبات لدور الذكاء الاصطناعي */
export function extractionPrompt({ supplierName, period, currency, text }) {
  return [
    'الدور: أنت محاسب تسويات موردين خبير في قراءة كشوف الحسابات العربية غير المهيكلة.',
    `السياق: كشف حساب المورد «${supplierName}» عن فترة ${period} بعملة ${currency}. قد يصل جدولاً بأعمدة مفصولة أو أسطراً حرة، وقد تختلف صيغة المبالغ (فواصل آلاف أو أرقام عربية).`,
    'المهمة: استخرج الرصيد الافتتاحي والختامي وكل بند (تاريخ، مرجع، بيان، مدين، دائن) وأعد النتيجة JSON فقط.',
    'القيود: لا تخترع بنوداً ولا تدمج سطرين، التاريخ ISO (YYYY-MM-DD)، المبالغ أرقام بمنزلتين عشريتين، القيمة الغائبة صفر، المرجع الغائب سلسلة فارغة، ولا تضف أي شرح خارج JSON.',
    'صيغة المخرج: {"supplier":string,"currency":string,"openingBalance":number,"closingBalance":number,"lines":[{"date":"YYYY-MM-DD","reference":string,"description":string,"debit":number,"credit":number}]}',
    'المثال: {"date":"2026-10-02","reference":"INV-1001","description":"فاتورة توريد أرز","debit":1250000,"credit":0}',
    '',
    'نص الكشف:',
    '"""',
    text,
    '"""',
  ].join('\n');
}

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    supplier: { type: 'string' },
    currency: { type: 'string' },
    openingBalance: { type: 'number' },
    closingBalance: { type: 'number' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          reference: { type: 'string' },
          description: { type: 'string' },
          debit: { type: 'number' },
          credit: { type: 'number' },
        },
        required: ['date', 'reference', 'description', 'debit', 'credit'],
      },
    },
  },
  required: ['supplier', 'currency', 'openingBalance', 'closingBalance', 'lines'],
};

const EXPLANATION_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      reference: { type: 'string' },
      explanation: { type: 'string' },
      action: { type: 'string' },
    },
    required: ['reference', 'explanation', 'action'],
  },
};

async function callGemini({ prompt, schema, maxOutputTokens = 2048, timeoutMs = 20000 }) {
  const key = process.env.GEMINI_API_KEY;
  // gemini-2.5-flash أُوقف للمستخدمين الجدد؛ 3.5-flash-lite أسرع ويحافظ على ميزانية الدالة.
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  if (!key) {
    const error = new Error('GEMINI_API_KEY_MISSING');
    error.code = 'AI_NOT_CONFIGURED';
    throw error;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens,
            responseMimeType: 'application/json',
            responseSchema: schema,
          },
        }),
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`GEMINI_HTTP_${response.status}: ${detail.slice(0, 300)}`);
    }
    const data = await response.json();
    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    const raw = parts.map((part) => part.text ?? '').join('').trim();
    if (!raw) throw new Error('GEMINI_EMPTY');
    return { value: JSON.parse(raw), model };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('GEMINI_TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** محاكاة محلية للاستخراج (MOCK_AI=1) — تُستخدم في الاختبارات فقط */
function mockExtraction(text) {
  const lines = [];
  let openingBalance = 0;
  let closingBalance = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^الرصيد الافتتاحي/.test(line)) openingBalance = parseMoney(line.split(':')[1]);
    if (/^الرصيد الختامي/.test(line)) closingBalance = parseMoney(line.split(':')[1]);
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length !== 5 || !/^\d{4}-\d{2}-\d{2}$/.test(cells[0])) continue;
    lines.push({
      date: cells[0],
      reference: cells[1],
      description: cells[2],
      debit: parseMoney(cells[3]),
      credit: parseMoney(cells[4]),
    });
  }
  return { supplier: 'مؤسسة النور للتوريدات', currency: 'YER', openingBalance, closingBalance, lines };
}

function parseMoney(value) {
  if (typeof value === 'number') return round2(value);
  const cleaned = String(value ?? '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[,\s٬]/g, '')
    .replace(/[^\d.-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? round2(parsed) : 0;
}

function periodBounds(period) {
  const [year, month] = period.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return { start, end };
}

const DAY = 24 * 60 * 60 * 1000;
const days = (a, b) => Math.abs(a.getTime() - b.getTime()) / DAY;

export function validateExtraction(extraction, { period, text }) {
  const errors = [];
  if (!extraction || typeof extraction !== 'object') {
    return { ok: false, errors: ['لم يُعد المكوّن الذكي كائناً صالحاً.'] };
  }
  const { start, end } = periodBounds(period);
  const from = new Date(start.getTime() - 7 * DAY);
  const to = new Date(end.getTime() + 7 * DAY);
  const lines = Array.isArray(extraction.lines) ? extraction.lines : null;
  if (!lines || lines.length === 0) errors.push('لم يُستخرج أي بند من الكشف.');
  if (lines && lines.length > 200) errors.push('عدد البنود يتجاوز الحد المسموح (200 بند).');
  const clean = [];
  for (const [index, line] of (lines ?? []).entries()) {
    const row = index + 1;
    const date = new Date(String(line?.date ?? ''));
    if (Number.isNaN(date.getTime()) || date < from || date > to) {
      errors.push(`البند ${row}: التاريخ «${line?.date ?? ''}» غير صالح أو خارج فترة الكشف ±7 أيام.`);
    }
    const debit = parseMoney(line?.debit);
    const credit = parseMoney(line?.credit);
    if (debit < 0 || credit < 0) errors.push(`البند ${row}: المبلغ سالب.`);
    if (debit === 0 && credit === 0) errors.push(`البند ${row}: لا يحمل مبلغاً في المدين أو الدائن.`);
    const description = String(line?.description ?? '').trim();
    if (description.length < 2 || description.length > 200) {
      errors.push(`البند ${row}: البيان مطلوب بين حرفين و200 حرف.`);
    }
    clean.push({
      date: String(line?.date ?? '').slice(0, 10),
      reference: String(line?.reference ?? '').trim().slice(0, 40),
      description: description.slice(0, 200),
      debit,
      credit,
    });
  }
  const opening = parseMoney(extraction.openingBalance);
  const closing = parseMoney(extraction.closingBalance);
  const debitTotal = sum(clean, 'debit');
  const creditTotal = sum(clean, 'credit');
  const expected = round2(opening + debitTotal - creditTotal);
  if (Math.abs(expected - closing) > 0.005) {
    errors.push(
      `الكشف غير متوازن: الافتتاحي ${amountText(opening)} + المدين ${amountText(debitTotal)} − الدائن ${amountText(creditTotal)} = ${amountText(expected)}، لكن الختامي المذكور ${amountText(closing)} (فرق ${amountText(round2(closing - expected))}).`,
    );
  }
  if (text.trim().length < 30) errors.push('نص الكشف قصير جداً (30 حرفاً على الأقل).');
  return { ok: errors.length === 0, errors, clean, opening, closing, debitTotal, creditTotal };
}

/** مطابقة حتمية: المرجع أولاً، ثم المبلغ والاتجاه داخل نافذة ±10 أيام (استشارية) */
export function reconcile(statementLines, ledger) {
  const used = new Set();
  const matched = [];
  const differences = [];
  const pending = [];

  for (const line of statementLines) {
    const index = ledger.findIndex((entry, i) => !used.has(i) && line.reference &&
      entry.reference.toUpperCase() === line.reference.toUpperCase());
    if (index === -1) { pending.push(line); continue; }
    used.add(index);
    const entry = ledger[index];
    const statementAmount = round2(line.debit - line.credit);
    const ledgerAmount = round2(entry.debit - entry.credit);
    if (Math.abs(statementAmount - ledgerAmount) > 0.005) {
      differences.push({
        type: 'amount_mismatch',
        reference: line.reference,
        date: line.date,
        description: line.description,
        statementAmount,
        ledgerAmount,
        delta: round2(statementAmount - ledgerAmount),
      });
    } else {
      matched.push({ ...line, ledgerReference: entry.reference });
    }
  }

  for (const line of pending) {
    const statementAmount = round2(line.debit - line.credit);
    const index = ledger.findIndex((entry, i) => {
      if (used.has(i)) return false;
      if (round2(entry.debit - entry.credit) !== statementAmount) return false;
      return days(new Date(line.date), new Date(entry.date)) <= 10;
    });
    if (index === -1) {
      differences.push({
        type: 'statement_only',
        reference: line.reference,
        date: line.date,
        description: line.description,
        statementAmount,
        ledgerAmount: null,
        delta: statementAmount,
      });
      continue;
    }
    used.add(index);
    matched.push({ ...line, ledgerReference: ledger[index].reference });
  }

  for (const [index, entry] of ledger.entries()) {
    if (used.has(index)) continue;
    const ledgerAmount = round2(entry.debit - entry.credit);
    differences.push({
      type: 'ledger_only',
      reference: entry.reference,
      date: entry.date,
      description: entry.description,
      statementAmount: null,
      ledgerAmount,
      delta: round2(-ledgerAmount),
    });
  }

  return { matched, differences };
}

const FALLBACK_EXPLANATION = {
  statement_only: {
    explanation: 'البند موجود في كشف المورد وغير مسجَّل في دفتر الشركة.',
    action: 'راجع مستند الاستلام ثم أثبت الفاتورة أو اطلب تصحيح الكشف.',
  },
  ledger_only: {
    explanation: 'القيد موجود في دفتر الشركة وغير مذكور في كشف المورد.',
    action: 'اطلب من المورد إدراجه في الكشف القادم أو إرسال ما يثبته.',
  },
  amount_mismatch: {
    explanation: 'المرجع نفسه لكن المبلغ في الكشف يختلف عن المبلغ المسجَّل.',
    action: 'طابق إشعار التحويل والمستند الأصلي قبل اعتماد أي تعديل.',
  },
};

async function explainDifferences(differences, { supplierName, period }) {
  if (differences.length === 0) return { items: [], source: 'none' };
  const fallback = differences.map((difference) => ({
    reference: difference.reference,
    ...(FALLBACK_EXPLANATION[difference.type] ?? FALLBACK_EXPLANATION.statement_only),
  }));
  if (process.env.MOCK_AI === '1') return { items: fallback, source: 'rules' };
  const prompt = [
    'الدور: أنت محاسب تسويات موردين يشرح الفروق لزميل غير محاسب.',
    `السياق: مطابقة كشف المورد «${supplierName}» لفترة ${period}. الفروق التالية استخرجها النظام بقواعد ثابتة (لا تسامح في المبالغ).`,
    'المهمة: اشرح كل فرق في جملة واحدة، واقترح إجراءً واحداً محدداً.',
    'القيود: لا تخترع أرقاماً أو مراجع غير موجودة، ولا تحدّد مسؤولية قانونية، واكتب بعربية مهنية، ولا تتجاوز 25 كلمة لكل حقل.',
    'صيغة المخرج: مصفوفة JSON بالحقول reference وexplanation وaction.',
    `الفروق: ${JSON.stringify(differences.map(({ reference, type, statementAmount, ledgerAmount, delta }) => ({ reference, type, statementAmount, ledgerAmount, delta })))}`,
  ].join('\n');
  try {
    const { value } = await callGemini({
      prompt,
      schema: EXPLANATION_SCHEMA,
      maxOutputTokens: 1024,
      timeoutMs: 6000,
    });
    const byReference = new Map(
      (Array.isArray(value) ? value : []).map((item) => [String(item?.reference ?? ''), item]),
    );
    return {
      source: 'gemini',
      items: differences.map((difference) => {
        const item = byReference.get(difference.reference);
        return item && String(item.explanation ?? '').trim()
          ? { reference: difference.reference, explanation: String(item.explanation).trim(), action: String(item.action ?? '').trim() }
          : { reference: difference.reference, ...(FALLBACK_EXPLANATION[difference.type] ?? FALLBACK_EXPLANATION.statement_only) };
      }),
    };
  } catch {
    return { items: fallback, source: 'rules' };
  }
}

export async function analyze({ supplierId, period, text }) {
  const supplier = SUPPLIERS.find((item) => item.id === supplierId);
  if (!supplier) return { status: 422, body: { ok: false, code: 'SUPPLIER_REQUIRED', messageAr: 'اختر المورد أولاً.' } };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period ?? ''))) {
    return { status: 422, body: { ok: false, code: 'PERIOD_INVALID', messageAr: 'اختر فترة الكشف (شهر وسنة).' } };
  }
  const cleanText = String(text ?? '').trim();
  if (cleanText.length < 30) {
    return { status: 422, body: { ok: false, code: 'TEXT_TOO_SHORT', messageAr: 'الصق نص كشف المورد (30 حرفاً على الأقل).' } };
  }
  if (cleanText.length > MAX_TEXT) {
    return { status: 422, body: { ok: false, code: 'TEXT_TOO_LONG', messageAr: `نص الكشف أطول من ${MAX_TEXT} حرف — اختصر الكشف أو ارفع ملفاً.` } };
  }

  const prompt = extractionPrompt({ supplierName: supplier.nameAr, period, currency: supplier.currency, text: cleanText });
  let extraction;
  let model = 'mock';
  let firstError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (process.env.MOCK_AI === '1') {
        extraction = mockExtraction(cleanText);
      } else {
        const result = await callGemini({ prompt, schema: EXTRACTION_SCHEMA, maxOutputTokens: 4096 });
        extraction = result.value;
        model = result.model;
      }
      break;
    } catch (error) {
      firstError = error;
      if (error.code === 'AI_NOT_CONFIGURED') {
        return {
          status: 503,
          body: {
            ok: false,
            code: 'AI_NOT_CONFIGURED',
            messageAr: 'المكوّن الذكي غير مهيأ على الخادم (GEMINI_API_KEY). أضف المفتاح في إعدادات الموقع ثم أعد المحاولة.',
          },
        };
      }
      if (attempt === 1) {
        return {
          status: 502,
          body: {
            ok: false,
            code: 'AI_FAILED',
            messageAr: 'تعذّر على المكوّن الذكي قراءة الكشف. أعد المحاولة، وإن تكرر الخطأ اختبر النص أو أرسل الكشف بصيغة أوضح.',
            details: String(firstError?.message ?? firstError).slice(0, 300),
          },
        };
      }
    }
  }

  const validation = validateExtraction(extraction, { period, text: cleanText });
  if (!validation.ok) {
    return {
      status: 422,
      body: {
        ok: false,
        code: 'EXTRACTION_INVALID',
        messageAr: 'قرأ المكوّن الذكي الكشف لكن النتيجة لم تجتز التحقق الحسابي. صحّح الكشف أو أعد رفعه.',
        details: validation.errors,
        extracted: extraction,
      },
    };
  }

  const ledger = sampleLedger();
  const { matched, differences } = reconcile(validation.clean, ledger.lines);
  const explanations = await explainDifferences(differences, { supplierName: supplier.nameAr, period });
  const explanationByReference = new Map(explanations.items.map((item) => [item.reference, item]));
  const statementDebit = validation.debitTotal;
  const statementCredit = validation.creditTotal;
  const statementClosing = round2(validation.opening + statementDebit - statementCredit);

  return {
    status: 200,
    body: {
      ok: true,
      supplier: { id: supplier.id, nameAr: supplier.nameAr },
      period,
      currency: supplier.currency,
      statement: {
        opening: validation.opening,
        closing: validation.closing,
        debitTotal: statementDebit,
        creditTotal: statementCredit,
        computedClosing: statementClosing,
        lineCount: validation.clean.length,
      },
      ledger: {
        opening: ledger.opening,
        closing: ledger.closing,
        debitTotal: ledger.debitTotal,
        creditTotal: ledger.creditTotal,
        lineCount: ledger.lines.length,
      },
      totalsDifference: round2(statementClosing - ledger.closing),
      matchedCount: matched.length,
      differences: differences.map((difference) => ({
        ...difference,
        explanation: explanationByReference.get(difference.reference)?.explanation ?? '',
        action: explanationByReference.get(difference.reference)?.action ?? '',
      })),
      lines: validation.clean.map((line) => {
        const difference = differences.find((item) => item.reference === line.reference);
        return { ...line, status: difference ? difference.type : 'matched' };
      }),
      ai: { model, prompt, extracted: extraction, explanationSource: explanations.source },
      sample: false,
    },
  };
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  },
});

export default async function handler(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (request.method === 'GET') {
    return json(200, { ok: true, suppliers: SUPPLIERS.map(({ id, nameAr }) => ({ id, nameAr })) });
  }
  if (request.method !== 'POST') return json(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json(400, { ok: false, code: 'BAD_JSON', messageAr: 'طلب غير صالح.' });
  }
  if (payload?.action === 'sample') return json(200, { ok: true, text: sampleText() });
  try {
    const result = await analyze({
      supplierId: payload?.supplierId,
      period: payload?.period,
      text: payload?.text,
    });
    return json(result.status, result.body);
  } catch (error) {
    return json(500, {
      ok: false,
      code: 'INTERNAL',
      messageAr: 'حدث خطأ غير متوقع أثناء المعالجة. لم تُفقد مدخلاتك — أعد المحاولة.',
      details: String(error?.message ?? error).slice(0, 300),
    });
  }
}

export const config = { path: '/demo/api/analyze' };
