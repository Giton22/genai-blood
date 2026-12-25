import * as ai from 'ai';
import * as mocks from 'ai/test';
import { createGateway } from '@ai-sdk/gateway';
import { createOpenAI } from '@ai-sdk/openai';

const parseBody = text => {
  if (text == null || text === '') return null;
  if (typeof text === 'string') return JSON.parse(text);
  return JSON.parse(Buffer.from(text).toString('utf8'));
};

const requestFromBlood = raw => {
  const headers = {};
  for (const line of raw.headers) {
    const at = line.indexOf(':');
    headers[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return { method: raw.method, url: raw.url, headers, body: parseBody(raw.body), bodyRaw: raw.body };
};

const requestFromSdk = (url, init) => ({
  method: init?.method ?? 'GET',
  url: String(url),
  headers: Object.fromEntries([...new Headers(init?.headers)]),
  body: init?.body == null ? null : parseBody(init.body),
  bodyRaw: init?.body ?? '',
});

function canonicalRequest(request) {
  const headers = { ...request.headers };
  // The SDK appends a Node runtime user agent that a native host does not run.
  delete headers['user-agent'];
  // Start video mints a random per-call idempotency token; compare its shape.
  if (headers['idempotency-key']?.startsWith('aisdk_vid_')) {
    if (!/^aisdk_vid_[A-Za-z0-9]{16}$/.test(headers['idempotency-key'])) throw new Error('bad idempotency key shape');
    headers['idempotency-key'] = 'aisdk_vid_*';
  }
  return { method: request.method, url: request.url, headers, body: request.body };
}

const sdkError = error => {
  // A crash of the SDK is not an expected failure.
  if (error instanceof TypeError || error instanceof RangeError) throw error;
  if (error?.name === 'AI_InvalidArgumentError' || error?.name === 'AI_InvalidPromptError') return { kind: 'InvalidInput' };
  if (error?.name === 'AI_UnsupportedFunctionalityError') return { kind: 'Unsupported' };
  if (typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600) {
    return { kind: 'Http', status: error.statusCode };
  }
  if (error?.name === 'AI_APICallError' || error?.name === 'GatewayResponseError' || error?.name === 'AI_TypeValidationError' ||
      error?.name === 'AI_RetryError' || error?.name === 'AI_JSONParseError') {
    return { kind: 'InvalidResponse' };
  }
  return { kind: error?.name ?? 'Error' };
};

const canonicalError = error => {
  if (error.kind === 'InvalidInput' || error.kind === 'Unsupported') return { kind: error.kind };
  if (error.kind === 'Http') return { kind: 'Http', status: error.status };
  return error;
};

function projectBlood(value) {
  if (!Array.isArray(value) || value[0] !== 'experimental') return value;
  const requests = value.filter(entry => entry[0] === 'request').map(entry => canonicalRequest(requestFromBlood(entry[1])));
  const result = value.find(entry => entry[0] === 'result');
  const error = value.find(entry => entry[0] === 'error');
  if (error) return { requests, error: canonicalError(error[1]) };
  return { requests, result: result?.[1] };
}

async function batchReference(input) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push(canonicalRequest(requestFromSdk(url, init)));
    const response = input.response;
    const headers = { 'content-type': input.operation === 'batch-results' ? 'application/x-ndjson' : 'application/json', ...(response.headers ?? {}) };
    return new Response(response.body, { status: response.status ?? 200, headers });
  };
  const api = input.provider === 'gateway'
    ? createGateway({ apiKey: 'synthetic', fetch })
    : createOpenAI({ apiKey: 'synthetic', fetch });
  const providerOptions = input.providerOptions === undefined ? undefined : JSON.parse(input.providerOptions);
  const payload = input.payload;
  const base = { provider: api, maxRetries: 0 };
  try {
    let result;
    if (input.operation === 'batch-start') {
      result = await ai.experimental_startBatch({
        ...base,
        requests: payload.requests,
        ...(providerOptions !== undefined && { providerOptions }),
        ...(payload.webhookUrl !== undefined && { webhookUrl: payload.webhookUrl }),
      });
    } else if (input.operation === 'batch-status') {
      result = await ai.experimental_getBatchStatus({ ...base, batch: payload.batch });
    } else if (input.operation === 'batch-cancel') {
      result = await ai.experimental_cancelBatch({ ...base, batch: payload.batch });
    } else if (input.operation === 'batch-list') {
      result = await ai.experimental_listBatches({
        ...base,
        ...(payload.limit !== undefined && { limit: payload.limit }),
        ...(payload.cursor !== undefined && { cursor: payload.cursor }),
      });
    } else if (input.operation === 'batch-results') {
      result = [];
      for await (const row of ai.experimental_getBatchResults({ ...base, batch: payload.batch })) result.push(row);
    }
    return { requests, result: JSON.parse(JSON.stringify(result)) };
  } catch (error) {
    return { requests, error: sdkError(error) };
  }
}

export async function testExperimentalGaps(compare, compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await testBatchGaps(compareAsync, compare);
    await testMediaGaps(compareAsync);
    await testNativeMediaGaps(compareAsync);
    await testRealtimeGaps(compare, compareAsync);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}

