import * as ai from 'ai';
import * as mocks from 'ai/test';
import { createGateway } from '@ai-sdk/gateway';
import { tracingChannel } from 'node:diagnostics_channel';
import { createHmac } from 'node:crypto';
import { webhookCause } from './account-jobs.mjs';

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
    'AI_RetryError'].includes(error?.name)) return { kind: 'InvalidResponse' };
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

  for (const criteria of [{}, { a: 'A' }, { length: 3 }]) for (const score of [-1, 0, 2, 5])
    cases.push(decisionBase({ q: { type: 'score', criteria } }, { q: { type: 'score', score } }, ['score']));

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
    await testGroup2Gaps(compareAsync);
    await testGroup3Gaps(compareAsync);
    await testGroup4Gaps(compareAsync);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}

async function fingerprintReference(catalog) {
  const resolve = source => Object.fromEntries(Object.entries(source).map(([name, tool]) => [
    name,
    tool.inputSchema == null ? { ...tool } : { ...tool, inputSchema: ai.jsonSchema(tool.inputSchema) },
  ]));
  return ai.fingerprintTools(resolve(catalog));
}

function fingerprintCases() {
  const cases = [];
  const add = tool => cases.push({ tool: { a: tool } });
  const titles = [undefined, null, '', 'title', 0, -1, 1.5, true, false, [], [1, 'x', null],
    {}, { b: 2, a: 1 }, { '😀': 1, '\uE000': 2, a: 3 }];
  const descriptions = [undefined, null, '', 'demo', 'line\n"quote"\\ slash/ \u2028\u2029 \u0000',
    5, true, {}, ['x'], 'é 𐐀 中文'];
  for (const title of titles) {
    for (const description of descriptions) {
      for (const inputSchema of [undefined, null, {}, { type: 'object' }, false,
        { type: 'object', properties: { z: { type: 'number', default: 1e21 },
          a: { type: 'string', const: 'x\u2028y' } }, required: ['z'] }]) {
        const tool = {};
        if (description !== undefined) tool.description = description;
        if (inputSchema !== undefined) tool.inputSchema = inputSchema;
        if (title !== undefined) tool.title = title;
        add(tool);
      }
    }
  }
  const numbers = [0, -0, 1, -1, 1.5, 0.1, 0.30000000000000004, 1e-7, 1e-6, 1e-5,
    1e20, 1e21, 1e22, 1e-21, 1e308, 5e-324, 9007199254740991, 9007199254740992,
    9007199254740993, 123456789012345678901234567890, 1.2345678901234567];
  for (const value of numbers) {
    add({ description: 'number', inputSchema: { type: 'object', properties: {
      value: { type: 'number', default: value } } } });
  }
  const keys = ['a', 'A', 'z', 'Z', '10', '2', '01', '4294967294', '4294967295',
    '', '\u0000', '\uD83D\uDE00', '\uFFFF', '\uE000', 'é', 'e\u0301', '中', '\\', '"', '\n'];
  for (const a of keys) for (const b of keys) {
    if (a === b) continue;
    add({ description: 'keys', inputSchema: { type: 'object', properties: {
      [a]: { type: 'string' }, [b]: { type: 'number' } } } });
  }
  return cases;
}

async function searchReference(input) {
  if (input && !Array.isArray(input) && 'limit' in input) {
    try {
      const search = ai.toolSearch({ maxResults: input.limit });
      return [search.description, await search.inputSchema.jsonSchema, await search.outputSchema.jsonSchema];
    } catch (issue) {
      if (!ai.InvalidArgumentError.isInstance(issue)) throw issue;
      return { ...issue, message: issue.message };
    }
  }
  const [entries, query, maxResults, custom] = input;
  let definition;
  const model = new mocks.MockLanguageModelV4({
    doGenerate: async ({ tools }) => {
      definition = tools.find(tool => tool.name === 'tool_search');
      return {
        content: [{ type: 'tool-call', toolCallId: 'x', toolName: 'tool_search',
          input: JSON.stringify({ query }) }],
        finishReason: { unified: 'tool-calls' }, warnings: [],
        usage: { inputTokens: {}, outputTokens: {} },
      };
    },
  });
  const tools = Object.fromEntries(entries.map(entry => {
    const [name, description] = entry;
    const item = { inputSchema: ai.jsonSchema({ type: 'object' }), deferLoading: true };
    if (entry.length > 1) item.description = description;
    return [name, item];
  }));
  const search = custom ? () => ['unknown', 'sendMail', 'sendMail', 'lookup', 'nope'] : undefined;
  tools.tool_search = ai.toolSearch({ maxResults, ...(search && { search }) });
  const result = await ai.generateText({ model, prompt: 'go', tools });
  return [definition.description, definition.inputSchema, result.toolResults[0].output];
}

