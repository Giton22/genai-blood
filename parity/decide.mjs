import { tracingChannel } from 'node:diagnostics_channel';
import assert from 'node:assert/strict';
import * as ai from 'ai';
import * as mocks from 'ai/test';
import { createGateway, GatewayError } from '@ai-sdk/gateway';
import { problem } from './provider-jobs.mjs';
import { withRetryClock } from './retry.mjs';
import { audiences } from './telemetry-events.mjs';

// Complete calls of experimental_decide, its alias and experimental_extract: what the callbacks, telemetry,
// the model and the Gateway receive, in their order, every wait, and the complete result or error.

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value, (_key, item) =>
  item instanceof Uint8Array || (item && item.type === 'Buffer') ? Buffer.from(item.data ?? item).toString('base64') : item));

function failure(error) {
  if (error.name === 'AbortError') return { name: error.name, message: error.message };
  // Only fetch fails with a TypeError here, and the Gateway wraps it.
  assert(!(error instanceof TypeError || error instanceof RangeError), error);
  if (GatewayError.isInstance(error)) return plain(problem(error));
  const { cause: _cause, errors, lastError, ...fields } = error;
  return plain({ ...fields, name: error.name, message: error.message,
    ...(errors && { errors: errors.map(failure), lastError: failure(lastError) }) });
}

const telemetryNames = ['Decide', 'Extract'].flatMap(name => ['Start', 'End'].map(phase => `experimental_on${name}${phase}`))
  .concat(['Decision', 'Extraction'].flatMap(name => ['Start', 'End'].map(phase => `experimental_on${name}ModelCall${phase}`)), 'onError');

async function reference(input) {
  const RealDate = globalThis.Date, registered = globalThis.AI_SDK_TELEMETRY_INTEGRATIONS, { audience } = input;
  return withRetryClock(0, async timers => {
    globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [0])); } };
    const trace = ['answers'], abort = new AbortController();
    if (input.abort === 0) abort.abort();
    let waits = 0;
    const { push } = timers;
    timers.push = ms => {
      // The wait has its abort listener by then, and its timer has not ended.
      if (++waits === input.abortWait) queueMicrotask(() => abort.abort());
      return push.call(timers, ms);
    };
    const record = name => event => {
      for (const ms of timers.splice(0)) trace.push(['wait', ms]);
      trace.push([name, plain(event.error ? { ...event, error: failure(event.error) } : event)]);
    };
    let attempt = 0;
    const next = () => {
      const reply = input.replies[attempt++];
      if (input.abort === attempt) abort.abort();
      return reply;
    };
    const extract = input.mode === 'extract';
    const handler = async ({ abortSignal: _signal, ...call }) => {
      record('call')(call);
      const reply = next();
      if (reply.failure) throw new ai.APICallError({ url: 'mock', requestBodyValues: {}, ...reply.failure });
      return reply;
    };
    const fetch = async (url, init) => {
      if (init.signal?.aborted) throw init.signal.reason;
      const headers = Object.fromEntries(new Headers(init.headers));
      record('request')({ method: init.method, url: String(url), headers, body: JSON.parse(init.body) });
      const reply = next();
      if (reply.status === 0) throw new TypeError('fetch failed', { cause: new Error('transport failed') });
      return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'content-type': 'application/json', ...reply.headers } });
    };
    const api = createGateway({ apiKey: 'synthetic', fetch });
    const model = input.gateway ? extract ? api.extractionModel('openai/demo') : api.decisionModel('openai/demo')
      : extract ? new mocks.Experimental_ExtractionMockModelV4({ supportedFieldTypes: input.supported, doExtract: handler })
        : new mocks.Experimental_DecisionMockModelV4({ supportedQuestionTypes: input.supported, doDecide: handler });
    const files = input.files && (async requests => requests.map(({ url }) => {
      const file = input.files[String(url)];
      return file ? { data: Uint8Array.from(Buffer.from(file.data, 'base64')), mediaType: file.mediaType } : null;
    }));
    const { telemetry, ...options } = input.options ?? {};
    const integration = target => Object.fromEntries(telemetryNames.map(name => [name, event => {
      record(target ? `${target}:${name}` : name)(event);
      if (audience?.broken?.includes(target)) throw new Error('integration failed');
      if (audience?.rejected?.includes(target)) return Promise.reject(new Error('integration failed'));
    }]));
    const own = audience?.integrations?.map(integration);
    globalThis.AI_SDK_TELEMETRY_INTEGRATIONS = undefined;
    for (const target of audience?.registered ?? []) ai.registerTelemetry(integration(target));
    const span = phase => ({ type, event: { callId, operationId, provider, modelId }, error }) =>
      record('span')({ type, phase, callId, operationId, provider, modelId, failed: phase === 'finish' && error !== undefined });
    const channel = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL), hooks = { start: span('start'), asyncEnd: span('finish') };
    channel.subscribe(hooks);
    try {
      const result = await ai[`experimental_${input.mode}`]({ ...options, model, state: input.state, [extract ? 'fields' : 'questions']: input.fields,
        ...(files && { experimental_download: files }), abortSignal: abort.signal, onStart: record('onStart'), onEnd: record('onEnd'),
        telemetry: { ...telemetry, ...(!audience ? { integrations: integration() } : own && { integrations: audience.single ? own[0] : own }) } });
      record('result')(result);
    } catch (error) { record('error')(failure(error)); } finally { channel.unsubscribe(hooks); }
    return trace;
  }).finally(() => { globalThis.Date = RealDate; globalThis.AI_SDK_TELEMETRY_INTEGRATIONS = registered; });
}