async function testBatchGaps(compareAsync) {
  const row = { type: 'text', id: 'r', model: 'openai/demo', prompt: 'Hi' };
  const gatewayBatch = { version: 2, id: 'b1', provider: 'gateway.batch' };
  const openaiBatch = { version: 2, id: 'b1', provider: 'openai.batch' };
  const gatewayReply = body => JSON.stringify(body);
  const cases = [];
  const add = (provider, operation, payload, response, extra = {}) => {
    cases.push({ kind: 'preview', provider, model: 'openai/demo', operation, payload,
      response: { status: response.status ?? 200, ...(response.headers && { headers: response.headers }), body: response.body }, ...extra });
  };

  // Gateway starts: body options, headers, request normalization and response fields.
  const startReply = { batchId: 'b1', status: 'pending', warnings: [] };
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({ batchId: 'b1', status: 'pending' }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({ batchId: 'b1', status: 'pending', warnings: null }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({
    batchId: 'b1', status: 'completed', rawStatus: 'done', createdAt: '2026-01-02T00:00:00Z', expiresAt: '2026-01-03T00:00:00Z',
    requestCounts: { total: 3, pending: 1, completed: 1, failed: 1 }, error: { message: 'bad', code: 'x', statusCode: 500 },
    providerMetadata: { gateway: { region: 'test' } },
    warnings: [{ requestId: 'r', warning: { type: 'other', message: 'sample' }, extra: 1 }],
  }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({ batchId: 'b1', status: 'pending', warnings: 'bad' }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({ batchId: 'b1', status: 'pending', warnings: [{ requestId: 5 }] }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({ status: 'pending', warnings: [] }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply({ batchId: 'b1', status: 'cancelled' }) });
  add('gateway', 'batch-start', { requests: [row, { ...row, id: 'q', prompt: 'Again' }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, system: 'be kind' }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, system: null }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, maxOutputTokens: 12, temperature: 0.3, topP: 0.5, topK: 2,
    presencePenalty: 0.1, frequencyPenalty: 0.2, stopSequences: ['x'], seed: 1, reasoning: 'low',
    providerOptions: { x: { y: 1 } } }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, temperature: null, maxOutputTokens: null, stopSequences: null, seed: null,
    providerOptions: null }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, maxOutputTokens: 0 }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, seed: 1.5 }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [row], webhookUrl: 'https://example.invalid/hook' }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [row], webhookUrl: null }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) },
    { providerOptions: JSON.stringify({ gateway: { idempotencyKey: 'key', tags: ['x'] } }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) },
    { providerOptions: JSON.stringify({ gateway: { idempotencyKey: 'key' } }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) },
    { providerOptions: JSON.stringify({ gateway: { idempotencyKey: '' } }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) },
    { providerOptions: JSON.stringify({ gateway: { idempotencyKey: 5, x: 1 } }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) },
    { providerOptions: JSON.stringify({ gateway: {} }) });
  add('gateway', 'batch-start', { requests: [row] }, { body: gatewayReply(startReply) },
    { providerOptions: JSON.stringify({ custom: { flag: true } }) });
  add('gateway', 'batch-start', { requests: [row] }, { status: 400, body: JSON.stringify({ error: { message: 'bad' } }) });
  add('gateway', 'batch-start', { requests: [row] }, { status: 500, body: '' });
  add('gateway', 'batch-start', { requests: [] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [row, row] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, id: ' ' }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, model: 'other' }, { ...row, id: 'q', model: 'third' }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, type: 'image' }] }, { body: gatewayReply(startReply) });
  add('gateway', 'batch-start', { requests: [{ ...row, tools: {} }] }, { body: gatewayReply(startReply) });

  // Gateway status and cancellation.
  const statusCases = [
    { status: 'pending' },
    { status: 'completed', rawStatus: 'done', createdAt: '2026-01-02T00:00:00Z', expiresAt: '2026-01-03T00:00:00Z',
      requestCounts: { total: 3, pending: 1, completed: 1, failed: 1 }, error: { message: 'bad', type: 'x', code: null, statusCode: 500, extra: 1 },
      providerMetadata: { x: { y: 1 } }, extra: 9 },
    { status: 'failed', error: { message: 'bad' } },
    { status: 'failed', error: { message: 'bad', type: null, code: null, statusCode: null } },
    { status: 'failed', error: { code: 'x' } },
    { status: 'failed', error: 'bad' },
    { status: 'pending', requestCounts: { total: 3, completed: 1 } },
    { status: 'pending', requestCounts: { total: 3, pending: null, completed: 1, failed: 1 } },
    { status: 'pending', requestCounts: { total: 3, pending: true, completed: 1, failed: 1 } },
    { status: 'pending', requestCounts: null, rawStatus: null, createdAt: null, expiresAt: null, error: null, providerMetadata: null },
    { status: 'pending', createdAt: '2026-01-02T01:00:00+01:00' },
    { status: 'pending', rawStatus: 5 },
    { status: 'pending', providerMetadata: { x: 1 } },
    { status: 'cancelled' },
  ];
  for (const body of statusCases) add('gateway', 'batch-status', { batch: gatewayBatch }, { body: gatewayReply(body) });
  add('gateway', 'batch-status', { batch: { ...gatewayBatch, provider: 'openai.batch' } }, { body: gatewayReply({ status: 'pending' }) });
  add('gateway', 'batch-cancel', { batch: gatewayBatch }, { body: gatewayReply({ status: 'pending' }) });
  add('gateway', 'batch-cancel', { batch: gatewayBatch }, { body: gatewayReply({ status: 'pending', providerMetadata: { x: { y: 2 } } }) });
  add('gateway', 'batch-cancel', { batch: gatewayBatch }, { body: gatewayReply({ status: 'pending', providerMetadata: null }) });
  add('gateway', 'batch-cancel', { batch: gatewayBatch }, { body: gatewayReply({ status: 'unknown' }) });

  // Gateway results: text/reasoning projection, failures, usage, metadata and ordering.
  const resultLine = (body, newline = true) => JSON.stringify(body) + (newline ? '\n' : '');
  const succeeded = (id, result, extra = {}) => ({ type: 'text', id, status: 'succeeded', result, ...extra });
  const resultsBody = [
    succeeded('r1', { content: [{ type: 'text', text: 'hi' }, { type: 'reasoning', text: 'think', providerMetadata: { x: 1 } }],
      finishReason: { unified: 'stop', raw: 'end' },
      usage: { inputTokens: { total: 2, noCache: 2, cacheRead: 0, cacheWrite: 1 }, outputTokens: { total: 1, text: 1, reasoning: 0 }, raw: { x: 1 } },
      response: { id: 'resp', timestamp: '2026-01-02T00:00:00.000Z', modelId: 'openai/demo' },
      providerMetadata: { p: { q: 1 } }, extra: 5 }),
    { type: 'text', id: 'r2', status: 'failed', error: { message: 'no', code: 'x' }, providerMetadata: { a: 1 }, extra: 2 },
    { type: 'text', id: 'r3', status: 'cancelled', error: null, providerMetadata: null },
    { type: 'text', id: 'r4', status: 'expired', error: { message: 'old' } },
  ].map(line => JSON.stringify(line)).join('\n') + '\n';
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultsBody });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: '' });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: '\n\n' });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine({ type: 'text', id: 'r', status: 'cancelled' }, false) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine({ type: 'text', id: 'r', status: 'failed', error: null, providerMetadata: null }) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine({ type: 'text', id: 'r', status: 'unknown' }) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine({ type: 'image', id: 'r', status: 'cancelled' }) });
  // Left out: a succeeded row without `result`, which crashes the SDK.
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: '{bad\n' });
  const usageLine = succeeded('r', { content: [], finishReason: { unified: 'stop', raw: null },
    usage: { inputTokens: { total: 2, noCache: null, cacheRead: null, cacheWrite: null }, outputTokens: { total: null, text: null, reasoning: null }, raw: null },
    providerMetadata: null });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine(usageLine) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine(succeeded('r', { content: [], finishReason: { unified: 'stop' },
    usage: { inputTokens: { total: null }, outputTokens: { total: 2 } } })) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine(succeeded('r', { content: [], finishReason: { unified: 'stop' },
    usage: { inputTokens: { total: 2 }, outputTokens: {} }, response: { id: 'x', timestamp: '2026-01-02T01:00:00+01:00' } })) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine(succeeded('r', { content: [], finishReason: { unified: 'stop' },
    usage: { inputTokens: { total: 2 }, outputTokens: { total: 3 } }, response: { timestamp: null, modelId: 'm' } })) });
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine(succeeded('r', { content: [{ type: 'text', text: 5 }, { type: 'text', text: 'a' }],
    finishReason: { unified: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } })) });

  // Numbers in text fields print as JavaScript prints them.
  // Left out: -0.0 and 1e400, which JSON.stringify writes as 0 and null in the content.
  for (const text of ['1e21', '1E+2', '2.50', '1e-7', '123456789012345678901234', '[2.0,null,[1e2]]']) {
    add('gateway', 'batch-results', { batch: gatewayBatch }, { body: `{"type":"text","id":"r","status":"succeeded","result":{"content":[{"type":"text","text":"n "},` +
      `{"type":"text","text":${text}}],"finishReason":{"unified":"stop"},"usage":{"inputTokens":{"total":1},"outputTokens":{"total":1}}}}` });
  }

  // OpenAI list pagination, statuses, timestamps, error data and response validation.
  const job = (extra = {}) => ({ id: 'batch_a', status: 'in_progress', created_at: 1700000000, expires_at: 1700003000,
    request_counts: { total: 3, completed: 1, failed: 0 }, ...extra });
  const listBody = body => JSON.stringify({ object: 'list', ...body });
  add('openai', 'batch-list', { limit: 5, cursor: 'x & 🌍' }, { body: listBody({ data: [job()], has_more: true, last_id: 'batch_a' }) });
  add('openai', 'batch-list', {}, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { limit: null, cursor: null }, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { limit: 0 }, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { limit: -1 }, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { limit: 1.5 }, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { cursor: '' }, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { cursor: "a b+c/d?e&f=g#h!~*'()%中" }, { body: listBody({ data: [], has_more: false }) });
  add('openai', 'batch-list', { limit: 10, cursor: 'a/b?c=d' }, { body: listBody({ data: [
    job({ status: 'completed', output_file_id: 'out', error_file_id: 'err' }),
    job({ id: 'b2', status: 'failed', errors: { data: [{ code: 'bad', message: 'm' }] } }),
    job({ id: 'b3', status: 'expired', created_at: 1700000000.5, expires_at: null, request_counts: { total: 1, completed: 2, failed: 0 } }),
    job({ id: 'b4', status: 'weird', output_file_id: '', error_file_id: 'e' }),
  ], has_more: true, last_id: '' }) });
  add('openai', 'batch-list', {}, { body: listBody({ data: [job()], has_more: true }) });
  add('openai', 'batch-list', {}, { body: listBody({ data: [job()], has_more: true, last_id: null }) });
  add('openai', 'batch-list', {}, { body: listBody({ data: [], has_more: 'true', last_id: 'x' }) });
  add('openai', 'batch-list', {}, { body: listBody({ data: [] }) });
  add('openai', 'batch-list', {}, { body: listBody({ data: {}, has_more: false }) });
  add('openai', 'batch-list', {}, { body: '{bad' });

  for (const extra of [
    {}, { status: 'completed', output_file_id: 'out', error_file_id: 'err' },
    { status: 'failed', errors: { data: [{ code: 'bad', message: 'm', extra: 1 }] } },
    { status: 'failed', errors: { data: [{ code: null, message: null }] } },
    { status: 'expired', created_at: -1.5, expires_at: 0, request_counts: { total: 1, completed: 2, failed: 0 } },
    { created_at: 10000000000, expires_at: 253402300800 },
    { created_at: 1e20, expires_at: 'x' },
    { errors: { data: [{ code: 5, message: 'm' }] } },
    { request_counts: { total: 3, completed: 1, failed: 1, pending: 2, extra: 1 } },
    { request_counts: { total: 3, completed: 1 } },
    { output_file_id: null, error_file_id: null },
    { output_file_id: '', error_file_id: '' },
  ]) add('openai', 'batch-status', { batch: openaiBatch }, { body: JSON.stringify(job(extra)) });
  for (const id of ['b1', 'a/b', 'a b', 'a?b#c', 'a%20b']) {
    add('openai', 'batch-status', { batch: { ...openaiBatch, id } }, { body: JSON.stringify(job()) });
  }
  add('openai', 'batch-status', { batch: { ...openaiBatch, provider: 'gateway.batch' } }, { body: JSON.stringify(job()) });
  add('openai', 'batch-cancel', { batch: openaiBatch }, { body: JSON.stringify(job({ status: 'cancelling' })) });
  add('openai', 'batch-cancel', { batch: openaiBatch }, { body: JSON.stringify(job({ request_counts: { total: 'bad' } })) });

  await compareAsync('experimental', cases, batchReference, projectBlood);
}

