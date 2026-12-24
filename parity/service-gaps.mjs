import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGateway, GatewayError } from '@ai-sdk/gateway';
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

const headerLines = lines => Object.fromEntries(lines.map(line => {
  const at = line.indexOf(':');
  return [line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()];
}));

// Header lines and serialized bodies become objects. Every value stays as sent.
const projectBloodGateway = value => value.trace ? { ...value, trace: value.trace.map(entry => !Array.isArray(entry.headers) ? entry
  : { ...entry, headers: headerLines(entry.headers), body: JSON.parse(entry.body) }) } : value;

const gatewayFailure = error => {
  if (ai.RetryError.isInstance(error)) {
    return { name: error.name, message: error.message, reason: error.reason,
      lastError: gatewayFailure(error.lastError), errors: error.errors.map(gatewayFailure) };
  }
  if (!GatewayError.isInstance(error)) return { kind: error.name === 'AbortError' ? 'Cancelled' : error.message };
  const { name, message, type, statusCode, isRetryable, generationId, modelId, ruleId, policyIds, removedModels, removedProviders } = error;
  return { name, message, type, statusCode, isRetryable, generationId: generationId ?? undefined,
    modelId, ruleId, policyIds, removedModels, removedProviders };
};

async function gatewayReference(input) {
  const trace = [];
  const abort = new AbortController();
  let index = 0;
  const fetch = async (url, init) => {
    const headers = Object.fromEntries(new Headers(init.headers));
    // The user agent names the runtime, so it differs by design.
    delete headers['user-agent'];
    trace.push({ url: String(url), headers, body: JSON.parse(init.body) });
    const reply = input.replies[index++];
    if (input.abort === 'request') abort.abort();
    if (reply.status === 0) {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('Request timed out'),
        { code: input.network === 'timeout' ? 'UND_ERR_HEADERS_TIMEOUT' : 'ECONNREFUSED' }) });
    }
    return new Response(reply.body, { status: reply.status, headers: { 'content-type': 'application/json', ...reply.headers } });
  };
  return withRetryClock(Date.parse('2026-01-01T00:00:00Z'), async timers => {
    const push = timers.push;
    timers.push = ms => { trace.push({ wait: ms }); return push.call(timers, ms); };
    try {
      const api = createGateway({ apiKey: 'synthetic', fetch, baseURL: input.baseURL,
        headers: input.headers && Object.fromEntries(input.headers.map(line => {
          const at = line.indexOf(':');
          return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
        })) });
      const settings = { maxRetries: input.maxRetries, abortSignal: abort.signal };
      if (input.operation === 'embed') {
        return { trace, result: (await ai.embedMany({ ...settings,
          model: api.embeddingModel('openai/demo'), values: ['one', 'two'] })).embeddings };
      }
      const { ranking } = await ai.rerank({ ...settings, model: api.rerankingModel('openai/demo'),
        query: 'q', documents: ['one', 'two'], topN: 1 });
      return { trace, result: ranking.map(entry => ({ index: entry.originalIndex, score: entry.score })) };
    } catch (error) {
      return { trace, error: gatewayFailure(error) };
    }
  });
}

