import assert from 'node:assert/strict';
import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
// Only the bridge has the xAI provider.
import { createXai } from '../bridge/node_modules/@ai-sdk/xai/dist/index.js';
import { createGateway, GatewayError } from '@ai-sdk/gateway';
import { withRetryClock } from './retry.mjs';

const vendors = { openai: createOpenAI, anthropic: createAnthropic, google: createGoogle, xai: createXai, gateway: createGateway };
const pairs = lines => lines && Object.fromEntries(lines.map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));

// The numbers of a JSON text as they were sent, which a parsed value does not show.
export const numberTexts = text => (text.match(/"(?:\\.|[^"\\])*"|-?\d[\d.eE+-]*/g) ?? []).filter(part => part[0] !== '"').sort();

const jsonLines = text => {
  assert(text.endsWith('\n'), 'each line ends with a line feed');
  return { lines: text.slice(0, -1).split('\n').map(line => JSON.parse(line)), numbers: numberTexts(text) };
};

// A long prompt is a run of one letter. The records keep the size headers but not the run.
export const fillText = count => 'x'.repeat(count);
const shortened = text => text.replaceAll(fillText(1000), '');

// What a request sends: JSON, a form with its fields in order, or the lines of a file.
async function sentBody(body) {
  if (body === undefined) return {};
  if (typeof body === 'string') {
    const text = shortened(body);
    return { body: JSON.parse(text), numbers: numberTexts(text) };
  }
  if (!(body instanceof FormData)) return { body: jsonLines(shortened(await body.text())) };
  return { body: await Promise.all([...body].map(async ([name, value]) => typeof value === 'string' ? { name, value }
    : { name, filename: value.name, type: value.type, ...jsonLines(await value.text()) })) };
}

function formBody(text, boundary) {
  const parts = text.split(`--${boundary}`);
  assert.equal(parts[0], '');
  assert.equal(parts.at(-1), '--\r\n');
  return parts.slice(1, -1).map(part => {
    const [, head, content] = /^\r\n([^]*?)\r\n\r\n([^]*)\r\n$/.exec(part);
    const [, name, filename] = /^content-disposition: form-data; name="([^"]*)"(?:; filename="([^"]*)")?/i.exec(head);
    if (filename === undefined) return { name, value: content };
    return { name, filename, type: /\r\ncontent-type: (.*)$/i.exec(head)[1], ...jsonLines(content) };
  });
}

export const plain = value => JSON.parse(JSON.stringify(value));

// Every own field of an error, and its cause as the SDK serializes it.
export function failure(error) {
  if (error.name === 'AbortError') return { name: error.name, message: error.message };
  // Only fetch itself fails with a TypeError here, and the SDK wraps it.
  assert(!(error instanceof TypeError || error instanceof RangeError), error);
  const { cause, errors, lastError, value, ...fields } = error;
  // Blood keeps the cause of a Gateway failure as one of its own errors.
  if (GatewayError.isInstance(error)) {
    const { validationError: _validation, response: _response, ...known } = fields;
    return plain({ ...known, name: error.name, message: error.message });
  }
  // The Gateway functions of Blood do not report reply headers.
  if (fields.responses && fields.responses[0]?.modelId === 'openai/demo') fields.responses = fields.responses.map(({ headers: _headers, ...response }) => response);
  return plain({ ...fields, name: error.name, message: error.message,
    ...(cause !== undefined && { cause: plain(cause) }),
    ...(value !== undefined && { value: error.parameter === 'provider' ? value.provider : value }),
    ...(errors && { errors: errors.map(failure), lastError: failure(lastError) }) });
}