async function testMediaGaps(compareAsync) {
  const initial = { timestamp: new Date(0).toISOString(), modelId: 'mock-model-id' };
  const metadata = { type: 'response-metadata', modelId: 'specific', headers: { test: 'yes' }, body: { info: true } };
  const audioPart = { type: 'audio', id: 'a', audio: 'AQI=', audioFormat: { type: 'pcm', sampleRate: 24000 } };
  const finishBase = { type: 'finish', usage: { seconds: 4 }, durationInSeconds: 4, providerMetadata: { x: { y: true } } };
  const end = {
    speech: finishBase,
    translate: { ...finishBase, sourceText: 'hi', outputText: 'salut' },
    transcribe: { ...finishBase, text: 'hi', segments: [], language: 'en' },
  };
  const ops = {
    speech: [ai.experimental_streamSpeech, mocks.Experimental_MockStreamingSpeechModelV4],
    translate: [ai.streamSpeechTranslation, mocks.Experimental_MockSpeechTranslationModelV4],
    transcribe: [ai.streamTranscription, mocks.MockTranscriptionModelV4],
  };
  const cases = [];
  const add = (op, parts, init = initial) => cases.push([op, init, parts]);

  for (const op of ['speech', 'translate', 'transcribe']) {
    const finish = end[op];
    const successParts = op === 'speech' ? [audioPart]
      : op === 'translate' ? [{ type: 'output-text-final', text: 'salut' }, audioPart]
      : [{ type: 'transcript-final', text: 'hi' }];
    for (const override of [{ usage: null }, { providerMetadata: null }, { usage: null, providerMetadata: null },
      { usage: {}, providerMetadata: {} }]) {
      add(op, [...successParts, { ...finish, ...override }]);
    }
    add(op, [...successParts, { type: 'finish', providerMetadata: null }]);
    add(op, [...successParts, { type: 'finish', usage: null }]);
    add(op, [{ type: 'stream-start', warnings: [] }, { type: 'stream-start', warnings: [{ type: 'other', message: 'late' }] }, ...successParts, finish]);
    add(op, [{ type: 'response-metadata', timestamp: null, modelId: null, headers: null, body: null }, metadata, ...successParts, finish]);
    add(op, [metadata, { type: 'response-metadata', timestamp: null, modelId: null, headers: null, body: null }, ...successParts, finish]);
    add(op, [...successParts, finish, { type: 'raw', rawValue: { after: 1 } }]);
    add(op, [...successParts, finish, ...successParts]);
    add(op, [...successParts, finish, { ...finish, providerMetadata: { late: { x: 1 } } }]);
    add(op, [...successParts, finish, { type: 'error', error: 'late' }]);
    add(op, [...successParts, finish, { type: 'stream-start', warnings: [{ type: 'other', message: 'after' }] }]);
    add(op, [{ type: 'stream-start', warnings: [] }, ...successParts, finish, { type: 'stream-start', warnings: [{ type: 'other', message: 'after' }] }]);
    for (const type of ['unknown', 'transcript-delta', 'transcript-final', 'output-text-final',
      'source-transcript-final', 'response-metadata']) {
      add(op, [...successParts, { type, text: 'x', rawValue: 1 }, finish]);
    }
    for (const error of [null, false, 0, '', { code: 400 }, ['x']]) {
      add(op, [...successParts, { type: 'error', error }]);
      add(op, [audioPart, { type: 'error', error }, finish]);
      add(op, [...successParts, { type: 'error', error }, finish]);
    }
    add(op, [{ type: 'error', error: 'before' }, { type: 'finish' }]);
  }

  add('speech', [{ ...audioPart, id: null }, finishBase]);
  add('speech', [{ ...audioPart, id: '' }, finishBase]);
  add('speech', [{ type: 'audio', audio: 'AQI=' }, finishBase]);
  add('speech', [{ type: 'audio', audio: 'AQI=', audioFormat: null }, finishBase]);
  add('speech', [{ type: 'audio', audio: '', providerMetadata: null }, finishBase]);
  add('speech', [{ type: 'audio', audio: '', providerMetadata: {} }, finishBase]);
  add('speech', [{ type: 'audio', audio: '', providerMetadata: { x: {} } }, finishBase]);
  add('speech', [{ ...audioPart, providerMetadata: null }, finishBase]);
  add('speech', [{ ...audioPart, providerMetadata: {} }, finishBase]);
  add('speech', [{ type: 'audio', audio: 'AQI', audioFormat: { type: 'pcm' } }, finishBase]);
  for (const audio of ['AQI=AQ==', 'no!', 'A', '====', 'A===', 'AQI=AQI=', 'AQI=,', '-_8=', 'a b\nc']) {
    add('speech', [{ type: 'audio', audio, audioFormat: { type: 'pcm' } }, finishBase]);
  }

  for (const finish of [
    { type: 'finish', sourceText: null, outputText: 'hi', providerMetadata: {} },
    { type: 'finish', sourceText: 'hi', outputText: null, providerMetadata: {} },
    { type: 'finish', sourceText: 'hi', outputText: '', providerMetadata: {} },
    { type: 'finish', sourceText: 'hi', providerMetadata: {} },
    { type: 'finish', outputText: 'hi', usage: null, providerMetadata: {} },
    { type: 'finish', outputText: 'hi', durationInSeconds: null, providerMetadata: {} },
  ]) add('translate', [{ type: 'output-text-final', text: 'hi' }, finish]);
  add('translate', [audioPart, { type: 'finish', providerMetadata: {} }]);
  add('translate', [{ type: 'audio', audio: '', providerMetadata: null }, { type: 'finish', providerMetadata: {} }]);

  for (const finish of [
    { type: 'finish', text: 'hi', segments: null, language: null, durationInSeconds: null, providerMetadata: {} },
    { type: 'finish', text: 'hi', providerMetadata: null },
    { type: 'finish', text: 'hi', segments: [{ text: 'a', startSecond: 0, endSecond: 1, extra: 1 }], providerMetadata: {} },
  ]) add('transcribe', [{ type: 'transcript-final', text: 'hi' }, finish]);
  for (const type of ['transcript-delta', 'transcript-partial', 'transcript-final', 'raw']) {
    add('transcribe', [{ type, text: 'hi', rawValue: { a: 1 } }, { type: 'finish', text: 'hi', segments: [], language: 'en', providerMetadata: {} }]);
  }

  await compareAsync('media', cases, async ([op, , parts]) => {
    const [factory, Model] = ops[op];
    const model = new Model({ doStream: async () => ({ stream: ReadableStream.from(parts) }) });
    const result = factory({ model, text: 'fixture', audio: ReadableStream.from([]), targetLanguage: 'en',
      inputAudioFormat: { type: 'pcm' }, onError: () => {}, _internal: { currentDate: () => new Date(0) } });
    const events = [];
    try {
      for await (const event of result.fullStream) {
        events.push(event.audio instanceof Uint8Array ? { ...event, audio: Array.from(event.audio) } : event);
      }
      const summary = {};
      for (const key of Object.keys(result)) if (!key.endsWith('Stream')) summary[key] = await result[key];
      return { events, summary };
    } catch (error) {
      return { events, error: error instanceof Error ? { ...error, message: error.message } : error };
    }
  });
}

