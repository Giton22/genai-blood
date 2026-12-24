import * as ai from 'ai';
import * as mocks from 'ai/test';
import { createGateway } from '@ai-sdk/gateway';

const requestHeaders = raw => {
  const headers = {};
  if (Array.isArray(raw)) {
    for (const line of raw) {
      const at = line.indexOf(':');
      if (at < 0) continue;
      headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
    }
  } else {
    for (const [name, value] of Object.entries(raw ?? {})) {
      if (value == null) continue;
      headers[name.toLowerCase()] = String(value).trim();
    }
  }
  delete headers['user-agent'];
  return headers;
};

const parseBody = value => {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return JSON.parse(Buffer.from(value).toString('utf8'));
  return JSON.parse(value);
};

const canonicalRequest = (method, url, headers, body) => ({
  method,
  url: String(url),
  headers: requestHeaders(headers),
  body: parseBody(body),
});

const projectBloodTrace = value => {
  if (!Array.isArray(value) || value[0] !== 'gateway') return value;
  return ['gateway', ...value.slice(1).map(entry => {
    if (!Array.isArray(entry)) return entry;
    const [kind, data] = entry;
    if (kind === 'request') {
      if (!Array.isArray(data.headers)) return entry;
      return ['request', canonicalRequest(data.method, data.url, data.headers, data.body)];
    }
    if (kind === 'error') return ['error', canonicalGatewayError(data)];
    return entry;
  })];
};

const canonicalGatewayError = data => {
  if (data.kind === 'InvalidInput' || data.kind === 'Unsupported') return { kind: data.kind };
  if (data.kind === 'Http') return { kind: 'Http', status: data.status };
  return { kind: data.kind };
};

const sdkGatewayError = error => {
  if (error?.name === 'AI_InvalidArgumentError' || error?.name === 'AI_InvalidPromptError') return { kind: 'InvalidInput' };
  if (error?.name === 'AI_UnsupportedFunctionalityError') return { kind: 'Unsupported' };
  if (typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600) {
    return { kind: 'Http', status: error.statusCode };
  }
  if (error?.name === 'AI_InvalidResponseDataError' || error?.name === 'AI_DecisionRefusalError' ||
      error?.name === 'AI_ExtractionRefusalError') return { kind: 'InvalidOutput' };
  if (['AI_APICallError', 'GatewayResponseError', 'AI_TypeValidationError', 'AI_JSONParseError',
    'AI_RetryError', 'TypeError', 'RangeError'].includes(error?.name)) return { kind: 'InvalidResponse' };
  if (error?.name === 'DownloadError') return { kind: 'InvalidInput' };
  return { kind: error?.name ?? 'Error' };
};

async function answerReference(input) {
  const mode = input.mode;
  const supported = input.supported ?? [];
  const handler = async () => ({ answers: input.answers, rounding: input.rounding, warnings: [] });
  const model = mode === 'extract'
    ? new mocks.Experimental_ExtractionMockModelV4({ supportedFieldTypes: supported, doExtract: handler })
    : new mocks.Experimental_DecisionMockModelV4({ supportedQuestionTypes: supported, doDecide: handler });
  try {
    const result = await ai['experimental_' + mode]({
      model,
      state: input.state,
      referenceDate: input.referenceDate,
      [mode === 'extract' ? 'fields' : 'questions']: input.fields,
    });
    return result.answers;
  } catch (error) {
    return { ...error, message: error.message };
  }
}