// The credentials of a Gateway call. A key from a function that has none leads to no login at all,
// without the search of the SDK for a linked project. The OIDC token comes from the request context.
const requestContext = Symbol.for('@vercel/request-context');
export const gatewayLogin = ({ key, team, oidc }) => ({ apiKey: key === undefined ? 'synthetic' : key === '' && !oidc ? () => '' : key, teamIdOrSlug: team });
export async function withOidc(token, run) {
  if (token === undefined) return run();
  const context = globalThis[requestContext];
  globalThis[requestContext] = { get: () => ({ headers: { 'x-vercel-oidc-token': token } }) };
  try { return await run(); } finally {
    if (context === undefined) delete globalThis[requestContext]; else globalThis[requestContext] = context;
  }
}
// The SDK reads the expiry of a token, so the synthetic one has its form.
export const oidcToken = ['e30', Buffer.from('{"exp":4102444800}').toString('base64url'), 'synthetic'].join('.');

// Runs one provider call on scripted replies and records each request and wait.
export async function provided(input, run, options = {}) {
  const trace = [];
  const abort = new AbortController();
  let index = 0;
  const fetch = async (url, init) => {
    if (init.signal?.aborted) throw init.signal.reason;
    // The host of Blood downloads a file. The trace has only the requests to the provider.
    const kept = input.operation === 'results' && input.files?.[url];
    if (kept) return new Response(Buffer.from(kept.data, 'base64'), { headers: { 'content-type': kept.mediaType } });
    const headers = Object.fromEntries(new Headers(init.headers));
    // The user agent names the runtime, so it differs by design.
    delete headers['user-agent'];
    if (headers['idempotency-key'] && !input.callHeaders) {
      assert.match(headers['idempotency-key'], /^aisdk_vid_\w+$/);
      headers['idempotency-key'] = 'aisdk_vid_token';
    }
    trace.push({ method: init.method ?? 'GET', url: String(url), headers, ...await sentBody(init.body) });
    const reply = input.replies[index++];
    if (input.abort === 'request') abort.abort();
    if (reply.status === 0) throw new TypeError('fetch failed', { cause: new Error('transport failed') });
    return new Response(reply.body, { status: reply.status, headers: { 'content-type': 'application/json', ...reply.headers } });
  };
  const start = Date.parse('2026-01-01T00:00:00Z');
  // The timers of a poll are real. Its delays come from the poll option.
  return (input.clock ? run => run([]) : run => withRetryClock(start, run))(async timers => {
    const push = timers.push;
    timers.push = ms => { trace.push({ wait: ms }); return push.call(timers, ms); };
    const api = vendors[input.vendor]({ apiKey: 'synthetic', fetch, baseURL: input.baseURL, headers: pairs(input.headers), ...(input.vendor === 'gateway' && gatewayLogin(input)), ...options });
    const settings = { maxRetries: input.maxRetries, abortSignal: abort.signal, headers: pairs(input.callHeaders) };
    try { return { trace: plain(trace), result: plain(await run(api, settings, trace)), ...(trace.length && { trace: plain(trace) }) }; }
    catch (error) { return { trace: plain(trace), error: failure(error) }; }
  });
}

export const batchJobReference = input => provided(input, (api, settings) => {
  const call = { ...settings, provider: api, ...input.payload };
  return input.operation === 'list' ? ai.experimental_listBatches(call)
    : input.operation === 'status' ? ai.experimental_getBatchStatus(call) : ai.experimental_cancelBatch(call);
});

export function projectJob(value) {
  const trace = value.trace.map(entry => {
    if (!Array.isArray(entry.headers)) return entry;
    const lines = Object.fromEntries(new Headers(entry.headers.map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()])));
    delete lines['user-agent'];
    const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(lines['content-type'])?.[1];
    // The runtime of the SDK adds the type of a form later.
    if (boundary) delete lines['content-type'];
    const body = boundary ? { body: formBody(entry.body, boundary) } : lines['content-type'] === 'application/jsonl' ? { body: jsonLines(entry.body) }
      : entry.body === '' ? {} : { body: JSON.parse(entry.body), numbers: numberTexts(entry.body) };
    return { method: entry.method, url: entry.url, headers: lines, ...body };
  });
  // Blood does not describe a value that fits no member of a union, so it has no cause for it.
  if (value.error?.cause?.cause?.message?.includes('"code": "invalid_union"')) {
    const { cause: _cause, ...error } = value.error;
    return { ...value, trace, error };
  }
  return { ...value, trace };
}