const base64Of = bytes => Buffer.from(bytes).toString('base64');

async function gatewayReference(input) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push(canonicalRequest(requestFromSdk(url, init)));
    const response = input.response;
    const defaultType = input.kind === 'video' || input.operation === 'video' ? 'text/event-stream' : 'application/json';
    const headers = new Headers({ 'content-type': defaultType });
    for (const [name, value] of Object.entries(response.headers ?? {})) headers.set(name, value);
    return new Response(response.body, { status: response.status ?? 200, headers });
  };
  const api = createGateway({ apiKey: 'synthetic', fetch });
  const providerOptions = input.providerOptions === undefined ? undefined : JSON.parse(input.providerOptions);
  const payload = input.payload ?? {};
  const common = { ...(providerOptions !== undefined && { providerOptions }), maxRetries: 0 };
  try {
    let result;
    if (input.kind === 'speech') {
      result = await ai.generateSpeech({ model: api.speech(input.model), text: payload.text, voice: payload.voice, ...common });
      result = { mediaType: result.audio.mediaType, data: base64Of(result.audio.uint8Array) };
    } else if (input.kind === 'transcribe') {
      const audio = Buffer.from(payload.data, 'base64');
      const transcription = await ai.transcribe({ model: api.transcription(input.model), audio, ...common });
      result = transcription.text;
    } else if (input.kind === 'endpoint' && input.operation === 'speech') {
      const speech = await ai.generateSpeech({ model: api.speech(input.model), text: payload.text, voice: payload.voice,
        outputFormat: payload.outputFormat, instructions: payload.instructions, speed: payload.speed, language: payload.language, ...common });
      result = { mediaType: speech.audio.mediaType, data: base64Of(speech.audio.uint8Array) };
    } else if (input.kind === 'endpoint' && input.operation === 'video') {
      const video = await ai.experimental_generateVideo({ model: api.video(input.model), prompt: payload.prompt,
        duration: payload.duration, n: payload.n, aspectRatio: payload.aspectRatio, resolution: payload.resolution,
        fps: payload.fps, seed: payload.seed, generateAudio: payload.generateAudio, ...common });
      result = { mediaType: video.video.mediaType, data: base64Of(video.video.uint8Array) };
    } else if (input.kind === 'preview' && input.operation === 'video-start') {
      const started = await ai.experimental_startVideo({ model: api.video(input.model), prompt: payload.prompt,
        duration: payload.duration, n: payload.n, aspectRatio: payload.aspectRatio, resolution: payload.resolution,
        fps: payload.fps, seed: payload.seed, webhookUrl: payload.webhookUrl, generateAudio: payload.generateAudio, ...common });
      result = JSON.parse(JSON.stringify(started));
      delete result.response;
    } else if (input.kind === 'preview' && input.operation === 'video-status') {
      const status = await ai.experimental_getVideoStatus(api.video(input.model), { operation: payload.operation, maxRetries: 0 });
      result = JSON.parse(JSON.stringify(status));
      delete result.response;
    } else {
      throw new Error('unsupported reference ' + input.kind + ' ' + input.operation);
    }
    return { requests, result: JSON.parse(JSON.stringify(result)) };
  } catch (error) {
    return { requests, error: sdkError(error) };
  }
}