function searchCases() {
  const cases = [];
  const entries = [
    ['İstanbul', 'İzmir'], ['straße', 'STRAßE'], ['STRASSE', 'straße'], ['ΣΟΣ', 'Σ ΑΣ'],
    ['Σ\'Σ', '..'], ['aAaA', 'x'], ['a1B2c3D', 'digits'], ['HTTP2Server', 'HTTP 2'],
    ['XMLHttpRequest', ''], ['_leading', 'trailing_'], ['can\'t', 'can`t'],
    ['a.b:c^d`e', ''], ['AΣ', 'Σ'], ['ΑΣ\u0301', ''], ['Σ\u00ADΣ', ''],
    ['\u00DF', '\u1E9E'], ['\u0130\u0307', 'i'], ['\u03A3\u0330\u0331', '\u03C2'],
    ['\u1F88', '\u1F80'], ['\u2160\u2160', 'ii'], ['\u00B2\u00B3', '23'],
    ['\u0660\u0661', '01'], ['\u1D7D8', '0'], ['\u3007', 'zero'],
  ];
  const queries = ['i', 'i\u0307', '\u0307', 'istanbul', 'İSTANBUL', 'straße', 'STRASSE',
    'strasse', 'σ', 'ς', 'σσ', 'σς', 'ας', 'as', 'a aaa a', 'a1 b2c3 d', 'http2 server',
    'xmlhttp request', 'can', 't', 'a b c d e', '\u00DF', '\u1E9E', 'ß', 'Σ', 'σ',
    '\u03A3\u0330\u0331', '\u03C2', '\u1F88', '\u1F80', 'i i', 'ii', '23', '01', '0', 'zero',
    '', ' ', '!!!', 'a a', '\u00AD', 'Σ\u00ADΣ', '\u0301'];
  for (const query of queries) {
    for (const limit of [1, 3, 10]) cases.push([entries, query, limit, false]);
  }
  for (const limit of [0, 1, 5, -0, 1.5, 9007199254740991, 9007199254740992, null, true, '3', {}, []]) {
    cases.push({ limit });
  }
  for (const [query, custom] of [['lookup', true], ['lookup', false], ['none', true], ['', false]]) {
    cases.push([entries, query, 5, custom]);
  }
  return cases;
}

function callerOptionSignature(value) {
  if (value == null || typeof value !== 'object') return 'none';
  if ('count' in value) return 'count=' + value.count;
  if ('mode' in value) return 'mode=' + value.mode;
  return 'other';
}

async function callerReference(input) {
  const tools = {};
  const bound = [];
  const definitions = new Map((input.definitions ?? []).map(d => [d.name, d]));
  for (const entry of input.tools ?? []) {
    const [name, description, providerOptions] = entry;
    const base = { description, inputSchema: ai.jsonSchema({ type: 'object' }) };
    if (entry.length > 2) base.providerOptions = providerOptions;
    const def = definitions.get(name);
    let tool = base;
    if (def) {
      if (def.kind === 'local') {
        const mode = def.mode ?? '';
        tool = ai.experimental_toolCaller(base, {
          type: 'local',
          bind: targets => {
            const entries = Object.entries(targets);
            const result = { ...base, description: 'calls ' + entries.map(([targetName, target]) =>
              `${targetName}(${callerOptionSignature(target.providerOptions)})`).join(',') };
            bound.push([def.name, entries.map(([targetName]) => targetName), result.description,
              result.providerOptions ?? null]);
            return result;
          },
          ...(mode === 'none' ? {} : {
            prepareModelMessage: targets => mode === 'null' ? undefined
              : 'sees ' + Object.keys(targets).join(','),
          }),
        });
      } else if (def.kind === 'provider') {
        tool = ai.experimental_toolCaller(base, {
          type: 'provider',
          prepareProviderOptions: options => {
            if (def.mode === 'replace') return { mode: 'replace' };
            const count = options && typeof options === 'object' && typeof options.count === 'number'
              ? options.count : 0;
            return { count: count + 1 };
          },
        });
      }
    }
    tools[name] = tool;
  }
  const callers = {};
  for (const route of input.routes ?? []) callers[route.name] = route.callers;
  const capture = {};
  const model = new mocks.MockLanguageModelV4({
    doGenerate: async ({ tools: modelTools, prompt }) => {
      capture.model = (modelTools ?? []).map(tool => [tool.name, tool.description,
        tool.providerOptions ?? null]);
      capture.messages = prompt.map(message => message.content[0].text);
      return {
        content: [{ type: 'text', text: 'ok' }], warnings: [],
        finishReason: { unified: 'stop' }, usage: { inputTokens: {}, outputTokens: {} },
      };
    },
  });
  await ai.generateText({
    model,
    messages: (input.history ?? []).map(text => ({ role: 'user', content: text })),
    tools,
    experimental_toolCallers: callers,
    maxRetries: 0,
  });
  return { model: capture.model, messages: capture.messages, bindings: bound };
}

