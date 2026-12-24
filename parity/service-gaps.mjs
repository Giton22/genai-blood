import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGateway } from '@ai-sdk/gateway';
import { tracingChannel } from 'node:diagnostics_channel';
import { withRetryClock } from './retry.mjs';

const opt = value => value ?? null;

const telemetryModels = {
  chat: fetch => createOpenAI({ apiKey: 'test', fetch }).chat('demo'),
  responses: fetch => createOpenAI({ apiKey: 'test', fetch }).responses('demo'),
  anthropic: fetch => createAnthropic({ apiKey: 'test', fetch })('demo'),
  google: fetch => createGoogle({ apiKey: 'test', fetch })('demo'),
  compatible: fetch => createOpenAICompatible({
    name: 'compatible', apiKey: 'test', baseURL: 'https://example.test/v1', fetch,
  })('demo'),
};

// Both sides receive the same HTTP replies. Aborting happens inside the named callback.
async function telemetryReference(input) {
  const events = [];
  const abort = new AbortController();
  if (input.abort === 'start') abort.abort();
  let replies = 0;
  const fetch = async (_url, init) => {
    init.signal?.throwIfAborted();
    const reply = input.replies[replies++];
    if (input.abort === 'request') abort.abort();
    return new Response(reply.body, { status: reply.status, headers: {
      'content-type': input.stream && reply.status === 200 ? 'text/event-stream' : 'application/json' } });
  };
  let failed = false;
  await withRetryClock(Date.parse('2026-01-01T00:00:00Z'), async () => {
    const diagnostics = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL);
    const record = (context, phase) => {
      const { stepNumber, callId, operationId, provider, modelId } = context.event;
      events.push(['trace', context.type, phase, opt(stepNumber), opt(callId), opt(operationId),
        opt(provider), opt(modelId), phase === 'finish' && context.error !== undefined]);
    };
    const hooks = {
      start: context => record(context, 'start'),
      asyncEnd: context => record(context, 'finish'),
    };
    diagnostics.subscribe(hooks);
    try {
      const settings = {
        model: telemetryModels[input.provider](fetch), prompt: 'hi', maxRetries: input.maxRetries ?? 0,
        stopWhen: ai.isStepCount(input.limit ?? 20), abortSignal: abort.signal, toolCallConcurrency: 1,
        _internal: { generateCallId: () => 'call_fixed' },
        ...(input.streamRetries && { streamRetries: input.streamRetries }),
        tools: { t: ai.tool({
          inputSchema: ai.jsonSchema({ type: 'object' }),
          execute: async () => {
            if (input.abort === 'tool') abort.abort();
            if (input.toolError) throw new Error('tool failed');
            return '42';
          },
        }) },
        onStepEnd: step => { events.push(['observe', step.stepNumber, step.finishReason,
          opt(step.usage.inputTokens), opt(step.usage.outputTokens), step.toolCalls.length]); },
      };
      if (input.stream) {
        const result = ai.streamText({ ...settings, onError: () => {} });
        await result.consumeStream({ onError: () => {} });
        await result.finishReason;
      } else await ai.generateText(settings);
    } catch {
      failed = true;
    } finally {
      // Stream spans end when their completion promises settle.
      for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
      diagnostics.unsubscribe(hooks);
    }
  });
  return { events, failed };
}

const telemetryUsage = { prompt_tokens: 2, completion_tokens: 1 };
const chatReply = message => ({ status: 200, body: JSON.stringify({
  choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: telemetryUsage }) });
const chatCall = (id, name = 't') => ({ id, type: 'function', function: { name, arguments: '{}' } });
const sse = rows => ({ status: 200, body: rows.map(row => `data: ${JSON.stringify(row)}\n\n`).join('') + 'data: [DONE]\n\n' });
const chatStream = (delta, finish) => sse([
  { choices: [{ index: 0, delta }] },
  { choices: [{ index: 0, delta: {}, finish_reason: finish }] },
  { choices: [], usage: telemetryUsage },
]);
const refusal = { status: 400, body: JSON.stringify({ error: { message: 'bad', type: 'invalid_request_error' } }) };
const overload = { status: 500, body: JSON.stringify({ error: { message: 'busy', type: 'server_error' } }) };