async function testNativeMediaGaps(compareAsync) {
  const cases = [];
  const add = (entry) => { cases.push({ kind: entry.kind, provider: 'gateway', model: 'fixture', operation: entry.operation,
    payload: entry.payload ?? {}, providerOptions: entry.providerOptions, response: { status: 200, ...entry.response } }); };

  const audio = {
    mp3: [0xff, 0xfb, 0x90, 0x00], aac: [0xff, 0xf1, 0x50, 0x80], wav: [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45],
    ogg: [0x4f, 0x67, 0x67, 0x53, 1, 2], flac: [0x66, 0x4c, 0x61, 0x43, 1], webm: [0x1a, 0x45, 0xdf, 0xa3, 1],
    mp4: [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 1], unknown: [1, 2, 3],
    id3: [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 12, 1, 2, 3, 4, 0xff, 0xfb, 0x90, 0x00],
  };
  for (const [name, bytes] of Object.entries(audio)) {
    const encoded = base64Of(bytes);
    add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, response: { body: JSON.stringify({ audio: encoded, warnings: [] }) } });
    add({ kind: 'transcribe', operation: 'transcribe', payload: { data: encoded, mediaType: 'audio/pcm' }, response: { body: JSON.stringify({ text: name }) } });
  }
  add({ kind: 'speech', operation: 'speech', payload: { text: '', voice: '' }, response: { body: JSON.stringify({ audio: base64Of(audio.mp3), warnings: [] }) } });
  add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, response: { headers: { 'Content-Type': 'audio/wav; codec=pcm' }, body: JSON.stringify({ audio: base64Of(audio.unknown), warnings: [] }) } });
  add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, response: { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audio: base64Of(audio.unknown), warnings: [] }) } });
  add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, response: { body: JSON.stringify({ audio: base64Of(audio.id3), warnings: [] }) } });
  add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, providerOptions: JSON.stringify({ gateway: { tags: ['x'] } }), response: { body: JSON.stringify({ audio: base64Of(audio.mp3), warnings: [] }) } });
  const id3Valid = [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 4, 1, 2, 3, 4, 0xff, 0xfb, 0x90, 0x00];
  add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, response: { body: JSON.stringify({ audio: base64Of(id3Valid), warnings: [] }) } });
  add({ kind: 'transcribe', operation: 'transcribe', payload: { data: base64Of(id3Valid), mediaType: 'audio/pcm' }, response: { body: JSON.stringify({ text: 'id3' }) } });
  add({ kind: 'transcribe', operation: 'transcribe', payload: { data: base64Of(audio.wav), mediaType: 'audio/pcm' }, providerOptions: JSON.stringify({ gateway: { tags: ['x'] } }), response: { body: JSON.stringify({ text: 'wav' }) } });
  // Endpoint speech options and media type fallbacks.
  for (const extra of [{}, { outputFormat: 'pcm' }, { outputFormat: 'audio/l16' }, { outputFormat: 'mp3' },
    { instructions: 'slow', speed: 1.5, language: 'en' }, { instructions: '', speed: 0, language: '' },
    { outputFormat: null, instructions: null, speed: null, language: null }]) {
    const payload = { text: 'Hi', voice: 'alloy', ...extra };
    add({ kind: 'endpoint', operation: 'speech', payload, response: { body: JSON.stringify({ audio: base64Of(audio.unknown), warnings: [] }) } });
  }
  add({ kind: 'transcribe', operation: 'transcribe', payload: { data: base64Of(audio.unknown), mediaType: 'audio/pcm' }, response: { body: JSON.stringify({ text: '' }) } });
  add({ kind: 'transcribe', operation: 'transcribe', payload: { data: base64Of(audio.unknown), mediaType: 'audio/pcm' }, response: { body: JSON.stringify({ text: 'hi', segments: [{ text: 'hi', startSecond: 0, endSecond: 1 }], language: 'en', durationInSeconds: 1.5 }) } });

  const videoEvent = body => 'data: ' + JSON.stringify(body) + '\n\n';
  const resultEvent = (videos, warnings = [], providerMetadata) => videoEvent({ type: 'result', videos, ...(warnings !== undefined && { warnings }), ...(providerMetadata !== undefined && { providerMetadata }) });
  for (const [label, video] of [
    ['mp4', { type: 'base64', data: base64Of([1, 2, 3]), mediaType: 'video/mp4' }],
    ['webm', { type: 'base64', data: base64Of([1, 2, 3]), mediaType: 'video/webm' }],
    ['empty media', { type: 'base64', data: base64Of([1, 2, 3]), mediaType: '' }],
  ]) {
    add({ kind: 'endpoint', operation: 'video', payload: { prompt: 'Hi' }, response: { body: resultEvent([video]) } });
  }
  add({ kind: 'endpoint', operation: 'video', payload: { prompt: '' }, response: { body: resultEvent([{ type: 'base64', data: base64Of([1]), mediaType: 'video/mp4' }]) } });
  for (const duration of [0, null, 5]) {
    add({ kind: 'endpoint', operation: 'video', payload: { prompt: 'Hi', duration }, response: { body: resultEvent([{ type: 'base64', data: base64Of([1]), mediaType: 'video/mp4' }]) } });
  }

  const startReply = (body) => JSON.stringify(body);
  add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi' }, response: { body: startReply({ operation: { id: 'vid' }, warnings: [], providerMetadata: { gateway: { jobId: 'j' } } }) } });
  add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi' }, response: { body: startReply({ operation: { id: 'vid' } }) } });
  add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi' }, response: { body: startReply({ operation: { id: 'vid' }, warnings: null, providerMetadata: null }) } });
  add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi' }, response: { body: startReply({ operation: 'op', warnings: [{ type: 'other', message: 'note' }], status: 'pending', videos: [] }) } });
  for (const duration of [0, null, 5]) {
    add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi', duration }, response: { body: startReply({ operation: { id: 'vid' }, warnings: [] }) } });
  }
  add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi' }, providerOptions: JSON.stringify({ gateway: { tags: ['x'] } }), response: { body: startReply({ operation: { id: 'vid' }, warnings: [] }) } });
  for (const extra of [{ n: 2 }, { aspectRatio: '16:9' }, { resolution: '1280x720' }, { fps: 24 }, { seed: 0 },
    { seed: null }, { webhookUrl: 'https://example.invalid/hook' }, { webhookUrl: '' },
    { n: 1, aspectRatio: '16:9', resolution: '1280x720', fps: 24, seed: 7, duration: 4 }]) {
    add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi', ...extra },
      response: { body: startReply({ operation: { id: 'vid' }, warnings: [] }) } });
  }
  for (const extra of [{ n: 2 }, { aspectRatio: '16:9' }, { resolution: '1280x720' }, { fps: 24 }, { seed: 0 }]) {
    add({ kind: 'endpoint', operation: 'video', payload: { prompt: 'Hi', ...extra },
      response: { body: resultEvent([{ type: 'base64', data: base64Of([1]), mediaType: 'video/mp4' }]) } });
  }

  const statusCases = [
    ['pending empty', { status: 'pending' }],
    ['pending null fields', { status: 'pending', warnings: null, providerMetadata: null }],
    ['pending extra', { status: 'pending', warnings: [{ type: 'other', message: 'w' }], providerMetadata: { x: { y: 1 } }, videos: [] }],
    ['completed', { status: 'completed', videos: [{ type: 'base64', data: base64Of([1, 2, 3]), mediaType: 'video/mp4' }], warnings: [], providerMetadata: { x: { y: 1 } } }],
    ['completed extra video field', { status: 'completed', videos: [{ type: 'base64', data: base64Of([1, 2, 3]), mediaType: '', extra: 1 }] }],
    ['completed null fields', { status: 'completed', videos: [], warnings: null, providerMetadata: null }],
    ['error', { status: 'error', error: 'failed' }],
    ['error metadata', { status: 'error', error: 'failed', providerMetadata: { x: { y: 1 } }, warnings: [] }],
    ['cancelled', { status: 'cancelled' }],
    ['cancelled metadata', { status: 'cancelled', providerMetadata: { x: { y: 1 } } }],
    ['unknown', { status: 'queued' }],
  ];
  for (const [label, body] of statusCases) {
    add({ kind: 'preview', operation: 'video-status', payload: { operation: { id: 'vid' } }, response: { body: JSON.stringify(body) } });
  }
  for (const operation of [null, 'op', 5, { id: 'vid', extra: true }]) {
    add({ kind: 'preview', operation: 'video-status', payload: { operation }, response: { body: JSON.stringify({ status: 'pending' }) } });
  }

  for (const body of [
    { audio: base64Of(audio.mp3), warnings: null },
    { audio: base64Of(audio.mp3), warnings: [{ type: 'bad' }] },
    { audio: base64Of(audio.mp3), warnings: [{ type: 'other', message: 'x', extra: 1 }] },
    { audio: base64Of(audio.mp3), usage: null },
    { audio: base64Of(audio.mp3), usage: [] },
    { audio: base64Of(audio.mp3), providerMetadata: null },
    { audio: base64Of(audio.mp3), providerMetadata: { x: 1 } },
    { audio: 5 },
    {},
  ]) add({ kind: 'speech', operation: 'speech', payload: { text: 'Hi', voice: 'alloy' }, response: { body: JSON.stringify(body) } });
  for (const body of [
    {}, { text: 5 }, { text: 'hi', segments: null }, { text: 'hi', segments: {} },
    { text: 'hi', segments: [{ text: 'a', startSecond: '0', endSecond: 1 }] },
    { text: 'hi', segments: [{ text: 'a', startSecond: 0, endSecond: 1, extra: 1 }] },
    { text: 'hi', words: null }, { text: 'hi', words: [1] }, { text: 'hi', language: 5 }, { text: 'hi', language: null },
    { text: 'hi', durationInSeconds: '2' }, { text: 'hi', durationInSeconds: null },
    { text: 'hi', warnings: null }, { text: 'hi', warnings: [{ type: 'bad' }] },
    { text: 'hi', usage: null }, { text: 'hi', usage: [] },
    { text: 'hi', providerMetadata: null }, { text: 'hi', providerMetadata: { x: 1 } },
  ]) add({ kind: 'transcribe', operation: 'transcribe', payload: { data: base64Of(audio.unknown), mediaType: 'audio/pcm' }, response: { body: JSON.stringify(body) } });

  for (const body of [
    { operation: { id: 'vid' }, warnings: [{ type: 'other', message: 'x', extra: 1 }] },
    { operation: { id: 'vid' }, warnings: [{ type: 'unsupported', feature: 'f' }] },
    { operation: { id: 'vid' }, warnings: [{ type: 'deprecated', setting: 'a', message: 'b', extra: 1 }] },
    { operation: { id: 'vid' }, warnings: [{ type: 'bad' }] },
    { operation: { id: 'vid' }, warnings: [{ type: 'other', message: 5 }] },
    { operation: { id: 'vid' }, providerMetadata: { x: { videos: [] } } },
    { operation: { id: 'vid' }, providerMetadata: { x: { videos: 'bad' } } },
    { operation: { id: 'vid' }, providerMetadata: { x: 1 } },
  ]) add({ kind: 'preview', operation: 'video-start', payload: { prompt: 'Hi' }, response: { body: JSON.stringify(body) } });
  for (const body of [
    { status: 'pending', warnings: [{ type: 'other', message: 'x', extra: 1 }] },
    { status: 'pending', warnings: [{ type: 'deprecated' }] },
    { status: 'pending', providerMetadata: { x: { videos: 'bad' } } },
    { status: 'completed', videos: [{ type: 'unknown' }] },
    { status: 'completed', videos: [{ type: 'base64', data: 'x' }] },
    { status: 'completed', videos: [{ type: 'url', url: 'https://example.invalid/v', mediaType: 'video/mp4', extra: 1 }] },
    { status: 'completed', videos: [{ type: 'uploaded', mediaType: 'video/mp4', extra: 1 }], warnings: null },
  ]) add({ kind: 'preview', operation: 'video-status', payload: { operation: { id: 'vid' } }, response: { body: JSON.stringify(body) } });
  for (const body of [
    'data: ' + JSON.stringify({ type: 'result', videos: [{ type: 'base64', data: base64Of([1]), mediaType: 'video/mp4' }], warnings: null }) + '\n\n',
    'data: ' + JSON.stringify({ type: 'result', videos: [{ type: 'base64', data: base64Of([1]), mediaType: 'video/mp4' }], warnings: [{ type: 'bad' }] }) + '\n\n',
    'data: ' + JSON.stringify({ type: 'result', videos: [{ type: 'unknown' }] }) + '\n\n',
    'data: ' + JSON.stringify({ type: 'result', videos: [{ type: 'base64', data: 'x' }] }) + '\n\n',
    'data: ' + JSON.stringify({ type: 'result', videos: [{ type: 'base64', data: base64Of([1]), mediaType: 'video/mp4', extra: 1 }] }) + '\n\n',
    '',
  ]) add({ kind: 'endpoint', operation: 'video', payload: { prompt: 'Hi' }, response: { body } });

  await compareAsync('experimental', cases, gatewayReference, projectBlood);
}