function callerCases() {
  const cases = [];
  const local = ['local', 'local tool'];
  const remote = ['remote', 'remote tool'];
  const hidden = ['hidden', 'find hidden'];
  const other = ['other', 'other tool'];
  const direct = 'AI_SDK_DIRECT_TOOL_CALL';
  const baseTools = [local, remote, hidden, other];
  const baseDefs = [
    { kind: 'local', name: 'local', mode: 'none' },
    { kind: 'provider', name: 'remote', mode: 'add' },
  ];
  const baseRoutes = [
    { name: 'hidden', callers: ['remote'] },
    { name: 'other', callers: ['local'] },
  ];
  for (const localMode of ['none', 'text', 'null']) {
    for (const announceRoute of [['local'], [direct, 'local'], ['local', 'remote']]) {
      for (const history of [['Hi'], [''], ['Hi', 'sees hidden,other'], ['sees hidden,other', 'Hi']]) {
        cases.push({
          tools: baseTools,
          definitions: [{ kind: 'local', name: 'local', mode: localMode },
            { kind: 'provider', name: 'remote', mode: 'add' }],
          routes: [{ name: 'hidden', callers: ['remote'] },
            { name: 'other', callers: announceRoute }],
          history,
        });
      }
    }
  }
  // Provider caller chains, direct visibility and initial provider options.
  for (const tools of [
    baseTools,
    [['hidden', 'find hidden', { count: 5 }], ...baseTools.filter(([name]) => name !== 'hidden')],
    [local, remote, other, hidden],
  ]) {
    for (const routes of [
      [{ name: 'hidden', callers: ['remote'] }],
      [{ name: 'hidden', callers: ['remote', 'remote'] }],
      [{ name: 'hidden', callers: ['local', 'remote'] }],
      [{ name: 'hidden', callers: [direct, 'remote'] }],
      [{ name: 'hidden', callers: ['missing', 'remote'] }],
      [{ name: 'hidden', callers: ['missing'] }],
      [{ name: 'hidden', callers: [] }],
      [{ name: 'hidden', callers: ['remote'] }, { name: 'other', callers: ['remote'] }],
      [{ name: 'other', callers: ['local'] }, { name: 'hidden', callers: ['remote'] }],
    ]) {
      for (const defs of [
        baseDefs,
        [{ kind: 'local', name: 'local', mode: 'text' },
          { kind: 'provider', name: 'remote', mode: 'add' }],
        [{ kind: 'provider', name: 'remote', mode: 'add' },
          { kind: 'local', name: 'local', mode: 'none' }],
        [{ kind: 'provider', name: 'remote', mode: 'replace' },
          { kind: 'local', name: 'local', mode: 'text' }],
        [{ kind: 'local', name: 'local', mode: 'text' },
          { kind: 'provider', name: 'remote', mode: 'add' },
          { kind: 'provider', name: 'other', mode: 'add' }],
      ]) {
        cases.push({ tools, definitions: defs, routes, history: ['Hi'] });
      }
    }
  }
  // Two local callers and definition/order variations.
  const twoLocalTools = [['z', 'z tool'], ['a', 'a tool'], ['hidden', 'hidden'], ['other', 'other']];
  for (const defs of [
    [{ kind: 'local', name: 'z', mode: 'text' }, { kind: 'local', name: 'a', mode: 'text' }],
    [{ kind: 'local', name: 'a', mode: 'text' }, { kind: 'local', name: 'z', mode: 'text' }],
    [{ kind: 'local', name: 'z', mode: 'none' }, { kind: 'local', name: 'a', mode: 'text' }],
  ]) for (const routes of [
    [{ name: 'hidden', callers: ['z', 'a'] }, { name: 'other', callers: ['a', 'z'] }],
    [{ name: 'other', callers: ['a'] }, { name: 'hidden', callers: ['z'] }],
    [{ name: 'hidden', callers: ['a'] }, { name: 'other', callers: ['z', 'a'] }],
  ]) cases.push({ tools: twoLocalTools, definitions: defs, routes, history: ['Hi'] });
  return cases;
}

