import * as ai from 'ai';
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
  return { method: request.method, url: request.url, headers, body: request.body };
}

const sdkError = error => {
  if (error?.name === 'AI_InvalidArgumentError' || error?.name === 'AI_InvalidPromptError') return { kind: 'InvalidInput' };
  if (error?.name === 'AI_UnsupportedFunctionalityError') return { kind: 'Unsupported' };
  if (typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600) {
    return { kind: 'Http', status: error.statusCode };
  }
  if (error?.name === 'AI_APICallError' || error?.name === 'GatewayResponseError' || error?.name === 'AI_TypeValidationError' ||
      error?.name === 'AI_RetryError' || error?.name === 'AI_JSONParseError' || error?.name === 'TypeError' || error?.name === 'RangeError') {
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
  add('gateway', 'batch-results', { batch: gatewayBatch }, { body: resultLine({ type: 'text', id: 'r', status: 'succeeded' }) });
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