export function batchJobCases() {
  const cases = [];
  const add = (vendor, operation, payload, replies, fields = {}) => cases.push({ kind: 'gateway', vendor, operation, payload,
    replies: replies.map(reply => reply.body === undefined ? { status: 200, body: typeof reply === 'string' ? reply : JSON.stringify(reply) } : reply), ...fields });
  const ids = { openai: 'batch_1', anthropic: 'msgbatch_1', google: 'batches/abc', xai: 'b 1/é' };
  const rows = {
    openai: { id: 'batch_1', status: 'in_progress' },
    anthropic: { id: 'msgbatch_1', type: 'message_batch', processing_status: 'in_progress', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z',
      request_counts: { processing: 3, succeeded: 0, errored: 0, canceled: 0, expired: 0 } },
    google: { name: 'batches/abc' },
    xai: { batch_id: 'b 1/é' },
  };
  const page = (vendor, items, next) => vendor === 'google' ? { operations: items, ...(next !== undefined && { nextPageToken: next }) }
    : vendor === 'xai' ? { batches: items, ...(next !== undefined && { pagination_token: next }) }
      : { data: items, has_more: next !== undefined, ...(next !== undefined && { last_id: next }) };
  const edits = {
    openai: [...['completed', 'failed', 'expired', 'cancelled', 'validating', 'finalizing', 'cancelling', 'new', ''].map(status => ({ status })),
      { created_at: 1767225600, expires_at: 1767225600.5 }, { created_at: null, expires_at: null }, { created_at: 1e300 }, { created_at: '1' }, { id: 5 }, { id: undefined },
      ...[{}, null, { total: 3, completed: 1, failed: 1 }, { total: 1, completed: 1, failed: 1 }, { total: 1.5, completed: 1, failed: 0.5 }, { total: 3, completed: null }, { total: 'x' }].map(request_counts => ({ request_counts })),
      ...[null, {}, { data: null }, { data: [] }, { data: [{}] }, { data: [{ message: null, code: null }] }, { data: [{ message: '', code: 'c' }, { message: 'second' }] }, { data: [5] }].map(errors => ({ errors })),
      { output_file_id: 'f' }, { output_file_id: '', error_file_id: 'e' }, { output_file_id: '', error_file_id: null }, { extra: 1 }],
    anthropic: [...['ended', 'canceling', 'new', ''].map(processing_status => ({ processing_status })), { type: 'other' }, { type: undefined }, { created_at: null }, { expires_at: undefined },
      { archived_at: '2026-01-03T00:00:00Z', cancel_initiated_at: 'x', ended_at: '', results_url: 'https://api.anthropic.com/v1/r' }, { archived_at: null, results_url: null }, { ended_at: 5 }, { extra: 1 },
      ...[{ processing: 1, succeeded: 2, errored: 3, canceled: 4, expired: 5, extra: 6 }, { processing: 1.5, succeeded: 0.5, errored: 0, canceled: 0, expired: 0 },
        { processing: -1, succeeded: 1, errored: 0, canceled: 0, expired: 0 }, { processing: 1, succeeded: 2, errored: 3, canceled: 4 }, null, undefined].map(request_counts => ({ request_counts }))],
    google: [...['BATCH_STATE_SUCCEEDED', 'JOB_STATE_SUCCEEDED', 'SUCCEEDED', 'BATCH_STATE_FAILED', 'JOB_STATE_CANCELLED', 'BATCH_STATE_EXPIRED', 'BATCH_STATE_PENDING', 'BATCH_STATE_RUNNING',
      'BATCH_STATE_UNSPECIFIED', 'BATCH_STATE_JOB_STATE_FAILED', 'XBATCH_STATE_FAILED', 'new', ''].map(state => ({ metadata: { state } })), { done: true }, { done: false }, { done: null, metadata: null },
      { done: true, metadata: { state: 'BATCH_STATE_RUNNING', createTime: '2026-01-01T00:00:00Z' } }, { metadata: { createTime: null, state: null, batchStats: null, output: null } }, { done: 'yes' }, { metadata: { state: 5 } },
      ...[{ code: 7, message: 'no', status: 'PERMISSION_DENIED', details: [] }, {}, { code: '7', message: '' }, { code: 1.5, message: null, status: null }, { code: true }, 'x'].map(error => ({ error, done: true })),
      ...[{ requestCount: '3', successfulRequestCount: '1', failedRequestCount: 1, pendingRequestCount: '1' }, { requestCount: 0 }, { requestCount: '0' }, { requestCount: '1' }, { requestCount: ' 1' }, { requestCount: '' }, {},
        { requestCount: '3', successfulRequestCount: '3', failedRequestCount: null }, { requestCount: '1.0', successfulRequestCount: '1' }, { requestCount: '01', successfulRequestCount: 1 }, { requestCount: true },
        { requestCount: -1, successfulRequestCount: -1 }].map(batchStats => ({ metadata: { batchStats } })),
      { metadata: { output: { responsesFile: 'files/x', inlinedResponses: { inlinedResponses: [{ metadata: { key: 'a' }, response: 5, error: null }] } } } },
      { metadata: { output: { inlinedResponses: { inlinedResponses: [{ metadata: {} }] } } } }, { response: { inlinedResponses: { inlinedResponses: 5 } } }, { response: null }, { name: null }],
    xai: [{ create_time: '2025-12-01T00:00:00Z', expire_time: '2026-02-01T00:00:00Z', name: 'n' }, { expire_time: '2025-12-31T23:59:59Z' }, { expire_time: '2026-01-01T00:00:00Z' }, { expire_time: '2026-01-01T00:00:00.001Z' },
      { expire_time: '2026-01-01T01:00:00+01:00' }, { expire_time: 'soon' }, { expire_time: '' }, { cancel_time: '2025-12-31T00:00:00Z' }, { cancel_time: '' }, { cancel_by_xai_message: 'policy' }, { cancel_by_xai_message: '' },
      { cancel_time: 'x', cancel_by_xai_message: 'both', expire_time: '2025-01-01T00:00:00Z' }, { create_time: null, expire_time: null, cancel_time: null, cancel_by_xai_message: null, state: null }, { name: 5 }, { batch_id: null },
      ...[{ num_requests: 3, num_pending: 0, num_success: 1, num_error: 1, num_cancelled: 1 }, { num_requests: 3, num_pending: 1, num_success: 1, num_error: 1, num_cancelled: 0 }, { num_requests: 0, num_pending: 0, num_success: 0, num_error: 0, num_cancelled: 0 },
        { num_requests: 1, num_pending: 0, num_success: 1, num_error: 0 }, { num_requests: 1, num_pending: 0, num_success: 1, num_error: null, num_cancelled: 0 }, {}, { num_requests: '1' }, { num_requests: 2, num_pending: 0, num_success: 1, num_error: 0.5, num_cancelled: 0.5 }]
        .map(state => ({ state }))],
  };
  const failures = { openai: { error: { message: 'bad', type: 't', param: null, code: 'c' } }, anthropic: { type: 'error', error: { type: 't', message: 'bad' } },
    google: { error: { code: 400, message: 'bad', status: 'INVALID_ARGUMENT' } }, xai: { error: { message: 'bad', type: 't', code: 5 } } };
  for (const [vendor, row] of Object.entries(rows)) {
    const batch = { version: 2, id: ids[vendor], provider: `${vendor}.batch` };
    for (const edit of [{}, ...edits[vendor]]) {
      add(vendor, 'status', { batch }, [{ ...row, ...edit }], { maxRetries: 0 });
      add(vendor, 'cancel', { batch }, [{ ...row, ...edit }]);
      add(vendor, 'list', {}, [page(vendor, [row, { ...row, ...edit }])], { maxRetries: 0 });
    }
    for (const next of ['n', '', null]) for (const items of [[], [row]]) add(vendor, 'list', {}, [page(vendor, items, next)]);
    for (const body of [{ ...page(vendor, [row], 'n'), has_more: false }, { ...page(vendor, [row], 'n'), has_more: 1 }, { ...page(vendor, [row]), has_more: true }, page(vendor, null), page(vendor, 5), page(vendor, undefined), page(vendor, [], 5)]) {
      add(vendor, 'list', {}, [body], { maxRetries: 0 });
    }
    for (const payload of [{ limit: 1 }, { limit: 0 }, { cursor: 'a b&c=é/+' }, { cursor: '' }, { limit: 100, cursor: 'x' }, { limit: null, cursor: null }]) add(vendor, 'list', payload, [page(vendor, [row], 'n')]);
    for (const provider of ['other.batch', `${vendor}`, '', undefined]) for (const operation of ['status', 'cancel']) add(vendor, operation, { batch: { ...batch, provider } }, [row]);
    for (const id of vendor === 'google' ? ['batches/a:b+c@d', "batches/!'()*~"] : ["!'()*~", 'a:b+c@d,$', 'é 😀', 'a/b?c#d%41']) {
      for (const operation of ['status', 'cancel']) add(vendor, operation, { batch: { ...batch, id } }, [row]);
    }
    const good = { list: page(vendor, [row]), status: row, cancel: row };
    const busy = { status: 503, body: JSON.stringify(failures[vendor]) };
    for (const [operation, reply] of Object.entries(good)) {
      const payload = operation === 'list' ? {} : { batch };
      for (const maxRetries of [undefined, 0, 1]) add(vendor, operation, payload, [busy, busy, reply], { maxRetries });
      add(vendor, operation, payload, [{ ...busy, headers: { 'retry-after': '3' } }, reply]);
      add(vendor, operation, payload, [busy, { status: 400, body: JSON.stringify(failures[vendor]) }]);
      add(vendor, operation, payload, [{ status: 0, body: '' }, reply]);
      add(vendor, operation, payload, [reply], { abort: 'request' });
      add(vendor, operation, payload, [busy, reply], { abort: 'request' });
      add(vendor, operation, payload, [reply], { baseURL: 'https://proxy.example.test/v9/', headers: ['X-Team: demo', 'Authorization: Bearer second', 'x-api-key: second', 'x-goog-api-key: second', 'anthropic-version: 1'], callHeaders: ['x-team: call', 'X-Other: 1'] });
      for (const body of ['', '{', 'null', '[]', '{}', '"x"', '{"__proto__":{"a":1}}']) add(vendor, operation, payload, [{ status: 200, body }], { maxRetries: 0 });
      for (const error of [failures[vendor], failures.openai, failures.anthropic, failures.google, { error: 'plain' }, { code: 'c1', error: 'plain' }, { code: 5, error: 'plain' }, { error: { message: 5 } }, { error: { message: 'm', type: 5 } }, { message: 'm' }, 'x', null]) {
        for (const status of [400, 429]) add(vendor, operation, payload, [{ status, body: JSON.stringify(error) }], { maxRetries: 0 });
      }
      add(vendor, operation, payload, [{ status: 404, body: '<html>' }, reply]);
    }
  }
  return cases;
}