async function steeringReference(input) {
  const steering = ai.experimental_createSteering();
  const resolved = [];
  const pending = [];
  const seen = new Set();
  const track = outcomePromise => {
    const wrapped = outcomePromise.then(outcome => {
      resolved.push(JSON.parse(JSON.stringify(outcome)));
      return outcome;
    });
    pending.push(wrapped);
    return wrapped;
  };
  const add = (id, text, queued) => {
    const repeated = seen.has(id);
    const promise = queued ? steering.queue(text, { id }) : steering.steer(text, { id });
    if (!repeated) {
      seen.add(id);
      track(promise);
    }
  };
  for (const message of input.messages ?? []) add(message.id, message.text, message.queued === true);
  const model = new mocks.MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: 'ok' }], warnings: [],
      usage: { inputTokens: {}, outputTokens: {} },
      finishReason: { unified: input.finish.replace('_', '-') },
    }),
  });
  const removeStep = input.removeStep ?? null;
  const extraStep = input.extraStep ?? null;
  const result = await ai.generateText({
    model, prompt: 'begin', experimental_steering: steering,
    stopWhen: ai.stepCountIs(input.limit),
    prepareStep: ({ stepNumber, messages }) => removeStep === stepNumber
      ? { messages: messages.filter(message => message.content !== input.removeText) } : {},
    onStepFinish: ({ stepNumber }) => {
      if (extraStep === stepNumber) add(input.extraId, input.extraText, input.extraQueued === true);
    },
  });
  await Promise.all(pending);
  return [result.steps.length, resolved];
}

function steeringCases() {
  const cases = [];
  const baseMessages = [
    { id: 'a', text: 'first' },
    { id: 'b', text: 'second', queued: true },
    { id: 'c', text: 'third', queued: true },
  ];
  for (const finish of ['stop', 'length', 'content_filter']) {
    for (const limit of [1, 2, 3, 4]) {
      for (const messages of [
        [], [{ id: 'a', text: 'first' }], [{ id: 'q', text: 'queued', queued: true }],
        baseMessages, [{ id: 'a', text: 'first' }, { id: 'b', text: 'second', queued: true }],
        [{ id: 'q1', text: 'one', queued: true }, { id: 'q2', text: 'two', queued: true }],
        [{ id: 'p1', text: 'one' }, { id: 'p2', text: 'two' }, { id: 'q', text: 'three', queued: true }],
      ]) {
        cases.push({ finish, limit, messages });
      }
    }
  }
  for (const removeStep of [0, 1]) {
    for (const removeText of ['first', 'second', 'begin', 'missing']) {
      for (const extraStep of [null, 0, 1]) {
        for (const extraQueued of [false, true]) {
          cases.push({
            finish: 'stop', limit: 4, messages: baseMessages,
            removeStep, removeText, extraStep,
            extraId: 'extra', extraText: 'next', extraQueued,
          });
        }
      }
    }
  }
  return cases;
}