function answerCases() {
  const cases = [];
  const decisionBase = (fields, answers, supported) => ({ mode: 'decide', fields, answers, supported });
  const extractBase = (fields, answers, supported) => ({
    mode: 'extract', fields, answers, supported, state: 'Ada',
  });
  const boolChoice = { q: { type: 'choice', criteria: { yes: 'Yes', no: 'No' } } };
  const boolAnswer = { type: 'boolean', probability: 1 };

  // Non-object question and field maps.
  for (const mode of ['decide', 'extract']) {
    const answer = mode === 'extract' ? { type: 'text', value: 'x' } : boolAnswer;
    for (const fields of [[], 5, true, '']) {
      cases.push({
        mode, fields, answers: {}, supported: [], state: 'Ada',
      });
      cases.push({
        mode, fields, answers: { q: answer }, supported: [mode === 'extract' ? 'text' : 'boolean'], state: 'Ada',
      });
    }
  }

  // Boolean criteria primitive and malformed containers.
  const boolCriteria = [5, 0, false, true, 'ab', '', [], ['x'], { true: null }, { false: 'x' },
    { maybe: 'x' }, { true: 'yes', false: 'no' }, { true: null, maybe: 'x' }, { true: 'yes', maybe: 'x' }];
  for (const criteria of boolCriteria) {
    for (const instructions of [undefined, 'Valid?', null]) {
      const field = { type: 'boolean', criteria };
      if (instructions !== undefined) field.instructions = instructions;
      cases.push(decisionBase({ q: field }, { q: boolAnswer }, ['boolean']));
    }
  }

  // Choice and score criteria containers with JavaScript key/length semantics.
  for (const criteria of ['ab', '', ['a'], [], [5, 6], 5, { a: 'A' }, {}]) {
    const question = { type: 'choice', criteria };
    const answer = criteria === 'ab' || criteria === ''
      ? { q: { type: 'choice', choice: '0' } }
      : Array.isArray(criteria) && criteria.length > 0
        ? { q: { type: 'choice', choice: '0' } }
        : { q: { type: 'choice', choice: 'a' } };
    cases.push(decisionBase({ q: question }, answer, ['choice']));
  }
  for (const criteria of ['ab', '', [5], [], 'a', 5, null, {}]) {
    const score = Array.isArray(criteria) ? (criteria.length > 0 ? 0 : 0) : 0;
    const answer = { q: { type: 'score', score } };
    if (criteria === 'ab' || Array.isArray(criteria) && criteria.length > 0) {
      cases.push(decisionBase({ q: { type: 'score', criteria } }, answer, ['score']));
    } else if (criteria === '' || criteria === 'a' || Array.isArray(criteria)) {
      cases.push(decisionBase({ q: { type: 'score', criteria } }, answer, ['score']));
    }
  }

  // Extraction date, time, duration and list edge cases.
  const listCases = [
    { type: 'list', items: 'text' },
    { type: 'list', items: 'date' },
    { type: 'list', items: 'number' },
    { type: 'list', items: 'number', integer: true },
    { type: 'list', items: 'number', decimals: 2 },
    { type: 'list', items: 'duration' },
    { type: 'list', items: 'time' },
    { type: 'list', items: 'list' },
  ];
  for (const field of listCases) {
    for (const answer of [
      { q: { type: 'list', value: null } },
      { q: { type: 'list', value: [] } },
      { q: { type: 'list', value: ['a'] } },
      { q: { type: 'list', value: [1] } },
      { q: { type: 'list', value: [1.25] } },
      { q: { type: 'list', value: [1.5] } },
      { q: { type: 'list', value: [1.005] } },
      { q: { type: 'list', value: [1e21] } },
      { q: { type: 'list', value: [null] } },
      { q: { type: 'list', value: ['a'], items: [{ confidence: 0.5, source: null }] } },
      { q: { type: 'list', value: ['a'], items: [{ source: { type: 'file', part: 0 } }] } },
      { q: { type: 'list', value: null, items: [{ confidence: 0.5 }] } },
    ]) cases.push(extractBase({ q: field }, answer, ['list']));
  }
  for (const referenceDate of ['2026-02-29', '2024-02-29', '1900-02-29', '2000-02-29',
    '0099-12-31', '0100-02-29', 'ffff-01-01', '2026-2-03', '2026-02-3', '2026-02-03 ']) {
    cases.push({ ...extractBase({ q: { type: 'text' } }, { q: { type: 'text', value: null } }, ['text']),
      referenceDate });
  }
  for (const field of [
    { type: 'duration' }, { type: 'duration', unit: 'seconds' }, { type: 'duration', unit: 'SECONDS' },
    { type: 'duration', unit: null }, { type: 'duration', unit: undefined },
    { type: 'number', integer: true, decimals: 2 }, { type: 'number', decimals: 0 },
    { type: 'number', decimals: 6 }, { type: 'number', decimals: 7 },
    { type: 'number', decimals: -1 }, { type: 'number', decimals: 1.5 },
    { type: 'number', decimals: true }, { type: 'number', decimals: '2' },
  ]) {
    for (const value of [null, -1, 0, 1.005, 1.5, 0.29, 1e21]) {
      cases.push(extractBase({ q: field }, { q: { type: field.type, value } }, [field.type]));
    }
  }
  return cases;
}

function gatewayCase(operation, fieldsKey, payload, reply, extra = {}) {
  return {
    kind: 'gateway',
    operation,
    model: extra.model ?? 'openai/demo',
    providerOptions: extra.providerOptions,
    payload,
    response: { status: extra.status ?? 200, ...(extra.headers && { headers: extra.headers }),
      body: typeof reply === 'string' ? reply : JSON.stringify(reply) },
  };
}

