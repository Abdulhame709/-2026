import { ERR } from '../domain/errors.js';
import type {
  DiscrepanciesRepository,
  DiscrepancyFull,
  DiscrepancyType,
} from '../infrastructure/repositories/discrepancies.repository.js';

/**
 * شرح الفروق بالمكوّن الذكي (Gemini) — داخل المنتج نفسه.
 *
 * حدود التصميم (Q11): الذكاء الاصطناعي **لا يقرر المطابقة ولا يغيّر أي مبلغ**.
 * المطابقة حتمية بالقواعد، ودور النموذج هنا تفسير لغوي فقط: لماذا وُجد الفرق؟
 * وما الإجراء المحاسبي المقترح؟ وعند أي عطل أو غياب مفتاح نعود لنص قواعد عربي جاهز.
 */

export interface DiscrepancyExplanation {
  discrepancyId: number;
  explanation: string;
  action: string;
  source: 'gemini' | 'rules';
  model: string | null;
}

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const TIMEOUT_MS = 8_000;
const MAX_OUTPUT_TOKENS = 512;

const FALLBACK: Record<DiscrepancyType, { explanation: string; action: string }> = {
  amount_diff: {
    explanation: 'المرجع نفسه لكن المبلغ يختلف بين الكشف والدفتر — فرق مبلغ لا فرق توقيت.',
    action: 'طابق المستند الأصلي وإشعار التحويل، ثم صحّح الجانب الخطأ بسبب موثّق.',
  },
  date_diff: {
    explanation: 'البند موجود في الجانبين لكن تاريخه يقع خارج النافذة الزمنية المعتمدة.',
    action: 'تحقق من تاريخ الاستحقاق أو الاستلام، ووثّق سبب اختلاف التاريخ قبل الاعتماد.',
  },
  ref_diff: {
    explanation: 'المبلغ والتاريخ متطابقان تقريباً لكن المرجع مختلف — غالباً خطأ إدخال في المرجع.',
    action: 'قارن أرقام المستندات ووحّد المرجع في الجانبين بعد التحقق من الأصل.',
  },
  ours_only: {
    explanation: 'البند مسجَّل في دفتر الشركة وغير موجود في كشف المورد.',
    action: 'راجع مستند الاستلام أو الإشعار، واطلب من المورد إثبات القيد أو اعتمِد التسوية.',
  },
  theirs_only: {
    explanation: 'البند موجود في كشف المورد وغير مسجَّل في دفتر الشركة.',
    action: 'راجع مستند الاستلام ثم أثبت الفاتورة أو ارفضها كتابةً مع سبب واضح.',
  },
};

const TYPE_LABEL: Record<DiscrepancyType, string> = {
  amount_diff: 'فرق مبلغ',
  date_diff: 'فرق تاريخ',
  ref_diff: 'فرق مرجع',
  ours_only: 'عندنا فقط',
  theirs_only: 'عندهم فقط',
};

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    explanation: { type: 'STRING' },
    action: { type: 'STRING' },
  },
  required: ['explanation', 'action'],
} as const;

const money = (value: number | null): string =>
  value == null ? '—' : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function explanationPrompt(row: DiscrepancyFull): string {
  return [
    'أنت محاسب مطابقات موردين خبير. اشرح الفرق التالي بالعربية الفصحى المبسطة في جملتين كحد أقصى.',
    `الطرف: ${row.partnerName} — الفترة: ${row.periodLabel} — العملة: ${row.currencyCode}`,
    `نوع الفرق: ${TYPE_LABEL[row.type]} (${row.type})`,
    `البند: ${row.lineDescription ?? 'غير مذكور'}${row.lineDate ? ` — التاريخ: ${row.lineDate}` : ''}`,
    `المبلغ عندنا: ${money(row.ourAmount)} — المبلغ عندهم: ${money(row.theirAmount)} — الفرق: ${money(row.diffAmount)}`,
    row.reasonCodeName ? `السبب المسجَّل: ${row.reasonCodeName}` : '',
    'أعد JSON بالمفتاحين: explanation (سبب الفرق بلغة واضحة) و action (إجراء محاسبي عملي واحد).',
    'لا تخترع أرقاماً غير مذكورة، ولا تقترح تعديل المبالغ دون مستند.',
  ]
    .filter(Boolean)
    .join('\n');
}

export class AiExplanationService {
  constructor(private readonly discrepancies: DiscrepanciesRepository) {}

  async explain(discrepancyId: number): Promise<DiscrepancyExplanation> {
    const row = await this.discrepancies.getFull(discrepancyId);
    if (!row) throw ERR.NOT_FOUND();

    const fallback = FALLBACK[row.type] ?? FALLBACK.amount_diff;
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      return { discrepancyId, ...fallback, source: 'rules', model: null };
    }

    const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
    try {
      const parsed = await this.callGemini(key, model, row);
      return { discrepancyId, explanation: parsed.explanation, action: parsed.action, source: 'gemini', model };
    } catch {
      // لا نُفشل الشاشة بسبب مزوّد خارجي: القواعد تكفي كخطة بديلة.
      return { discrepancyId, ...fallback, source: 'rules', model };
    }
  }

  private async callGemini(
    key: string,
    model: string,
    row: DiscrepancyFull,
  ): Promise<{ explanation: string; action: string }> {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          contents: [{ parts: [{ text: explanationPrompt(row) }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
      },
    );

    if (!response.ok) {
      throw new Error(`GEMINI_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const value = JSON.parse(text) as { explanation?: unknown; action?: unknown };
    const explanation = String(value.explanation ?? '').trim();
    const action = String(value.action ?? '').trim();
    if (!explanation || !action) throw new Error('GEMINI_EMPTY');
    return { explanation: explanation.slice(0, 600), action: action.slice(0, 400) };
  }
}