async function telemetryReference(input) {
  const events = [];
  const observe = input.observe !== false;
  const diagnostics = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL);
  const hooks = {
    start: context => events.push(['trace', context.type, 'start',
      context.type === 'step' ? context.event?.stepNumber ?? null : null]),
    asyncEnd: context => events.push(['trace', context.type, 'finish',
      context.type === 'step' ? context.event?.stepNumber ?? null : null]),
  };
  diagnostics.subscribe(hooks);
  let failed = false;
  try {
    let calls = 0;
    const model = new mocks.MockLanguageModelV4({
      doGenerate: async ({ prompt }) => {
        const hasResult = prompt.some(message => message.role === 'tool');
        if (input.behavior === 'error' || input.behavior === 'invalid') throw new Error('boom');
        calls++;
        if (input.behavior === 'tool' && !hasResult) {
          return {
            content: [{ type: 'tool-call', toolCallId: 'a', toolName: 't', input: '{}' }],
            finishReason: { unified: 'tool-calls' }, warnings: [],
            usage: { inputTokens: { total: 2 }, outputTokens: { total: 1 } },
          };
        }
        return {
          content: [{ type: 'text', text: 'done' }],
          finishReason: { unified: 'stop' }, warnings: [],
          usage: { inputTokens: { total: 2 }, outputTokens: { total: 1 } },
        };
      },
    });
    await ai.generateText({
      model, prompt: 'hi', maxRetries: 0, stopWhen: ai.stepCountIs(input.limit ?? 20),
      tools: { t: { type: 'function', description: '', inputSchema: ai.jsonSchema({ type: 'object' }),
        execute: async () => '42' } },
      ...(observe ? { onStepEnd: step => events.push(['observe', step.stepNumber,
        step.finishReason, step.usage.inputTokens ?? null, step.usage.outputTokens ?? null,
        step.toolCalls.length]) } : {}),
    });
  } catch {
    failed = true;
  } finally {
    diagnostics.unsubscribe(hooks);
  }
  return { events, failed };
}

function telemetryCases() {
  return [
    { kind: 'telemetry', behavior: 'ok', observe: true, limit: 1 },
    { kind: 'telemetry', behavior: 'ok', observe: false, limit: 1 },
    { kind: 'telemetry', behavior: 'tool', observe: false, limit: 2 },
    { kind: 'telemetry', behavior: 'tool', observe: true, limit: 2 },
    { kind: 'telemetry', behavior: 'tool', observe: true, limit: 1 },
    { kind: 'telemetry', behavior: 'error', observe: true, limit: 1 },
    { kind: 'telemetry', behavior: 'invalid', observe: true, limit: 1 },
  ];
}

async function imageReference(input) {
  const trace = ['gateway'];
  const fetch = async (url, init = {}) => {
    trace.push(['request', canonicalRequest(init.method ?? 'POST', url, init.headers, init.body)]);
    const response = input.response ?? {};
    return new Response(response.body ?? '', { status: response.status ?? 200,
      headers: { 'content-type': 'application/json' } });
  };
  const api = createGateway({ apiKey: 'synthetic', fetch });
  const providerOptions = input.providerOptions === undefined ? undefined : JSON.parse(input.providerOptions);
  try {
    const result = await ai.generateImage({
      model: api.image(input.model), prompt: input.payload.prompt, maxRetries: 0,
      ...(providerOptions !== undefined && { providerOptions }),
    });
    trace.push(['result', { mediaType: result.image.mediaType,
      data: Buffer.from(result.image.uint8Array).toString('base64') }]);
  } catch (error) {
    trace.push(['error', sdkGatewayError(error)]);
  }
  return trace;
}

function group4ImageCases() {
  const png = 'iVBORw0KGgo=';
  const cases = [];
  for (const providerOptions of [
    undefined,
    '{}',
    JSON.stringify({ gateway: { tags: ['x'] } }),
    JSON.stringify({ gateway: { experimental_streamingImageDecoding: true } }),
    JSON.stringify({ gateway: { experimental_streamingImageDecoding: false, tags: ['x'] } }),
    JSON.stringify({ gateway: { experimental_streamingImageDecoding: null } }),
    JSON.stringify({ openai: { quality: 'high' } }),
    JSON.stringify({ gateway: { experimental_streamingImageDecoding: true }, openai: { x: 1 } }),
    JSON.stringify({ gateway: [] }),
    JSON.stringify({ gateway: null }),
  ]) {
    cases.push({
      kind: 'gateway', operation: 'image', model: 'openai/demo',
      ...(providerOptions !== undefined && { providerOptions }),
      payload: { prompt: 'demo' },
      response: { status: 200, body: JSON.stringify({ images: [png], warnings: [] }) },
    });
  }
  return cases;
}