async function testRealtimeGaps(compare, compareAsync) {
  const model = createOpenAI({ apiKey: 'synthetic' }).experimental_realtime('gpt-realtime');
  const incoming = [];
  const nulls = { session: { id: null }, item: { id: null }, item_id: null, response: { id: null, status: null, usage: null },
    response_id: null, transcript: null, delta: null, text: null, previous_item_id: null, name: null, call_id: null,
    arguments: null, usage: null, error: { message: null, code: null, event_id: null }, message: null, code: null };
  for (const type of ['session.created', 'session.updated', 'input_audio_buffer.speech_started',
    'input_audio_buffer.speech_stopped', 'input_audio_buffer.committed', 'conversation.item.added',
    'conversation.item.input_audio_transcription.completed', 'response.created', 'response.done',
    'response.output_item.added', 'response.output_item.done', 'response.content_part.added', 'response.content_part.done',
    'response.output_audio.delta', 'response.output_audio.done', 'response.output_audio_transcript.delta',
    'response.output_audio_transcript.done', 'response.output_text.delta', 'response.output_text.done',
    'response.function_call_arguments.delta', 'response.function_call_arguments.done', 'error', 'unrecognized']) {
    incoming.push({ type });
    incoming.push({ type, ...nulls });
    incoming.push({ type, ...Object.fromEntries(Object.keys(nulls).map(key => [key, key === 'usage' ? {} : key === 'error' ? {} : false])) });
  }
  for (const usage of [
    { input_tokens: 0, output_tokens: 0, input_token_details: { audio_tokens: 0, text_tokens: 0, cached_tokens: 0,
      cached_tokens_details: { audio_tokens: 0, text_tokens: 0 } }, output_token_details: { audio_tokens: 0, text_tokens: 0 } },
    { input_tokens: null, output_tokens: null, input_token_details: null, output_token_details: null },
    { input_tokens: 1, input_token_details: { cached_tokens_details: null }, output_token_details: {} },
    { type: 'duration', seconds: 0 },
    { type: 'duration', seconds: null },
    { type: 'duration' },
    { type: 'tokens', seconds: 5, input_tokens: 2, output_tokens: 3, input_token_details: { audio_tokens: 1, text_tokens: 1 } },
    { seconds: 4 },
  ]) {
    incoming.push({ type: 'response.done', response: { id: 'r', status: 'completed', usage } });
    incoming.push({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'hi', usage });
  }
  for (const transcript of ['', null, false, 0, 5, { a: 1 }]) {
    incoming.push({ type: 'conversation.item.input_audio_transcription.completed', transcript });
  }
  for (const error of [null, false, { message: null, code: null, event_id: null }, { message: 'boom', code: 'c', event_id: 'e' }, { message: 5, code: 6, event_id: 7 }]) {
    incoming.push({ type: 'error', error, message: null, code: null });
    incoming.push({ type: 'error', error, message: 'outer', code: 'outer' });
  }
  for (const item of [null, undefined, {}, { id: null }, { id: '' }]) {
    for (const id of [null, undefined, 'x']) {
      const row = { type: 'conversation.item.added', item, item_id: id };
      incoming.push(row);
    }
  }
  for (const type of [null, false, 0, '', {}, []]) incoming.push({ type });
  for (const raw of [false, 0, '', [], {}]) incoming.push(raw);
  const cleanIncoming = incoming.map(value => JSON.parse(JSON.stringify(value)));
  compare('rt-in', cleanIncoming, input => {
    try { return JSON.parse(JSON.stringify(model.parseServerEvent(input))); }
    catch (error) { return { parseError: error.name, message: error.message }; }
  });

  const events = [];
  const configs = [
    {}, { instructions: null, outputModalities: null },
    { inputAudioFormat: null }, { inputAudioFormat: { type: 'pcm' } }, { inputAudioFormat: { type: 'pcm', rate: null } },
    { inputAudioFormat: { type: null, rate: 0 } }, { inputAudioFormat: false }, { inputAudioFormat: {} },
    { inputAudioTranscription: null }, { inputAudioTranscription: {} }, { inputAudioTranscription: false },
    { inputAudioTranscription: { model: null, language: null, prompt: null } },
    { inputAudioTranscription: { model: 'm', language: 'en', prompt: 'p', extra: 1 } },
    { inputAudioTranscription: 'x' }, { inputAudioTranscription: [] }, { inputAudioTranscription: 0 },
    { turnDetection: null }, { turnDetection: 'bad' }, { turnDetection: { type: 'disabled', threshold: 0.5 } },
    { turnDetection: { type: 'server-vad', threshold: null, silenceDurationMs: 0, prefixPaddingMs: null, extra: 1 } },
    { turnDetection: { type: 'semantic-vad', threshold: false } }, { turnDetection: { type: 'other' } },
    { outputAudioFormat: null }, { outputAudioFormat: { type: 'pcm', rate: null } },
    { outputAudioFormat: { type: 'mp3', rate: 0 } }, { outputAudioFormat: false }, { outputAudioFormat: {} },
    { voice: null }, { voice: 'alloy', extra: 1 }, { tools: null }, { tools: [] }, { tools: {} },
    { tools: [{}] }, { tools: [{ type: 'function', name: 'f', description: null, parameters: null, extra: 1 }] },
    { providerOptions: null }, { providerOptions: {} }, { providerOptions: { type: 'override', custom: { a: 1 }, tools: null } },
    { providerOptions: 'x' }, { providerOptions: [] },
    { inputAudioFormat: { type: 'pcm' }, turnDetection: { type: 'disabled' }, outputAudioFormat: { type: 'pcm' },
      inputAudioTranscription: { language: 'en' }, voice: 'alloy', instructions: 'hi', outputModalities: ['text'],
      tools: [{ type: 'function', name: 'f', parameters: { type: 'object' } }], providerOptions: { foo: 1 } },
  ];
  for (const config of configs) events.push({ type: 'session-update', eventId: 'e', config });
  events.push({ type: 'session-update', config: {}, eventId: null });
  events.push({ type: 'session-update', config: false });
  events.push({ type: 'input-audio-append', audio: 'AQI=', eventId: null });
  events.push({ type: 'input-audio-append', audio: null });
  events.push({ type: 'input-audio-append', eventId: 'e', audio: 'AQI=' });
  events.push({ type: 'input-audio-append' });
  for (const item of [
    { type: 'text-message', role: null, text: null }, { type: 'text-message', role: 'user', text: 'hi', extra: 1 },
    { type: 'text-message' }, { type: 'audio-message', role: 'user', audio: null }, { type: 'audio-message' },
    { type: 'function-call-output', callId: null, output: null }, { type: 'function-call-output', callId: 'c', output: { a: 1 }, extra: 1 },
    { type: 'function-call-output' }, {}, { type: 'bad' },
  ]) events.push({ type: 'conversation-item-create', item });
  for (const event of [
    { type: 'conversation-item-truncate', itemId: null, contentIndex: null, audioEndMs: null },
    { type: 'conversation-item-truncate', itemId: 'i', contentIndex: 0, audioEndMs: 10, eventId: 'e' }, { type: 'conversation-item-truncate' },
    { type: 'response-create' }, { type: 'response-create', options: null }, { type: 'response-create', options: {} },
    { type: 'response-create', options: { instructions: null, metadata: null, modalities: null } },
    { type: 'response-create', options: { instructions: 'hi', metadata: { a: 1 }, modalities: ['text'], extra: 1 } },
    { type: 'response-create', options: false }, { type: 'response-create', options: [] },
    { type: 'response-cancel', eventId: 'e' }, { type: 'input-audio-commit' }, { type: 'input-audio-clear' },
    { type: 'input-video-append', frame: 'x' }, { type: 'unknown-event' }, { type: null },
  ]) events.push(event);

  const cleanEvents = events.map(value => JSON.parse(JSON.stringify(value)));
  await compareAsync('rt-out', [true, false].flatMap(flag => cleanEvents.map(event => [flag, event, true])),
    async ([flag, event]) => {
      const options = { intent: flag ? 'transcription' : 'conversation' };
      const { url } = await model.getServerWebSocketConfig(options);
      try {
        return [url, model.serializeClientEvent(event, options) ?? null];
      } catch (error) {
        const refused = /^OpenAI realtime transcription sessions do not support '(\w+)'\.$/.exec(error.message);
        if (refused === null) throw error;
        return { unsupported: refused[1] };
      }
    });
}