// The job runs on a manual clock that only the waits between two status requests move.
export async function videoJobReference(input) {
  const original = Date.now;
  let now = Date.parse('2026-01-01T00:00:00Z');
  Date.now = () => now;
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate { constructor(...args) { if (args.length === 0) super(now); else super(...args); } };
  try {
    if (input.operation !== 'generate') {
      return await provided(input, (api, settings) => input.operation === 'start'
        ? ai.experimental_startVideo({ ...settings, ...input.payload, model: api.video('veo-demo') })
        : ai.experimental_getVideoStatus(api.video('veo-demo'), { ...settings, ...input.payload }));
    }
    return await provided({ ...input, clock: true }, async (api, settings, trace) => {
      const delay = async (ms, { abortSignal } = {}) => {
        // Operations that wait at the same time share one wait.
        const end = now + ms;
        await new Promise(resolve => setImmediate(resolve));
        if (now < end) {
          trace.push({ wait: end - now });
          now = end;
        }
        if (abortSignal?.aborted) throw new DOMException('Delay was aborted', 'AbortError');
      };
      const download = async ({ url }) => {
        const file = input.files?.[url];
        if (!file) throw new ai.DownloadError({ url: String(url), statusCode: 404, statusText: 'Not Found' });
        return { data: Uint8Array.from(Buffer.from(file.data, 'base64')), mediaType: file.mediaType };
      };
      const result = await ai.experimental_generateVideo({ ...settings, ...input.payload, download, poll: { ...input.poll, delay },
        model: api.video(input.video === 'gateway' ? 'openai/demo' : 'veo-demo') });
      const { videos, uploadedVideos, warnings, responses, providerMetadata } = result;
      return { videos: videos.map(({ base64, mediaType }) => ({ data: base64, mediaType })), uploadedVideos, warnings, providerMetadata,
        // The Gateway functions of Blood do not report reply headers.
        responses: responses.map(({ headers, ...response }) => input.video === 'gateway' ? response : { ...response, headers }) };
    });
  } finally { globalThis.Date = RealDate; Date.now = original; }
}