function gatewayCases() {
  const cases = [];
  const good = {
    embed: { status: 200, body: JSON.stringify({ embeddings: [[0.5], [0.25]], warnings: [] }) },
    rerank: { status: 200, body: JSON.stringify({ ranking: [{ index: 1, relevanceScore: 0.8 }], warnings: [] }) },
  };
  const failure = (status, type, extra) => ({ status, body: JSON.stringify({ error: { message: type, type }, ...extra }) });
  const bodies = [];
  for (const type of ['invalid_request_error', 'authentication_error', 'rate_limit_exceeded', 'model_not_found', 'not_found',
    'internal_server_error', 'failed_dependency', 'forbidden', 'access_policy_denied', 'future_type', null, undefined]) {
    bodies.push({ error: { message: 'm', type } }, { error: { message: 'm', type }, generationId: 'gen-1' });
  }
  const lists = { policyIds: ['p'], removedModels: ['m'], removedProviders: ['x'] };
  for (const type of ['model_not_found', 'forbidden', 'access_policy_denied', 'not_found']) {
    for (const param of [{ modelId: 'm1', extra: 1 }, { modelId: 5 }, { ruleId: 'r1' }, { ruleId: null }, lists, {},
      { ...lists, removedModels: null }, { ...lists, policyIds: [1] }, { policyIds: [] }, [], 'text', null]) {
      bodies.push({ error: { message: 'm', type, param } });
    }
  }
  for (const generationId of ['', null, true, false, 0, 5, 1.50, [], [1, null, 'a'], {}, { a: 1 }]) {
    bodies.push({ generationId }, { error: { message: 'm', type: 'forbidden' }, generationId });
  }
  for (const code of [42, 'E_BAD', null, true, []]) bodies.push({ error: { message: 'm', type: 'forbidden', code } });
  bodies.push({ error: { message: '', type: 'forbidden' } }, { error: { message: 5 } }, { error: { type: 'forbidden' } },
    { error: { message: 'm', type: 5 } }, { error: 'text' }, { error: null }, { error: [] }, {}, [], 'text', 5, null,
    '{"error":{"message":"m","type":"forbidden"},"__proto__":{"a":1}}',
    '{"error":{"message":"m","type":"forbidden","constructor":{"prototype":{}}},"generationId":"g"}',
    'oops', '{', '');
  const text = body => typeof body === 'string' && body !== 'text' ? body : JSON.stringify(body);

  for (const operation of ['embed', 'rerank']) {
    const add = (replies, fields = {}) => cases.push({ kind: 'gateway', operation, replies, ...fields });
    for (const body of bodies) add([{ status: 400, body: text(body) }], { maxRetries: 0 });
    for (const status of [301, 401, 403, 404, 408, 409, 424, 429, 500, 503, 599]) {
      add([failure(status, 'forbidden')], { maxRetries: 0 });
      add([failure(status, 'forbidden'), good[operation]]);
      add([{ status, body: 'oops' }, good[operation]]);
    }
    // A reply that the SDK cannot use is read as an error body.
    for (const body of ['', 'oops', '{', '{}', 'null', '[]', '{"embeddings":1,"ranking":1}',
      '{"embeddings":[1],"ranking":[1]}', '{"embeddings":[["a"],[1]],"ranking":[{"index":"0","relevanceScore":1}]}',
      '{"embeddings":[[null],[1]],"ranking":[{"index":0}]}', '{"generationId":"gen-3"}',
      JSON.stringify({ error: { message: 'late', type: 'rate_limit_exceeded' }, generationId: 'gen-2' })]) {
      add([{ status: 200, body }]);
    }
    for (const network of ['refused', 'timeout']) {
      add([{ status: 0 }], { network, maxRetries: 0 });
      add([{ status: 0 }, good[operation]], { network });
      add([{ status: 0 }, { status: 0 }], { network, maxRetries: 1 });
    }

    const busy = failure(503, 'internal_server_error', { generationId: 'gen-4' });
    for (const maxRetries of [undefined, 0, 1, 2, 3]) {
      add([busy, busy, busy, busy], { maxRetries });
      add([busy, failure(429, 'rate_limit_exceeded'), good[operation]], { maxRetries });
      add([busy, failure(400, 'invalid_request_error')], { maxRetries });
      add([busy, { status: 200, body: '{' }], { maxRetries });
    }
    for (const headers of [{ 'retry-after': '3' }, { 'retry-after': '0' }, { 'retry-after': '61' }, { 'retry-after': '-1' },
      { 'retry-after-ms': '150' }, { 'retry-after-ms': 'soon', 'retry-after': '4' }, { 'retry-after-ms': '70000' },
      { 'retry-after': 'Thu, 01 Jan 2026 00:00:05 GMT' }, { 'retry-after': 'never' }]) {
      add([{ ...busy, headers }, busy, good[operation]]);
    }
    add([busy, good[operation]], { abort: 'request' });

    for (const baseURL of ['https://example.test/api', 'https://example.test/api/', 'https://example.test/api///',
      'https://example.test', 'http://127.0.0.1:9/v4/ai']) add([good[operation]], { baseURL });
    for (const headers of [[], ['X-Test: yes'], ['X-Test: a:b'], ['Authorization: Bearer other'], ['authorization: Bearer other'],
      ['AI-MODEL-ID: other'], [`ai-${operation === 'embed' ? 'embedding' : 'reranking'}-model-specification-version: 3`],
      ['content-type: text/plain'], ['ai-gateway-protocol-version: 9'], ['X-A: 1', 'x-a: 2'], ['X-Empty:']]) {
      add([good[operation]], { headers });
    }
    for (const method of ['api-key', 'oidc', 'OIDC', 'other', '']) {
      add([failure(401, 'authentication_error')], { headers: [`ai-gateway-auth-method: ${method}`] });
    }
  }
  return cases;
}