const providerReplies = {
  responses: [
    { status: 200, body: JSON.stringify({ id: 'r', created_at: 1, model: 'demo', status: 'completed',
      output: [{ type: 'message', id: 'm', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: 'done', annotations: [] }] }],
      usage: { input_tokens: 2, output_tokens: 1 } }) },
    sse([
      { type: 'response.created', response: { id: 'r', created_at: 1, model: 'demo' } },
      { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm' } },
      { type: 'response.output_text.delta', item_id: 'm', output_index: 0, content_index: 0, delta: 'done' },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm' } },
      { type: 'response.completed', response: { usage: { input_tokens: 2, output_tokens: 1 } } },
    ]),
  ],
  anthropic: [
    { status: 200, body: JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'demo',
      content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 2, output_tokens: 1 } }) },
    sse([
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'demo', content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 2, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]),
  ],
  google: [
    { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'done' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 } }) },
    sse([{ candidates: [{ content: { parts: [{ text: 'done' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 } }]),
  ],
  compatible: [chatReply({ content: 'done' }), chatStream({ content: 'done' }, 'stop')],
};

function telemetryCases() {
  const cases = [];
  for (const stream of [false, true]) {
    const text = stream ? chatStream({ content: 'done' }, 'stop') : chatReply({ content: 'done' });
    const calls = (...items) => stream
      ? chatStream({ tool_calls: items.map((item, index) => ({ index, ...item })) }, 'tool_calls')
      : chatReply({ content: null, tool_calls: items });
    const once = calls(chatCall('a'));
    const add = (replies, fields = {}) => cases.push({ kind: 'telemetry', provider: 'chat', stream, replies, ...fields });
    add([text]);
    add([text], { limit: 1 });
    add([once, text]);
    add([once, text], { limit: 1 });
    add([once, text], { toolError: true });
    add([calls(chatCall('a'), chatCall('b')), text]);
    add([calls(chatCall('a'), chatCall('b')), text], { toolError: true });
    add([once, calls(chatCall('b')), text]);
    add([overload, text], { maxRetries: 1 });
    add([overload, overload, text], { maxRetries: 2 });
    add([once, overload, text], { maxRetries: 2 });
    add([overload, once, overload, text], { maxRetries: 1 });
    for (const [provider, replies] of Object.entries(providerReplies)) {
      add([replies[stream ? 1 : 0]], { provider });
      add([overload, replies[stream ? 1 : 0]], { provider, maxRetries: 1 });
    }
    if (stream) {
      const partial = sse([{ choices: [{ index: 0, delta: { content: 'do' } }] },
        { error: { message: 'busy', type: 'server_error', code: null, param: null } }]);
      const early = sse([{ error: { message: 'busy', type: 'server_error', code: null, param: null } }]);
      add([partial, text], { streamRetries: 1 });
      add([partial, overload, text], { streamRetries: 1, maxRetries: 1 });
      add([early, text], { maxRetries: 1 });
      // The SDK never ends the step span of a stream whose request fails or aborts.
      // Blood ends it, so those runs have no comparison here.
      continue;
    }
    add([{ status: 200, body: '{' }]);
    add([refusal]);
    add([overload, text]);
    add([overload, overload, overload], { maxRetries: 2 });
    add([overload, refusal], { maxRetries: 2 });
    add([once, refusal], { maxRetries: 2 });
    add([text], { abort: 'start' });
    add([text], { abort: 'start', limit: 1 });
    add([overload, text], { abort: 'request', maxRetries: 2 });
    add([once, text], { abort: 'tool' });
    add([once, text], { abort: 'tool', toolError: true });
  }
  return cases;
}

const parseRequestHeaders = raw => {
  const headers = {};
  for (const line of raw) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return headers;
};

const bloodGatewayRequest = raw => ({
  method: raw.method,
  url: raw.url,
  headers: Array.isArray(raw.headers) ? parseRequestHeaders(raw.headers) : raw.headers,
  body: typeof raw.body === 'string' ? (raw.body === '' ? null : JSON.parse(raw.body)) : raw.body,
});

const sdkGatewayRequest = (url, init = {}) => {
  const headers = Object.fromEntries([...new Headers(init.headers)]);
  delete headers['user-agent'];
  return {
    method: init.method ?? 'GET', url: String(url), headers,
    body: init.body == null || init.body === '' ? null : JSON.parse(init.body),
  };
};

const gatewayFailure = error => ({
  name: error?.name ?? 'Error',
  type: error?.type ?? null,
  statusCode: error?.statusCode ?? null,
  isRetryable: error?.isRetryable ?? null,
  generationId: error?.generationId ?? null,
  message: error?.message ?? null,
});

function projectBloodGateway(value) {
  if (!value || !Array.isArray(value.requests)) return value;
  const out = { requests: value.requests.map(bloodGatewayRequest) };
  if ('result' in value) out.result = value.result;
  if ('error' in value) {
    const error = value.error;
    out.error = error && typeof error.kind === 'string' ? error : {
      name: error.name, type: error.type, statusCode: error.statusCode,
      isRetryable: error.isRetryable, generationId: error.generationId ?? null, message: error.message,
    };
  }
  return out;
}

async function gatewayReference(input) {
  const requests = [];
  const responses = input.responses ?? [];
  let index = 0;
  const fetch = async (url, init = {}) => {
    requests.push(sdkGatewayRequest(url, init));
    const response = responses[Math.min(index++, responses.length - 1)] ?? { status: 500, body: '' };
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const [name, value] of Object.entries(response.headers ?? {})) headers.set(name, value);
    return new Response(response.body ?? '', { status: response.status ?? 200, headers });
  };
  const header_object = input.headers
    ? Object.fromEntries(input.headers.map(line => {
        const at = line.indexOf(':');
        return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
      }))
    : undefined;
  const api = createGateway({
    apiKey: 'synthetic', fetch,
    ...(input.baseURL !== undefined && { baseURL: input.baseURL }),
    ...(header_object !== undefined && { headers: header_object }),
  });
  const maxRetries = input.maxRetries ?? 0;
  const payload = input.payload ?? {};
  const run = async () => {
    try {
      let result;
      if (input.operation === 'embed') {
        result = (await ai.embedMany({
          model: api.embeddingModel(input.model), values: payload.values, maxRetries,
        })).embeddings;
      } else if (input.operation === 'rerank') {
        const ranked = await ai.rerank({
          model: api.rerankingModel(input.model), query: payload.query,
          documents: payload.documents, topN: payload.topN, maxRetries,
        });
        result = ranked.ranking.map(entry => ({ index: entry.originalIndex, score: entry.score }));
      } else throw new Error('gateway operation');
      return { requests, result };
    } catch (error) {
      return { requests, error: gatewayFailure(error) };
    }
  };
  return maxRetries > 0
    ? await withRetryClock(Date.parse('2026-01-01T00:00:00Z'), run)
    : await run();
}

function gatewayCases() {
  const cases = [];
  const embedPayload = { values: ['one', 'two'] };
  const rerankPayload = { query: 'q', documents: ['one', 'two'], topN: 1 };
  const success = {
    embed: JSON.stringify({ embeddings: [[0.5], [0.25]], warnings: [] }),
    rerank: JSON.stringify({ ranking: [{ index: 1, relevanceScore: 0.8 }], warnings: [] }),
  };
  const add = (operation, input) => cases.push({
    kind: 'gateway', operation, model: 'openai/demo',
    payload: operation === 'embed' ? embedPayload : rerankPayload, ...input,
  });

  const bodies = [
    { error: { message: 'bad request', type: 'invalid_request_error' } },
    { error: { message: 'auth failed', type: 'authentication_error' } },
    { error: { message: 'rate limited', type: 'rate_limit_exceeded' } },
    { error: { message: 'missing model', type: 'model_not_found', param: { modelId: 'm1' } } },
    { error: { message: 'missing', type: 'not_found' } },
    { error: { message: 'server', type: 'internal_server_error' } },
    { error: { message: 'dependency', type: 'failed_dependency' } },
    { error: { message: 'rule', type: 'forbidden', param: { ruleId: 'r1' } } },
    { error: { message: 'policy', type: 'access_policy_denied', param: { policyIds: ['p1'], removedModels: ['m'], removedProviders: ['x'] } } },
    { error: { message: 'unknown', type: 'future_type' } },
    { error: { message: 'null type', type: null } },
    { error: { message: 'missing type' } },
    { error: { message: '', type: 'invalid_request_error' } },
    { error: { message: 'with generation', type: 'invalid_request_error' }, generationId: 'gen-1' },
    { error: { message: 'with generation', type: 'authentication_error' }, generationId: 'gen-2' },
    { error: { message: 'empty generation', type: 'invalid_request_error' }, generationId: '' },
    { error: { message: 'null generation', type: 'invalid_request_error' }, generationId: null },
    { error: { message: 'code number', type: 'invalid_request_error', code: 42 } },
    { error: { message: 'code string', type: 'invalid_request_error', code: 'E_BAD' } },
    { error: { message: 'code null', type: 'invalid_request_error', code: null } },
    { error: { message: 'param any', type: 'invalid_request_error', param: ['a'] } },
    { error: { message: 5, type: 'invalid_request_error' } },
    { error: { type: 'invalid_request_error' } },
    { error: { message: 'bad type', type: 5 } },
    { error: { message: 'bad code', type: 'invalid_request_error', code: true } },
    { error: 'text' },
    {},
    { generationId: 'gen-invalid' },
    { generationId: '' },
    { generationId: null },
    { error: { message: 'bad generation', type: 'invalid_request_error' }, generationId: true },
    'oops', '{', 'null', '[]', '"text"', '5', '',
  ];
  const statuses = [400, 401, 403, 404, 408, 409, 424, 429, 500, 502, 503];
  for (const body of bodies) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    for (const status of statuses) {
      for (const operation of ['embed', 'rerank']) {
        add(operation, {
          maxRetries: 0, responses: [{ status, body: text }],
        });
      }
    }
  }

  for (const operation of ['embed', 'rerank']) {
    for (const baseURL of [undefined, 'https://example.test/api', 'https://example.test/api/',
      'https://example.test/api///', 'https://example.test']) {
      for (const headers of [undefined, ['X-Test: yes'], ['Authorization: Bearer override'],
        ['ai-model-id: custom-model'], ['content-type: text/plain']]) {
        add(operation, {
          maxRetries: 0, ...(baseURL !== undefined && { baseURL }),
          ...(headers !== undefined && { headers }),
          responses: [{ status: 200, body: success[operation] }],
        });
      }
    }
    for (const headers of [['ai-gateway-auth-method: oidc'], ['ai-gateway-auth-method: bad']]) {
      add(operation, {
        maxRetries: 0, headers,
        responses: [{ status: 401, body: JSON.stringify({ error: { message: 'no', type: 'authentication_error' } }) }],
      });
    }
    for (const maxRetries of [0, 1, 2]) {
      const error = { status: 500, body: JSON.stringify({ error: { message: 'busy', type: 'internal_server_error' } }) };
      add(operation, { maxRetries, responses: [error, { status: 200, body: success[operation] }] });
      add(operation, { maxRetries, responses: [{ status: 400, body: JSON.stringify({ error: { message: 'bad', type: 'invalid_request_error' } }) }, { status: 200, body: success[operation] }] });
      add(operation, { maxRetries, responses: [{ status: 500, body: 'oops' }, { status: 200, body: success[operation] }] });
      add(operation, { maxRetries, responses: [{ status: 401, body: JSON.stringify({ error: { message: 'no', type: 'authentication_error' } }) }, { status: 200, body: success[operation] }] });
    }
    add(operation, { maxRetries: 2, responses: [{ status: 429, body: JSON.stringify({ error: { message: 'slow', type: 'rate_limit_exceeded' } }) }, { status: 500, body: JSON.stringify({ error: { message: 'busy', type: 'internal_server_error' } }) }, { status: 200, body: success[operation] }] });
  }
  return cases;
}

export async function testServiceGaps(compare, compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareAsync('service-gap', telemetryCases(), telemetryReference);
    await compareAsync('service-gap', gatewayCases(), gatewayReference, projectBloodGateway);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