async function webhookReference(input) {
  const headers = { 'x-ai-gateway-signature': input.signature };
  if (input.length != null) headers['content-length'] = input.length;
  const request = new Request('https://example.invalid/', { method: 'POST', headers,
    body: Uint8Array.from(input.body) });
  if (input.used) await request.arrayBuffer();
  try {
    return await ai.verifyGatewayWebhook({ request, secret: input.secret,
      maxBodyBytes: input.max, maxAgeSeconds: input.age });
  } catch (error) {
    if (!ai.GatewayWebhookVerificationError.isInstance(error)) throw error;
    return { statusCode: error.statusCode, name: error.name, type: error.type,
      isRetryable: error.isRetryable, message: error.message, cause: webhookCause(error.cause) };
  }
}

function group4WebhookCases() {
  const secret = 'fixture🔏';
  const payload = JSON.stringify({ type: 'batch.completed', data: { jobId: 'id', status: 'completed' } });
  const signed = (text = payload, t = '0', extra = {}) => {
    const body = Buffer.isBuffer(text) ? text : Buffer.from(text);
    const digest = createHmac('sha256', secret).update(t + '.').update(body).digest('hex');
    return { body: [...body], secret, signature: 't=' + t + ',v1=' + digest, ...extra };
  };
  const good = signed();
  const digest = good.signature.split('v1=')[1];
  const cases = [good];
  const add = options => cases.push({ ...good, ...options });
  for (const signature of [
    '\tt=0,v1=' + digest + '\t',
    ' t=0 , v1=' + digest + ' ',
    't\u00a0=\u00a00\u00a0,v1\u00a0=\u00a0' + digest,
    't=0,\u00a0v1=' + digest,
    '\u00a0t=0,v1=' + digest,
    't=0,v1=' + digest + '\u00a0',
    't=0,v1=' + digest + ',',
    ',t=0,v1=' + digest,
    't=0,,v1=' + digest,
    't=0,t=0,v1=' + digest,
    't=0,t=1,v1=' + digest,
    't=00,v1=' + digest,
    'v1=' + digest + ',t=0',
    'v1=' + digest + ',t=0,v1=' + digest,
    'v1=' + digest + ',v1=' + digest + ',t=0',
    't=0,v1=' + digest.toUpperCase(),
    't=0,v1=' + digest.split('').reverse().join(''),
    't=0,v1=' + digest + ',v2=bad',
    't=0,v1=' + digest + ',=x',
    't=0,v1=' + digest + ',x',
    '=,t=0,v1=' + digest,
    't=0=,v1=' + digest,
    't=0,v1=' + digest + '=',
    't=0,v1=,v1=' + digest,
    't=0,v1=' + digest.slice(0, 1) + ',' + digest.slice(1),
    't=0, v1 = ' + digest,
    ' t = 0 , v1 = ' + digest + ' ',
    't=0;v1=' + digest,
    't=0|v1=' + digest,
    't=0,v1=' + digest + '\u000b',
  ]) add({ signature });
  for (const length of ['0', '1', '8', '9', ' 9 ', '\t9\t', '+9', '-0', '0009', '9.0', '9e0',
    '9007199254740992', '18446744073709551616', '\u00a09\u00a0', '']) {
    add({ length });
  }
  for (const text of ['', ' ', '\t', '\n', '{}', 'null', 'true', 'false', '0', '-1', '"x"', '[]',
    '\uFEFF{}', '\uFEFF\uFEFF{}', '\uFEFF', '{"a":1} \n', '{"a":1,"b":[1,2,{"c":"😀"}]}']) {
    cases.push(signed(text));
  }
  for (const t of ['0', '1', '299', '300', '301']) {
    for (const age of [undefined, 0, 300, 299]) {
      const extra = {};
      if (age !== undefined) extra.age = age;
      add(signed(payload, t, extra));
    }
  }
  for (const max of [undefined, 1, good.body.length - 1, good.body.length, good.body.length + 1]) {
    const extra = {};
    if (max !== undefined) extra.max = max;
    add(extra);
    add({ ...extra, used: true });
  }
  return cases;
}