async function steeringReference(input) {
  const steering = ai.experimental_createSteering();
  // Calls and parts are separate lists: JavaScript scheduling alone decides how a reader and a request interleave.
  const calls = [], parts = [], outcomes = [], pending = [], seen = new Set();
  const add = entry => {
    const { id, text, content, providerOptions, queued, interrupt } = entry;
    const message = content === undefined ? text
      : { role: 'user', content, ...(providerOptions !== undefined && { providerOptions }) };
    const outcome = queued ? steering.queue(message, { id }) : steering.steer(message, { id, interrupt });
    // A repeated ID returns the first outcome, which is already recorded.
    if (!seen.has(id)) pending.push(outcome.then(value => { outcomes.push(value); }));
    seen.add(id);
  };
  const used = new Set();
  const caller = new AbortController();
  const arrive = (step, when) => (input.during ?? []).forEach((entry, index) => {
    if (entry.step !== step || entry.when !== when || used.has(index)) return;
    used.add(index);
    if (entry.abort) caller.abort(); else add(entry);
  });
  for (const entry of input.messages ?? []) add(entry);
  let replies = 0, current = 0;
  const fetch = async (_url, init) => {
    // The SDK still calls the model after an interrupt during prepareStep, with an aborted signal.
    init.signal?.throwIfAborted();
    calls.push({ request: JSON.parse(init.body) });
    const reply = input.replies[replies++];
    if (reply.status === 0) {
      arrive(current, 'request');
      init.signal.throwIfAborted();
      throw new DOMException('Aborted', 'AbortError');
    }
    return new Response(reply.body, { status: reply.status, headers: {
      'content-type': input.stream && reply.status === 200 ? 'text/event-stream' : 'application/json' } });
  };
  const texts = [], failed = [];
  for (let run = 0; run < (input.reuse ? 2 : 1); run++) {
    const settings = {
      model: telemetryModels[input.provider](fetch), prompt: 'begin', maxRetries: 0,
      stopWhen: ai.isStepCount(input.limit ?? 1), experimental_steering: steering, abortSignal: caller.signal,
      prepareStep: ({ stepNumber, messages }) => {
        current = stepNumber;
        calls.push({ prepare: stepNumber });
        arrive(stepNumber, 'prepare');
        return stepNumber === input.removeStep
          ? { messages: messages.filter(message => message.content !== input.removeText) } : {};
      },
      onStepEnd: ({ stepNumber }) => arrive(stepNumber, 'end'),
    };
    try {
      if (input.stream) {
        const result = ai.streamText({ ...settings, onError: () => {} });
        for await (const part of result.stream) parts.push(part.type === 'steering-message' ? part : part.type);
        texts.push(await result.text);
      } else texts.push((await ai.generateText(settings)).text);
      failed.push(false);
    } catch {
      failed.push(true);
    }
  }
  await Promise.all(pending.splice(0));
  for (const entry of input.late ?? []) add(entry);
  await Promise.all(pending);
  // A cancelled Blood stream fails with Cancelled and has no abort part.
  return { calls, ...(!caller.signal.aborted && { parts }), texts, failed, outcomes };
}

