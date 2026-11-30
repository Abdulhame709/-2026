import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiExplanationService, explanationPrompt } from '../dist/application/ai-explanation.service.js';

/** صف فرق اصطناعي بالشكل الذي يعيده المستودع — بلا أي بيانات حقيقية. */
const row = {
  id: 7,
  sessionId: 3,
  type: 'amount_diff',
  ourLineId: 11,
  theirLineId: 12,
  ourAmount: 310000,
  theirAmount: 300000,
  diffAmount: 10000,
  reasonCodeId: null,
  reasonCodeName: null,
  assigneeId: null,
  assigneeName: null,
  status: 'new',
  resolutionNote: null,
  carriedToSessionId: null,
  lineDescription: 'سداد دفعة ثانية',
  lineDate: '2026-10-19',
  partnerName: 'مورد تجريبي',
  periodLabel: 'أكتوبر ٢٠٢٦',
  currencyCode: 'YER',
  accountId: 2,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

const repoWith = (value) => ({ getFull: async () => value });

const withKey = async (fn) => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.GEMINI_MODEL;
  try {
    return await fn();
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
    globalThis.fetch = previousFetch;
  }
};

test('بدون مفتاح: يعود لنص القواعد بلا أي نداء شبكي', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  delete process.env.GEMINI_API_KEY;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('should not be called');
  };
  try {
    const result = await new AiExplanationService(repoWith(row)).explain(7);
    assert.equal(result.source, 'rules');
    assert.equal(result.model, null);
    assert.equal(result.discrepancyId, 7);
    assert.match(result.explanation, /مبلغ/);
    assert.ok(result.action.length > 10);
    assert.equal(called, false);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    globalThis.fetch = previousFetch;
  }
});

test('مع مفتاح وردّ صالح: يُستخدم نص Gemini ويُسجَّل النموذج', async () => {
  await withKey(async () => {
    let requestedUrl = '';
    let body = null;
    globalThis.fetch = async (url, init) => {
      requestedUrl = String(url);
      body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"explanation":"فرق سداد","action":"راجع الإشعار"}' }] } }],
        }),
      };
    };
    const result = await new AiExplanationService(repoWith(row)).explain(7);
    assert.equal(result.source, 'gemini');
    assert.equal(result.explanation, 'فرق سداد');
    assert.equal(result.action, 'راجع الإشعار');
    assert.equal(result.model, 'gemini-3.5-flash-lite');
    assert.match(requestedUrl, /gemini-3\.5-flash-lite:generateContent/);
    assert.match(requestedUrl, /key=test-key/);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.ok(body.contents[0].parts[0].text.includes('مورد تجريبي'));
  });
});

test('فشل المزوّد: لا يسقط الطلب — نص القواعد بديلاً', async () => {
  await withKey(async () => {
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const result = await new AiExplanationService(repoWith(row)).explain(7);
    assert.equal(result.source, 'rules');
    assert.equal(result.model, 'gemini-3.5-flash-lite');
    assert.ok(result.explanation.length > 0);
  });
});

test('ردّ فارغ أو JSON تالف: يعود للقواعد', async () => {
  await withKey(async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }),
    });
    const result = await new AiExplanationService(repoWith(row)).explain(7);
    assert.equal(result.source, 'rules');
  });
});

test('فرق غير موجود: NOT_FOUND', async () => {
  await assert.rejects(() => new AiExplanationService(repoWith(null)).explain(99), { code: 'NOT_FOUND' });
});

test('نص الطلب يحمل السياق المحاسبي بلا اختراع أرقام', () => {
  const prompt = explanationPrompt(row);
  assert.ok(prompt.includes('مورد تجريبي'));
  assert.ok(prompt.includes('310,000.00'));
  assert.ok(prompt.includes('300,000.00'));
  assert.ok(prompt.includes('فرق مبلغ'));
});