function group4DecisionProviderCases() {
  const question = { q: { type: 'boolean', instructions: 'Ready?' } };
  const reply = { answers: { q: { type: 'boolean', probability: 1 } }, warnings: [] };
  const longName = 'q'.repeat(257);
  const valid256 = 'q'.repeat(256);
  const options = [
    {},
    { gateway: {} },
    { gateway: { tags: ['x'], user: 'u' } },
    { gateway: { models: ['a', 'b'] } },
    { gateway: { models: ['a', { model: 'b', when: { confidenceBelow: 0.5 } }] } },
    { gateway: { models: [{ model: 'a', when: { probabilityBetween: [0.2, 0.8] } }, 'b'] } },
    { gateway: { models: [{ model: 'a', when: { any: [{ confidenceBelow: 0.5 }] } }] } },
    { gateway: { models: [{ model: 'a', when: { all: [{ confidenceBelow: 0.5 }], question: valid256 } }] } },
    { gateway: { models: [{ model: 'a', when: { atLeast: { count: 1, conditions: [{ confidenceBelow: 0.5 }] } } }] } },
    { gateway: { models: [{ model: 'a', when: { any: [{ all: [{ any: [
      { confidenceBelow: 0.5 }] }] }] } }] } },
    { gateway: { models: [{ model: 'a', when: { any: [{ all: [{ any: [{ all: [{ confidenceBelow: 0.5 }] }] }] }] } }] } },
    { gateway: 5 }, { gateway: [] }, { gateway: 'x' }, { gateway: true },
    { gateway: { models: null } }, { gateway: { models: 'x' } }, { gateway: { models: [5] } },
    { gateway: { models: [{ model: 'x' }] } },
    { gateway: { models: [{ model: '', when: { confidenceBelow: 0.5 } }] } },
    { gateway: { models: [{ model: 5, when: { confidenceBelow: 0.5 } }] } },
    { gateway: { models: [{ model: 'x', when: { confidenceBelow: 2 } }] } },
    { gateway: { models: [{ model: 'x', when: { confidenceBelow: -0.1 } }] } },
    { gateway: { models: [{ model: 'x', when: { confidenceBelow: 0.5, extra: 1 } }] } },
    { gateway: { models: [{ model: 'x', when: {} }] } },
    { gateway: { models: [{ model: 'x', when: { question: '' , confidenceBelow: 0.5 } }] } },
    { gateway: { models: [{ model: 'x', when: { question: longName, confidenceBelow: 0.5 } }] } },
    { gateway: { models: [{ model: 'x', when: { confidenceBelow: 0.5, probabilityBetween: [0, 1] } }] } },
    { gateway: { models: [{ model: 'x', when: { probabilityBetween: [1, 0] } }] } },
    { gateway: { models: [{ model: 'x', when: { probabilityBetween: [0] } }] } },
    { gateway: { models: [{ model: 'x', when: { probabilityBetween: [0, 1, 2] } }] } },
    { gateway: { models: [{ model: 'x', when: { probabilityBetween: [0, 2] } }] } },
    { gateway: { models: [{ model: 'x', when: { any: [] } }] } },
    { gateway: { models: [{ model: 'x', when: { any: 'x' } }] } },
    { gateway: { models: [{ model: 'x', when: { any: [{ confidenceBelow: 0.5 }], extra: 1 } }] } },
    { gateway: { models: [{ model: 'x', when: { atLeast: { count: 0, conditions: [{ confidenceBelow: 0.5 }] } } }] } },
    { gateway: { models: [{ model: 'x', when: { atLeast: { count: 1.5, conditions: [{ confidenceBelow: 0.5 }] } } }] } },
    { gateway: { models: [{ model: 'x', when: { atLeast: { count: 2, conditions: [{ confidenceBelow: 0.5 }] } } }] } },
    { gateway: { models: [{ model: 'x', when: { atLeast: { count: 1, conditions: [] } } }] } },
    { gateway: { models: [{ model: 'x', when: { any: [{ confidenceBelow: 0.5 }, { confidenceBelow: 0.5 }] } }] } },
    { gateway: { models: [{ model: 'x', when: { any: Array.from({ length: 20 }, () => ({ confidenceBelow: 0.5 })) } }] } },
    { gateway: { models: [{ model: 'x', when: { any: Array.from({ length: 21 }, () => ({ confidenceBelow: 0.5 })) } }] } },
    { gateway: { models: ['a', { model: 'x', when: { confidenceBelow: 0.5 } }] } },
    { gateway: { models: [{ model: 'x', when: { confidenceBelow: 0.5 } }, { model: 'y', when: { confidenceBelow: 0.5 } }] } },
  ];
  return options.map(providerOptions => ({
    kind: 'gateway', operation: 'decision', model: 'openai/demo',
    providerOptions: JSON.stringify(providerOptions),
    payload: { state: 'Ready', questions: question },
    response: { status: 200, body: JSON.stringify(reply) },
  }));
}