function steeringCases() {
  const cases = [];
  const pixel = 'iVBORw0KGgo=';
  const contents = [
    { content: 'hello' }, { content: '' }, { content: [{ type: 'text', text: 'hello' }] },
    { content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] },
    { content: [{ type: 'file', mediaType: 'image/png', data: pixel }] },
    { content: [{ type: 'text', text: 'see' }, { type: 'image', image: pixel, mediaType: 'image/png' }] },
    { content: [{ type: 'file', mediaType: 'image/png', data: pixel }, { type: 'text', text: 'after' }] },
    { content: [{ type: 'file', mediaType: 'application/pdf', data: 'JVBERi0=', filename: 'a.pdf' }] },
    { content: 'hello', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } },
    { content: [{ type: 'text', text: 'hello', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } }] },
  ];
  const halt = { status: 0 };
  for (const stream of [false, true]) {
    const done = provider => provider === 'chat'
      ? (stream ? chatStream({ content: 'done' }, 'stop') : chatReply({ content: 'done' })) : providerReplies[provider][stream ? 1 : 0];
    const finish = reason => stream ? chatStream({ content: 'cut' }, reason)
      : { status: 200, body: JSON.stringify({ choices: [{ index: 0, message: { content: 'cut' }, finish_reason: reason }], usage: telemetryUsage }) };
    const add = (fields, provider = 'chat', replies = Array(6).fill(done(provider))) =>
      cases.push({ kind: 'steering', provider, stream, replies, ...fields });
    for (const provider of ['chat', 'responses', 'anthropic', 'google']) {
      for (const content of contents) {
        add({ messages: [{ id: 'a', ...content }] }, provider);
        add({ limit: 2, messages: [{ id: 'q', ...content, queued: true }] }, provider);
        add({ limit: 2, during: [{ when: 'end', step: 0, id: 'e', ...content }] }, provider);
      }
    }
    const [text, parts] = [{ id: 'a', text: 'first' }, { id: 'p', ...contents[3] }];
    for (const reason of ['stop', 'length', 'content_filter']) for (const limit of [1, 2, 3]) {
      add({ limit, messages: [text, parts, { id: 'q', text: 'later', queued: true }],
        late: [{ id: 'l', text: 'late' }, { id: 'm', text: 'late', queued: true }, { id: 'a', text: 'again' }, { id: 'n', ...contents[4], interrupt: true }] },
      'chat', [finish(reason), finish(reason), finish(reason)]);
    }
    for (const removeText of ['first', 'begin', 'none']) add({ messages: [text, parts], removeStep: 0, removeText });

    // Interrupts before the run and between steps only wait for the next step.
    const cut = { id: 'i', text: 'now', interrupt: true };
    add({ messages: [cut] });
    add({ limit: 2, messages: [{ ...cut, queued: true }] });
    for (const when of ['end', 'prepare']) for (const step of [0, 1]) for (const message of [cut, { ...cut, ...contents[5] }, { ...cut, interrupt: false }]) {
      add({ limit: 3, messages: [text, { id: 'q', text: 'later', queued: true }], during: [{ when, step, ...message }] });
    }
    add({ messages: [text], during: [{ when: 'prepare', step: 0, ...cut }, { when: 'prepare', step: 0, id: 'j', text: 'too' }] });
    add({ messages: [text], removeStep: 0, removeText: 'first', during: [{ when: 'prepare', step: 0, ...cut }] });
    add({ messages: [text], removeStep: 0, removeText: 'now', during: [{ when: 'prepare', step: 0, ...cut }] });
    // An interrupt stops the request in flight.
    for (const provider of ['chat', 'responses', 'anthropic', 'google']) {
      add({ messages: [text], during: [{ when: 'request', step: 0, ...cut }] }, provider, [halt, done(provider)]);
    }
    add({ limit: 2, messages: [text, parts], during: [{ when: 'request', step: 0, ...cut, ...contents[5] }, { when: 'end', step: 0, id: 'e', text: 'more' }] },
      'chat', [halt, done('chat'), done('chat')]);
    add({ limit: 2, during: [{ when: 'end', step: 0, id: 'e', text: 'more' }, { when: 'request', step: 1, ...cut }] },
      'chat', [done('chat'), halt, done('chat')]);
    // A caller abort ends the run, also when an interrupt arrives with it.
    for (const when of ['prepare', 'request', 'end']) for (const step of [0, 1]) for (const extra of [[], [{ when, step, ...cut }]]) {
      // A Blood stream does not poll for messages after an abort during prepare.
      if (stream && when === 'prepare' && extra.length) continue;
      const replies = Array(3).fill(done('chat'));
      if (when === 'request') replies.splice(step, 0, halt);
      add({ limit: 3, messages: [text, { id: 'q', text: 'later', queued: true }, { id: 'r', text: 'last', queued: true }],
        during: [...extra, { when, step, abort: true }], late: [{ id: 'l', text: 'late' }] }, 'chat', replies);
    }
    if (!stream) add({ messages: [text], reuse: true, late: [cut] });
    if (!stream) add({ limit: 2, messages: [{ id: 'q', text: 'later', queued: true }], late: [cut] }, 'chat', [refusal]);
  }
  return cases;
}

export async function testServiceGaps(compare, compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareAsync('service-gap', telemetryCases(), telemetryReference);
    await compareAsync('service-gap', gatewayCases(), gatewayReference, projectBloodGateway);
    await compareAsync('service-gap', steeringCases(), steeringReference);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