// Blood gives the header lines of a request, the SDK an object.
function headerObject(headers) {
  return Object.fromEntries(headers.map(line => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
}

// The ID of a call is random. One call has the same ID in each event.
function project(rows) {
  const trace = structuredClone(rows);
  let id;
  for (const [name, event] of trace) if (name === 'request') {
    if (Array.isArray(event.headers)) event.headers = headerObject(event.headers);
    // The end of the user agent names the runtime.
    event.headers['user-agent'] = event.headers['user-agent'].replace(/ ai-sdk-provider-utils\/.*/, '');
  }
  for (const [, event] of trace) if (event?.callId !== undefined) {
    id ??= event.callId;
    assert.match(id, /^call-[A-Za-z0-9]{24}$/);
    assert.equal(event.callId, id);
    event.callId = 'same';
  }
  return trace;
}

const png = 'iVBORw0KGgo=', pdf = 'JVBERi0=';
const url = 'https://files.example.test/a.png', bare = 'https://files.example.test';
const file = (data, fields = {}) => ({ type: 'file', data, mediaType: 'image/png', ...fields });
const question = { type: 'boolean', instructions: 'Is it?' };
const yes = { type: 'boolean', probability: 0.75 };
const kinds = {
  decide: { supported: ['choice', 'score', 'boolean', 'box'], fields: { q: question }, answers: { q: yes } },
  extract: { supported: ['text', 'number', 'date', 'time', 'datetime', 'duration', 'list'], fields: { q: { type: 'text' } }, answers: { q: { type: 'text', value: 'Ada' } } },
};
kinds.evaluate = kinds.decide;
const states = ['Ada', '', { a: 1 }, {}, [], [{ type: 'text', text: 'a' }, { type: 'json', value: null }],
  [{ type: 'text', text: 'a', providerOptions: { x: { y: 1 } } }, { type: 'json', value: [1, { b: 2 }] }],
  [{ type: 'text', text: 'see' }, file(png), { type: 'text', text: 'after', providerOptions: { x: {} } }], [file(png, { filename: 'a.png', providerOptions: { x: { y: 1 } } })],
  [file(pdf, { mediaType: 'application/pdf' })], [file({ type: 'data', data: png })], [file(`data:image/png;base64,${png}`)], [file({ type: 'url', url: `data:image/png;base64,${png}` })],
  [file({ type: 'reference', reference: { openai: 'f1' } })], [file({ openai: 'f1' })], [file({ type: 'text', text: 'x' }, { mediaType: 'text/plain' })], [file(url), file(png)], [file({ type: 'url', url })],
  [{ type: 'text', text: 'a' }, file(png), file(url, { mediaType: 'image/*' })]];

function cases() {
  const list = [];
  const add = (mode, fields = {}) => list.push({ mode, state: 'Ada', supported: kinds[mode].supported, fields: kinds[mode].fields, replies: [{ answers: kinds[mode].answers, warnings: [] }], ...fields });
  const rich = { headers: { 'X-Mode': '  demo ', 'User-Agent': 'app' }, providerOptions: { mock: { a: 42 } }, runtimeContext: { trace: 'job', secret: 's' }, maxOutputTokens: 50, reasoning: 'low', maxRetries: 1 };
  for (const mode of ['decide', 'evaluate', 'extract']) {
    const { answers, fields, supported } = kinds[mode];
    const good = { answers, warnings: [] };
    const busy = { failure: { message: 'busy', statusCode: 429, responseHeaders: { 'retry-after-ms': '17' } } };
    const bad = { failure: { message: 'bad', statusCode: 400 } };

    // Every option with the value that each event, the model and the result get.
    for (const options of [{}, rich, ...Object.entries(rich).map(([name, value]) => ({ [name]: value })), { referenceDate: '2026-02-03' }, { referenceDate: '2026-02-30' }, { maxOutputTokens: 1 }, { maxOutputTokens: 0 }, { maxRetries: 0 },
      { headers: {} }, { providerOptions: {} }, { runtimeContext: {} }, { reasoning: 'none' }]) if (mode === 'extract' || !options.referenceDate) add(mode, { options });

    // Results: usage, warnings, metadata, rounding and response, each present, partial and empty.
    for (const extra of [{ usage: { inputTokens: 3, outputTokens: 4 } }, { usage: { inputTokens: 3 } }, { usage: { outputTokens: 0 } }, { usage: {} }, { usage: { inputTokens: 1, outputTokens: 2, extra: 5 } }, { usage: { inputTokens: 0.5, outputTokens: 0.25 } },
      { warnings: [{ type: 'other', message: 'w' }, { type: 'unsupported', feature: 'f' }] }, { providerMetadata: { mock: { seen: 1 } } }, { providerMetadata: {} }, { rounding: { probabilityDecimals: 2 } }, { rounding: {} },
      { response: {} }, { response: { id: 'r', modelId: 'other', timestamp: '2020-01-01T00:00:00.000Z', headers: { x: 'ok' }, body: { v: 2 }, extra: 1 } }, { response: { headers: {} } }]) add(mode, { replies: [{ ...good, ...extra }] });

    for (const state of states) for (const files of [undefined, { [url]: { data: png, mediaType: 'image/png' } }]) {
      add(mode, { state, ...(files && { files }) });
      if (files && JSON.stringify(state).includes(url)) add(mode, { state, files: { [url]: { data: pdf, mediaType: 'application/pdf' } } });
    }
    // A download that finds nothing leaves the URL. Every file is checked before the first download.
    add(mode, { state: [file(url), file({ type: 'url', url: `data:image/png;base64,${png}` })], files: {} });
    for (const files of [undefined, {}, { [bare]: { data: png, mediaType: 'image/png' }, [`${bare}/`]: { data: png, mediaType: 'image/png' } }]) add(mode, { state: [file(bare)], ...(files && { files }) });
    const wrong = [{ type: 'data', data: `data:image/png;base64,${png}` }, '', { type: 'data', data: '' }, 'not base64!', 'ftp://files.example.test/a'];
    for (const data of wrong) add(mode, { state: [file(url), file(data)] });
    // Blood refuses the others, which the SDK sends to the model or reports as the failure of a browser function.
    add(mode, { state: [file(url), file(wrong[0])], files: {} });
    // Who gets the events.
    for (const { telemetry, ...audience } of audiences) for (const replies of [undefined, [bad]]) add(mode, { audience, options: { telemetry }, ...(replies && { replies }) });
    // Telemetry: which content and context it gets, and none when it is off.
    for (const telemetry of [{ isEnabled: false }, { isEnabled: true }, { functionId: 'f' }, { functionId: '' }, { recordInputs: true, recordOutputs: true }, { recordInputs: false }, { recordOutputs: false }, { recordInputs: false, recordOutputs: false, functionId: 'f' },
      { includeRuntimeContext: { trace: true } }, { includeRuntimeContext: { trace: true, other: true, secret: false } }]) {
      for (const state of ['Ada', { a: 1 }, states[7], states[13]]) add(mode, { state, options: { ...rich, telemetry }, replies: [{ ...good, usage: { inputTokens: 1, outputTokens: 2 }, providerMetadata: { mock: { seen: 1 } }, response: { id: 'r', body: { v: 1 }, headers: { a: 'b' } } }] });
      add(mode, { options: { telemetry }, replies: [bad] });
      add(mode, { options: { telemetry }, state: [file(url)] });
      add(mode, { options: { telemetry, maxRetries: 1 }, replies: [busy, busy] });
    }

    // Attempts, waits and aborts: before the call, during each request and during a wait.
    for (const maxRetries of [undefined, 0, 1, 3]) for (const replies of [[busy, good], [busy, busy, good], [busy, busy, busy, busy], [bad], [busy, bad], [{ failure: { message: 'x', isRetryable: true } }, good], [{ failure: { message: 'x', statusCode: 503, isRetryable: false } }]]) {
      add(mode, { replies, options: { maxRetries } });
    }
    for (const abort of [0, 1, 2]) for (const replies of [[good], [busy, good], [bad]]) if (abort <= replies.length) add(mode, { replies, abort });
    for (const abortWait of [1, 2]) add(mode, { replies: [busy, busy, good], abortWait });
    add(mode, { abort: 0, state: [file(url)] });
    add(mode, { abort: 1, replies: [{ answers: {}, warnings: [] }] });

    // The input checks come in this order, before any callback. The answer checks come before the last events.
    add(mode, { fields: {}, options: { maxOutputTokens: 0 } });
    add(mode, { fields: {}, options: { referenceDate: 'x' } });
    add(mode, { supported: [] });
    add(mode, { fields: { a: Object.values(fields)[0], b: { type: 'other' } } });
    for (const found of [{}, { q: answers.q, r: answers.q }, { r: answers.q }, { q: null }, { q: { type: 'refusal' } }, { q: { type: 'other' } }]) add(mode, { replies: [{ ...good, answers: found }] });
    add(mode, { fields: { a: fields.q, b: fields.q, c: fields.q }, replies: [{ ...good, answers: { c: { type: 'refusal' }, b: answers.q, a: { type: 'refusal' } } }] });
    add(mode, { fields: { a: fields.q, b: fields.q }, replies: [{ ...good, answers: { b: answers.q, a: answers.q } }] });
  }
  // An empty value becomes null in every event and in the result.
  const many = { type: 'list', items: 'text' };
  for (const [field, answer] of [[{ type: 'text' }, { type: 'text', value: '', confidence: 0.5 }], [{ type: 'text' }, { type: 'text', value: null, pNull: 1 }], [many, { type: 'list', value: [], items: [] }], [many, { type: 'list', value: ['a'], items: [{ confidence: 1 }] }],
    [{ type: 'text' }, { type: 'text', value: 'Ada', source: { type: 'text', part: 0, start: 0, end: 3 } }], [{ type: 'text' }, { type: 'text', value: 'Ada', source: { type: 'text', part: 0, start: 0, end: 4 } }], [{ type: 'text' }, { type: 'text', value: 'Ada', source: { type: 'file', part: 0 } }],
    [{ type: 'number', decimals: 1 }, { type: 'number', value: 1.5 }], [{ type: 'duration', unit: 'days' }, { type: 'duration', value: -1 }]]) {
    add('extract', { fields: { q: field }, replies: [{ answers: { q: answer }, warnings: [] }] });
    add('extract', { fields: { q: field }, state: [file(png)], replies: [{ answers: { q: answer }, warnings: [] }] });
  }
  const pick = { type: 'choice', criteria: { a: 'A', b: 'B' } };
  for (const rounding of [undefined, { probabilityDecimals: 1 }, { probabilityDecimals: 16 }, { scoreDecimals: 1.5 }]) for (const probabilities of [undefined, { a: 0.7, b: 0.3 }, { a: 0.7, b: 0.4 }, { a: 0.4, b: 0.6 }]) {
    add('decide', { fields: { q: pick }, replies: [{ answers: { q: { type: 'choice', choice: 'a', ...(probabilities && { probabilities }) } }, warnings: [], ...(rounding && { rounding }) }] });
  }
  return list;
}

function gatewayCases() {
  const list = [];
  const add = (mode, fields = {}) => list.push({ mode, gateway: true, state: 'Ada', fields: kinds[mode].fields, replies: [{ body: { answers: kinds[mode].answers } }], ...fields });
  const error = (type, message, extra = {}) => ({ error: { message, type, ...extra } });
  for (const mode of ['decide', 'evaluate', 'extract']) {
    const { answers } = kinds[mode];
    const good = { body: { answers } }, busy = { status: 503, body: error('internal_server_error', 'busy') };
    for (const options of [{}, { headers: { 'X-Mode': 'demo', 'User-Agent': 'app' } }, { headers: { Authorization: 'other' } }, { providerOptions: { gateway: { order: ['a'] }, openai: { x: 1 } } }, { maxOutputTokens: 5 }, { reasoning: 'high' },
      { runtimeContext: { a: 1 }, telemetry: { functionId: 'f', includeRuntimeContext: { a: true } } }, { maxRetries: 0 }]) add(mode, { options });
    if (mode === 'extract') add(mode, { options: { referenceDate: '2026-02-03' } });
    for (const extra of [{ usage: { inputTokens: 3, outputTokens: 4 } }, { usage: { inputTokens: 3 } }, { usage: {} }, { usage: { inputTokens: 1, outputTokens: 2, other: 5 } }, { usage: null }, { usage: { inputTokens: null, outputTokens: 2 } }, { usage: { inputTokens: 'x' } },
      { model: 'openai/real' }, { model: null }, { model: 5 }, { warnings: [] }, { warnings: null }, { warnings: [{ type: 'other', message: 'w', extra: 1 }, { type: 'unsupported', feature: 'f', details: 'd' }, { type: 'compatibility', feature: 'f' }, { type: 'deprecated', setting: 's', message: 'm' }] },
      { warnings: [{ type: 'new', value: 1.0, text: 'é' }] }, { warnings: ['x'] }, { warnings: [{ type: 'other' }] }, { providerMetadata: { gateway: { cost: '1' } } }, { providerMetadata: null }, { providerMetadata: {} }, { providerMetadata: { a: 1 } },
      { rounding: { probabilityDecimals: 2, other: 1 } }, { rounding: {} }, { rounding: null }, { unknown: true }]) add(mode, { replies: [{ body: { answers, ...extra }, headers: { 'x-id': 'r1' } }] });
    for (const state of states) for (const files of [undefined, { [url]: { data: png, mediaType: 'image/png' } }]) if (!files || JSON.stringify(state).includes(url)) add(mode, { state, ...(files && { files }) });
    for (const body of ['', 'no json', {}, { answers: [] }, { answers: {} }, { answers: { q: null } }, { answers: { q: { type: 'refusal' } } }, { answers: { q: { type: 'refusal', extra: 1 } } }, { answers: { q: { type: 'new' } } }]) add(mode, { replies: [{ body }] });
    for (const replies of [[busy, good], [{ ...busy, headers: { 'retry-after-ms': '40' } }, good], [{ status: 429, headers: { 'retry-after': '3' }, body: error('rate_limit_exceeded', 'slow') }, good], [busy, busy, busy], [{ status: 0 }, good], [{ status: 0 }, { status: 0 }, { status: 0 }],
      [{ status: 401, body: error('authentication_error', 'no') }], [{ status: 404, body: error('model_not_found', 'none', { param: { modelId: 'm' } }) }], [{ status: 500, body: 'broken' }, good], [{ status: 400, body: error('invalid_request_error', 'bad') }],
      [{ status: 400, body: error('invalid_request_error', 'bad', { param: { name: 'AI_ExtractionUnsupportedFieldTypeError', fieldId: 'q', fieldType: 'text' } }) }], [{ status: 400, body: error('invalid_request_error', 'bad', { param: { name: 'AI_ExtractionUnsupportedFieldTypeError', fieldId: 'q' } }) }],
      [{ status: 200, body: error('invalid_request_error', 'bad', { param: { name: 'AI_ExtractionUnsupportedFieldTypeError', fieldId: 'q', fieldType: 'text' } }) }]]) add(mode, { replies });
    for (const abort of [0, 1]) for (const replies of [[good], [busy, good]]) add(mode, { abort, replies });
    add(mode, { replies: [busy, busy, good], abortWait: 1 });
  }
  add('decide', { fields: { q: { type: 'box', instructions: 'Where?' } } });
  for (const models of [['a', 'b'], [{ model: 'a', when: { question: 'q', confidenceBelow: 0.5 } }], [{ model: 'a' }]]) add('decide', { options: { providerOptions: { gateway: { models } } } });
  add('extract', { replies: [{ body: { answers: { q: { type: 'text', value: 'Ada', confidence: null, pNull: null, guess: null, source: null, extra: 1 } } } }] });
  add('extract', { replies: [{ body: { answers: { q: { type: 'text', value: '', guess: 'x', pNull: 0.5 } } } }] });
  return list;
}

export async function testDecide(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('answers-run', cases(), reference, project);
    await compareAsync('answers-run', gatewayCases(), reference, project);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = old; }
}