async function embedReference(input) {
  const trace = ['gateway'];
  const fetch = async (url, init = {}) => {
    trace.push(['request', canonicalRequest(init.method ?? 'POST', url, init.headers, init.body)]);
    return new Response(input.response.body, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const api = createGateway({ apiKey: 'synthetic', fetch });
  const providerOptions = input.providerOptions === undefined ? undefined : JSON.parse(input.providerOptions);
  try {
    const result = await ai.embedMany({ model: api.embeddingModel(input.model), values: input.payload.values,
      maxRetries: 0, ...(providerOptions !== undefined && { providerOptions }) });
    trace.push(['result', result.embeddings]);
  } catch (error) {
    trace.push(['error', sdkGatewayError(error)]);
  }
  return trace;
}

async function rerankReference(input) {
  const trace = ['gateway'];
  const fetch = async (url, init = {}) => {
    trace.push(['request', canonicalRequest(init.method ?? 'POST', url, init.headers, init.body)]);
    return new Response(input.response.body, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const api = createGateway({ apiKey: 'synthetic', fetch });
  const providerOptions = input.providerOptions === undefined ? undefined : JSON.parse(input.providerOptions);
  try {
    const result = await ai.rerank({ model: api.rerankingModel(input.model), query: 'q',
      documents: ['one', 'two'], topN: 1, maxRetries: 0,
      ...(providerOptions !== undefined && { providerOptions }) });
    trace.push(['result', result.ranking.map(entry => ({ index: entry.originalIndex, score: entry.score }))]);
  } catch (error) {
    trace.push(['error', sdkGatewayError(error)]);
  }
  return trace;
}

function group4EmbedRerankCases() {
  const embed = [];
  const rerank = [];
  for (const providerOptions of [
    undefined,
    JSON.stringify({ gateway: { tags: ['x'] } }),
    JSON.stringify({ openai: { key: 'v' } }),
  ]) {
    embed.push({ kind: 'gateway', operation: 'embed', model: 'openai/demo',
      ...(providerOptions !== undefined && { providerOptions }), payload: { values: ['one'] },
      response: { status: 200, body: JSON.stringify({ embeddings: [[0.5]], usage: { tokens: 1 }, warnings: [] }) } });
    rerank.push({ kind: 'gateway', operation: 'rerank', model: 'openai/demo',
      ...(providerOptions !== undefined && { providerOptions }),
      payload: { documents: ['one', 'two'], query: 'q', topN: 1 },
      response: { status: 200, body: JSON.stringify({ ranking: [{ index: 1, relevanceScore: 0.8 }], warnings: [] }) } });
  }
  return { embed, rerank };
}

async function testGroup4Gaps(compareAsync) {
  await compareAsync('gateway-gap', group4ImageCases(), imageReference, projectBloodTrace);
  await compareAsync('gateway-gap', group4DecisionProviderCases(), gatewayReference, projectBloodTrace);
  const { embed, rerank } = group4EmbedRerankCases();
  await compareAsync('gateway-gap', embed, embedReference, projectBloodTrace);
  await compareAsync('gateway-gap', rerank, rerankReference, projectBloodTrace);
  const now = Date.now;
  try {
    Date.now = () => 0;
    await compareAsync('gateway-gap', group4WebhookCases().map(input => ({ kind: 'webhook', ...input })),
      webhookReference);
  } finally {
    Date.now = now;
  }
}

async function testGroup3Gaps(compareAsync) {
  await compareAsync('gateway-gap', telemetryCases(), telemetryReference);
}

async function testGroup2Gaps(compareAsync) {
  await compareAsync('gateway-gap', fingerprintCases().map(tool => ({ kind: 'fingerprint', input: tool.tool })),
    input => fingerprintReference(input.input));
  await compareAsync('gateway-gap', searchCases().map(input => ({ kind: 'search', input })),
    input => searchReference(input.input));
  await compareAsync('gateway-gap', callerCases().map(input => ({ kind: 'caller', ...input })),
    callerReference);
  await compareAsync('gateway-gap', steeringCases().map(input => ({ kind: 'steering', ...input })),
    steeringReference);
}