function gatewayCases() {
  const cases = [];
  const question = { q: { type: 'boolean', instructions: 'Ready?' } };
  const decisionReply = {
    answers: { q: { type: 'boolean', probability: 1 } },
    warnings: [], usage: { inputTokens: 3, outputTokens: 2 },
    rounding: { probabilityDecimals: 0 }, providerMetadata: { gateway: { model: 'x' } },
  };
  for (const operation of ['decision', 'evaluation']) {
    for (const state of ['Ready', { text: 'Ready', n: 1 }, [], [{ type: 'text', text: 'Ready' }],
      [{ type: 'text', text: 'Ready' }, { type: 'json', value: { a: 1 } }],
      [{ type: 'text', text: 'Ready' }, { type: 'file', mediaType: 'text/plain', data: 'AAE=' }]]) {
      cases.push(gatewayCase(operation, 'questions', {
        state, questions: question, maxOutputTokens: 32, reasoning: 'low',
      }, decisionReply, { providerOptions: JSON.stringify({ gateway: { tags: ['t'] } }) }));
    }
  }
  for (const extra of [
    {}, { maxOutputTokens: null }, { reasoning: null }, { reasoning: 'none' }, { reasoning: 'high' },
    { providerOptions: '{}' }, { providerOptions: JSON.stringify({ gateway: { tags: ['a', 'b'], user: 'u' } }) },
  ]) {
    const payload = { state: 'Ready', questions: question, ...(extra.maxOutputTokens !== undefined && { maxOutputTokens: extra.maxOutputTokens }),
      ...(extra.reasoning !== undefined && { reasoning: extra.reasoning }) };
    cases.push(gatewayCase('decision', 'questions', payload, decisionReply,
      { providerOptions: extra.providerOptions }));
  }

  const fields = { name: { type: 'text' }, when: { type: 'date' },
    names: { type: 'list', items: 'text' }, count: { type: 'number', decimals: 2 } };
  const extracted = {
    name: { type: 'text', value: 'Ada', confidence: 0.9, pNull: 0.1,
      source: { type: 'text', part: 0, start: 0, end: 3, extra: 1 }, extra: 1 },
    when: { type: 'date', value: '2026-01-02', guess: null, confidence: null },
    names: { type: 'list', value: ['Ada'], pNull: 0, items: [{ confidence: 0.8,
      source: { type: 'file', part: 1, extra: 1 } }] },
    count: { type: 'number', value: 1.25 },
  };
  const extractionReply = { answers: extracted, warnings: [], usage: { inputTokens: 4, outputTokens: 5 },
    providerMetadata: { gateway: { model: 'x' } } };
  const extractionStates = [
    'Ada 🌸', { text: 'Ada' }, [], [{ type: 'text', text: 'Ada 🌸' }, { type: 'json', value: { a: 1 } }],
    [{ type: 'file', mediaType: 'text/plain', data: 'AAE=' }],
    [{ type: 'text', text: 'Ada' }, { type: 'file', mediaType: 'text/plain', data: 'AAE=' }],
    [{ type: 'file', mediaType: 'text/plain', data: { type: 'reference', reference: { gateway: 'id' } } }],
  ];
  for (const state of extractionStates) {
    cases.push(gatewayCase('extraction', 'fields', {
      state, fields, referenceDate: '2026-01-02', maxOutputTokens: 64, reasoning: 'medium',
    }, extractionReply, { providerOptions: JSON.stringify({ gateway: { tags: ['x'] } }) }));
  }
  for (const extra of [
    {}, { referenceDate: null }, { referenceDate: '2026-02-29' }, { maxOutputTokens: null },
    { reasoning: null }, { providerOptions: '{}' },
    { providerOptions: JSON.stringify({ gateway: { tags: ['x'], byok: { a: 'secret' } } }) },
  ]) {
    const payload = { state: 'Ada', fields, ...(extra.referenceDate !== undefined && { referenceDate: extra.referenceDate }),
      ...(extra.maxOutputTokens !== undefined && { maxOutputTokens: extra.maxOutputTokens }),
      ...(extra.reasoning !== undefined && { reasoning: extra.reasoning }) };
    cases.push(gatewayCase('extraction', 'fields', payload, extractionReply,
      { providerOptions: extra.providerOptions }));
  }

  // Response validation and projection edge cases.
  const decisionBodies = [
    { ...decisionReply, warnings: null },
    { ...decisionReply, warnings: undefined },
    { ...decisionReply, usage: null },
    { ...decisionReply, usage: { inputTokens: 1.5, outputTokens: 2 } },
    { ...decisionReply, usage: { inputTokens: -1, outputTokens: 2 } },
    { ...decisionReply, usage: { inputTokens: 1 } },
    { ...decisionReply, providerMetadata: null },
    { ...decisionReply, providerMetadata: { gateway: 5 } },
    { ...decisionReply, rounding: { probabilityDecimals: 1, extra: 2 } },
    { ...decisionReply, rounding: null },
    { ...decisionReply, answers: { q: { type: 'boolean', probability: 1, extra: 1 } } },
    { ...decisionReply, answers: { q: { type: 'refusal' } } },
    { ...decisionReply, answers: { q: { type: 'boolean', probability: 2 } } },
    { answers: {} },
    { ...decisionReply, warnings: [{ type: 'other', message: 'x', extra: 1 }] },
    { ...decisionReply, warnings: [{ type: 'bad' }] },
    { ...decisionReply, warnings: [{ type: 'compatibility', feature: 'f' }] },
  ];
  for (const body of decisionBodies) cases.push(gatewayCase('decision', 'questions',
    { state: 'Ready', questions: question }, body));

  const extractionBodies = [
    { ...extractionReply, warnings: null },
    { ...extractionReply, warnings: undefined },
    { ...extractionReply, usage: null },
    { ...extractionReply, usage: { inputTokens: 1.5, outputTokens: 2 } },
    { ...extractionReply, usage: { inputTokens: -1, outputTokens: 2 } },
    { ...extractionReply, providerMetadata: null },
    { ...extractionReply, providerMetadata: { gateway: 5 } },
    { ...extractionReply, warnings: [{ type: 'future', detail: [1] }] },
    { ...extractionReply, warnings: [{ type: 'deprecated', setting: 'a' }] },
    { ...extractionReply, answers: { name: { type: 'text', value: '' }, when: { type: 'date', value: null },
      names: { type: 'list', value: [], items: [{ confidence: 0.5 }] }, count: { type: 'number', value: 1 } } },
    { ...extractionReply, answers: { name: { type: 'text', value: 'Ada', source: null },
      when: { type: 'date', value: null }, names: { type: 'list', value: null }, count: { type: 'number', value: 1 } } },
    { ...extractionReply, answers: { name: { type: 'text', value: 'Ada' } } },
    { ...extractionReply, answers: { name: { type: 'text' }, when: { type: 'date', value: null },
      names: { type: 'list', value: null }, count: { type: 'number', value: 1 } } },
  ];
  for (const body of extractionBodies) cases.push(gatewayCase('extraction', 'fields',
    { state: 'Ada', fields }, body));

  // HTTP error statuses and malformed JSON.
  for (const status of [400, 401, 429, 500]) {
    cases.push(gatewayCase('decision', 'questions', { state: 'Ready', questions: question }, 'oops', { status }));
  }
  for (const body of ['', '{', 'null', '[]', '{"answers":5}']) {
    cases.push(gatewayCase('decision', 'questions', { state: 'Ready', questions: question }, body));
  }
  return cases;
}

