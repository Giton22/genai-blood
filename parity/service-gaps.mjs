import * as ai from 'ai';
import * as mocks from 'ai/test';
import { createGateway } from '@ai-sdk/gateway';
import { tracingChannel } from 'node:diagnostics_channel';
import { withRetryClock } from './retry.mjs';

const opt = value => value ?? null;

async function telemetryReference(input) {
  const behavior = input.behavior ?? 'ok';
  const callId = input.callId ?? 'call_fixed';
  const events = [];
  let failed = false;
  const run = async () => {
    const diagnostics = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL);
    const record = (context, phase) => {
      const event = context.event;
      events.push(['trace', context.type, phase, opt(event?.stepNumber), opt(event?.callId),
        opt(event?.operationId), opt(event?.provider), opt(event?.modelId)]);
    };
    const hooks = {
      start: context => record(context, 'start'),
      asyncEnd: context => record(context, 'finish'),
    };
    diagnostics.subscribe(hooks);
    try {
      let calls = 0;
      const model = new mocks.MockLanguageModelV4({
        provider: 'openai.chat', modelId: 'demo',
        doGenerate: async options => {
          if (behavior === 'abort') options.abortSignal?.throwIfAborted();
          if (behavior === 'error') throw new ai.APICallError({ message: 'boom', statusCode: 500, isRetryable: true });
          if (behavior === 'invalid') throw new Error('boom');
          if (behavior === 'retry' && calls++ === 0) {
            throw new ai.APICallError({ message: 'boom', statusCode: 500, isRetryable: true });
          }
          const hasResult = options.prompt.some(message => message.role === 'tool');
          if ((behavior === 'tool' || behavior === 'tool-error') && !hasResult) {
            return {
              content: [{ type: 'tool-call', toolCallId: 'c', toolName: 't', input: '{}' }],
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
        model, prompt: 'hi', maxRetries: input.maxRetries ?? 0,
        stopWhen: ai.stepCountIs(input.limit ?? 20),
        _internal: { generateCallId: () => callId },
        ...(behavior === 'abort' && { abortSignal: AbortSignal.abort() }),
        tools: {
          t: {
            type: 'function', description: '', inputSchema: ai.jsonSchema({ type: 'object' }),
            execute: async () => {
              if (behavior === 'tool-error') throw new Error('tool failed');
              return '42';
            },
          },
        },
        ...(input.observe !== false && {
          onStepEnd: step => events.push(['observe', step.stepNumber, step.finishReason,
            opt(step.usage.inputTokens), opt(step.usage.outputTokens), step.toolCalls.length]),
        }),
      });
    } catch {
      failed = true;
    } finally {
      diagnostics.unsubscribe(hooks);
    }
  };
  if (behavior === 'retry') await withRetryClock(Date.parse('2026-01-01T00:00:00Z'), run);
  else await run();
  return { events, failed };
}

function telemetryCases() {
  const base = { kind: 'telemetry', callId: 'call_fixed' };
  return [
    { ...base, behavior: 'ok', observe: true, limit: 1 },
    { ...base, behavior: 'ok', observe: false, limit: 1 },
    { ...base, behavior: 'tool', observe: true, limit: 2 },
    { ...base, behavior: 'tool', observe: false, limit: 1 },
    { ...base, behavior: 'tool-error', observe: true, limit: 2 },
    { ...base, behavior: 'error', observe: true, limit: 1 },
    { ...base, behavior: 'invalid', observe: true, limit: 1 },
    { ...base, behavior: 'abort', observe: true, limit: 1 },
    { ...base, behavior: 'abort', observe: false, limit: 2 },
  ];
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