export function videoJobCases() {
  const cases = [];
  const add = (operation, payload, replies, fields = {}) => cases.push({ kind: 'gateway', vendor: 'google', video: 'google', operation, payload,
    replies: replies.map(reply => reply.body === undefined ? { status: 200, body: typeof reply === 'string' ? reply : JSON.stringify(reply) } : reply), ...fields });
  const png = 'iVBORw0KGgo=', jpeg = '/9j/4AAQ', link = 'https://files.example.test/a.png';
  const started = { name: 'models/veo-demo/operations/op1' };
  const start = (payload, fields) => add('start', { prompt: 'A cat', ...payload }, [started], fields);
  const first = image => ({ image, frameType: 'first_frame' }), last = image => ({ image, frameType: 'last_frame' });
  for (const payload of [{}, { prompt: '' }, { prompt: { text: 'Go', image: png } }, { prompt: { image: png } }, { prompt: { text: 'Go', image: link } }, { prompt: { text: 'Go', image: `data:image/webp;base64,${png}` } },
    { frameImages: [first(png), last(jpeg)] }, { frameImages: [last(png), last(jpeg)] }, { frameImages: [first(link), last(link)] }, { frameImages: [] }, { prompt: { text: 'Go', image: jpeg }, frameImages: [first(png)] },
    { inputReferences: [png, { data: jpeg }, { data: png, mediaType: 'image/webp' }, link] }, { inputReferences: [link] }, { inputReferences: [] }, { inputReferences: [png], frameImages: [last(png)] }, { inputReferences: [png], frameImages: [] },
    ...[1, 4, 5, 0, -1, 1.5, '2', null, 100].map(n => ({ n })), ...['16:9', ''].map(aspectRatio => ({ aspectRatio })), ...['1280x720', '1920x1080', '3840x2160', '640x480', ''].map(resolution => ({ resolution })),
    ...[8, 0, 1.5].map(duration => ({ duration })), ...[0, 5, null, -1].map(seed => ({ seed })), { fps: 24, generateAudio: true, webhookUrl: 'https://example.invalid/hook' }]) start(payload);
  for (const google of [{}, null, { personGeneration: 'allow_all', negativePrompt: 'dogs' }, { personGeneration: null, negativePrompt: null }, { negativePrompt: '' }, { personGeneration: 'other' }, { negativePrompt: 5 }, 'x', [],
    { pollIntervalMs: 5, pollTimeoutMs: 5.5, enhancePrompt: true, extra: null, sampleCount: 3, aspectRatio: '1:1', nested: { a: [1] } }, { pollIntervalMs: 0 }, { pollTimeoutMs: -1 }, { pollIntervalMs: null }, { pollTimeoutMs: '5' },
    { referenceImages: [{ bytesBase64Encoded: 'AA==', gcsUri: 'gs://b/a', extra: 1 }, { gcsUri: 'gs://b/a' }, {}, { bytesBase64Encoded: '', gcsUri: null, extra: 1 }] }, { referenceImages: [] }, { referenceImages: null }, { referenceImages: [5] }, { referenceImages: {} }]) {
    start({ providerOptions: { google } });
    start({ providerOptions: { google, other: { a: 1 } }, inputReferences: [png], aspectRatio: '16:9' });
  }
  const failed = (status, error = { code: status, message: 'bad', status: 'X' }) => ({ status, body: JSON.stringify({ error }) });
  const uri = 'https://generativelanguage.googleapis.com/v1beta/files/f:download?alt=media';
  const done = (...uris) => ({ ...started, done: true, response: { generateVideoResponse: { generatedSamples: uris.map(value => ({ video: { uri: value } })) } } });
  const operation = { operationName: started.name };
  for (const [name, payload, good] of [['start', { prompt: 'A cat' }, started], ['status', { operation }, done(uri)]]) {
    for (const maxRetries of [undefined, 0, 1]) add(name, payload, [failed(503), failed(503), good], { maxRetries });
    for (const reply of [failed(400), failed(404, 'x'), failed(500, null), { status: 403, body: '<html>' }, '', '{', 'null', '[]', '{}', { name: 5 }, { name: null }, { name: '' }]) add(name, payload, [reply], { maxRetries: 0 });
    add(name, payload, [{ ...failed(429), headers: { 'retry-after': '7' } }, good]);
    add(name, payload, [{ status: 0, body: '' }, good]);
    add(name, payload, [good], { abort: 'request' });
    add(name, payload, [failed(503), good], { abort: 'request' });
    for (const baseURL of ['https://proxy.example.test/v9/', 'https://generativelanguage.googleapis.com:443/other']) {
      add(name, payload, [good], { baseURL, headers: ['X-Team: demo', 'x-goog-api-key: second'], callHeaders: ['x-team: call', 'Idempotency-Key: mine', 'X-Goog-Api-Key: third'] });
    }
  }
  const state = (body, fields) => add('status', { operation }, [body], { maxRetries: 0, ...fields });
  for (const body of [{ done: false }, { done: null }, { ...done(uri), done: false }, { done: true }, { done: 'yes' }, { ...started, done: true, response: {} }, { done: true, response: null }, { done: true, response: { generateVideoResponse: null, extra: 1 } },
    { extra: 1, response: { extra: 1, generateVideoResponse: { extra: 1, generatedSamples: [] } }, done: true, name: 'n' }, { done: true, response: { generateVideoResponse: { generatedSamples: null } } },
    { done: true, response: { generateVideoResponse: { generatedSamples: [{}, { video: null }, { video: { uri: null } }, { video: { uri: '' } }] } } }, { done: true, response: { generateVideoResponse: { generatedSamples: 5 } } },
    { done: true, error: { message: 'policy', code: 3, status: 'S' } }, { done: true, error: { message: '' } }, { done: true, error: {} }, { done: true, error: null, response: done(uri).response }, { done: false, error: { message: 'early' } },
    done(uri, 'https://other.example.test/v.mp4', 'https://generativelanguage.googleapis.com/v1beta/x'), done('http://generativelanguage.googleapis.com/a', 'https://GENERATIVELANGUAGE.googleapis.com/a', 'https://generativelanguage.googleapis.com:443/a',
      'https://generativelanguage.googleapis.com:8443/a', 'https://generativelanguage.googleapis.com.evil.test/a', 'https://evil.test/?u=https://generativelanguage.googleapis.com/a', 'not a url', '/relative')]) state(body);

  // Whole jobs: waits, timeouts, several operations, warnings, metadata and downloads.
  const key = `${uri}&key=synthetic`, other = 'https://other.example.test/v.mp4';
  const files = { [key]: { data: 'AAAAIGZ0eXBpc29t', mediaType: 'video/webm' }, [other]: { data: 'AAEC' } };
  const job = (payload, replies, fields) => add('generate', { prompt: 'A cat', ...payload }, replies, { maxRetries: 0, polls: true, files, ...fields });
  const pending = { ...started, done: false };
  job({}, [started, done(uri)]);
  job({}, [started, pending, pending, done(uri, other)]);
  for (const poll of [{ intervalMs: 10 }, { intervalMs: 10, timeoutMs: 25 }, { timeoutMs: 5000 }, { timeoutMs: 5001 }, { timeoutMs: 1 }, { timeoutMs: 0 }, { intervalMs: 10, timeoutMs: 30 }, { intervalMs: 700000 }]) job({}, [started, pending, pending, done(uri)], { poll });
  job({ prompt: { text: 'Go', image: link }, inputReferences: [png], frameImages: [last(link)] }, [started, done(uri)]);
  for (const n of [4, 5, 9]) job({ n }, [...Array(Math.ceil(n / 4)).fill(started), ...Array(Math.ceil(n / 4)).fill(done(uri))]);
  job({}, [started, { done: true, error: { message: 'policy' } }]);
  job({}, [started, { done: true }]);
  job({}, [started, failed(500)]);
  job({}, [failed(500)]);
  job({}, [started, done('https://missing.example.test/v')]);
  job({}, [{}]);
  job({}, [started, done(uri)], { abort: 'request' });
  const gateway = (payload, replies, fields) => job(payload, replies, { vendor: 'gateway', video: 'gateway', ...fields });
  const opened = { operation: { id: 'v' }, warnings: [{ type: 'other', message: 'start' }], providerMetadata: { gateway: { a: 1, videos: [1] }, p: { x: 1 } } };
  const finished = (videos, extra) => ({ status: 'completed', videos, warnings: [{ type: 'other', message: 'end' }], ...extra });
  const inline = { type: 'base64', data: 'AAAAIGZ0eXBpc29t', mediaType: 'video/webm' };
  for (const extra of [{}, { providerMetadata: { gateway: { b: 2, videos: [2] }, q: { y: 1 } } }, { providerMetadata: { gateway: { videos: [] } } }, { providerMetadata: null }]) {
    for (const videos of [[inline], [inline, { type: 'url', url: other, mediaType: 'video/mp4' }], [{ type: 'url', url: other, mediaType: 'application/octet-stream' }], [{ type: 'uploaded' }], [{ type: 'uploaded' }, inline], []]) {
      gateway({}, [opened, { status: 'pending' }, finished(videos, extra)]);
    }
  }
  gateway({ n: 7 }, [opened, finished([inline])]);
  gateway({ prompt: { text: 'Go', image: png }, frameImages: [first(png)], inputReferences: [png] }, [{ operation: { id: 'v' } }, finished([inline])]);
  gateway({}, [opened, { status: 'error', error: 'policy' }]);
  gateway({}, [opened, { status: 'cancelled' }]);
  gateway({}, [opened, { status: 'pending' }], { poll: { intervalMs: 10, timeoutMs: 15 } });
  for (const status of [400, 401, 500]) for (const at of [0, 1]) gateway({}, [opened, { status, body: '{"error":{"message":"m","type":"invalid_request_error"}}' }].slice(1 - at));
  return cases;
}