async function gatewayReference(input) {
  const trace = ['gateway'];
  const fetch = async (url, init = {}) => {
    trace.push(['request', canonicalRequest(init.method ?? 'POST', url, init.headers, init.body)]);
    const response = input.response ?? {};
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const [name, value] of Object.entries(response.headers ?? {})) headers.set(name, value);
    return new Response(response.body ?? '', { status: response.status ?? 200, headers });
  };
  const api = createGateway({ apiKey: 'synthetic', fetch });
  const providerOptions = input.providerOptions === undefined ? undefined : JSON.parse(input.providerOptions);
  const common = { maxRetries: 0, ...(providerOptions !== undefined && { providerOptions }) };
  try {
    let result;
    if (input.operation === 'decision' || input.operation === 'evaluation') {
      const model = input.operation === 'decision' ? api.decisionModel(input.model) : api.evaluationModel(input.model);
      const call = input.operation === 'decision' ? ai.experimental_decide : ai.experimental_evaluate;
      const payload = input.payload;
      result = await call({ ...common, model, state: payload.state, questions: payload.questions,
        maxOutputTokens: payload.maxOutputTokens, reasoning: payload.reasoning });
      result = {
        answers: result.answers,
        usage: result.usage,
        warnings: result.warnings,
        ...(result.rounding !== undefined && { rounding: result.rounding }),
        ...(result.providerMetadata !== undefined && { providerMetadata: result.providerMetadata }),
      };
    } else {
      const payload = input.payload;
      result = await ai.experimental_extract({ ...common, model: api.extractionModel(input.model),
        state: payload.state, fields: payload.fields, referenceDate: payload.referenceDate,
        maxOutputTokens: payload.maxOutputTokens, reasoning: payload.reasoning });
      result = {
        answers: result.answers,
        usage: result.usage,
        warnings: result.warnings,
        ...(result.providerMetadata !== undefined && { providerMetadata: result.providerMetadata }),
      };
    }
    trace.push(['result', JSON.parse(JSON.stringify(result))]);
  } catch (error) {
    trace.push(['error', sdkGatewayError(error)]);
  }
  return trace;
}

export async function testGatewayGaps(compare, compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareAsync('gateway-gap', answerCases(), answerReference);
    await compareAsync('gateway-gap', gatewayCases(), gatewayReference, projectBloodTrace);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
