import { createHmac } from 'node:crypto';
import * as ai from 'ai';
import { GatewayError } from '@ai-sdk/gateway';
import { withOidc, oidcToken, plain, provided } from './provider-jobs.mjs';

// The calls of a createGateway provider that do not use a model.
export const accountReference = input => withOidc(input.oidc, () => provided(input, async (api, _settings, trace) => {
  const { payload, account } = input;
  switch (account) {
    case 'models': {
      if (!payload.waits) return api.getAvailableModels();
      const rows = [];
      const now = Date.now;
      let moved = 0;
      Date.now = () => now() + moved;
      // Nothing in the SDK handles a failed refresh, which ends a Node process. Blood keeps the earlier list.
      const unhandled = error => { if (!GatewayError.isInstance(error)) throw error; };
      process.on('unhandledRejection', unhandled);
      try {
        for (const wait of payload.waits) {
          moved += wait;
          trace.push({ wait });
          rows.push(await api.getAvailableModels().catch(error => error.message));
          // A refresh runs in the background. Its result counts from the next call.
          await new Promise(resolve => setImmediate(resolve));
        }
      } finally { Date.now = now; process.off('unhandledRejection', unhandled); }
      return rows;
    }
    case 'credits': return api.getCredits();
    case 'generation': return api.getGenerationInfo(payload);
    case 'spend': return api.getSpendReport(payload);
    default: return api[`experimental_${account}`].getToken(payload);
  }
}, { metadataCacheRefreshMillis: input.payload.refreshMs }));

const model = { id: 'openai/demo', name: 'Demo', specification: { specificationVersion: 'v4', provider: 'openai', modelId: 'demo' } };
const row = { total_cost: 1.5 };
const info = { id: 'gen_1', total_cost: 0.25, upstream_inference_cost: 0, usage: 0.25, created_at: '2026-01-01T00:00:00Z', model: 'openai/demo',
  is_byok: false, provider_name: 'openai', streamed: true, finish_reason: 'stop', latency: 12, generation_time: 30.5, native_tokens_prompt: 1,
  native_tokens_completion: 2, native_tokens_reasoning: 3, native_tokens_cached: 4, native_tokens_cache_creation: 5, billable_web_search_calls: 0 };

// The reason of a webhook failure. Its message ends with the one of JSON.parse.
export const webhookCause = cause => cause === undefined ? null : { name: cause.name, message: cause.message,
  ...(cause.text !== undefined && { text: cause.text }), ...(cause.code !== undefined && { code: cause.code }) };

// Inputs that the older webhook cases leave out: no header, no body, refused limits and repeated names.
export async function webhookReference(input) {
  const headers = { ...(input.signature !== undefined && { 'x-ai-gateway-signature': input.signature }), ...(input.length && { 'content-length': input.length }) };
  const request = new Request('https://example.invalid/', { method: 'POST', headers, ...(input.body.length && { body: Uint8Array.from(input.body) }) });
  const now = Date.now;
  Date.now = () => 0;
  try {
    return await ai.verifyGatewayWebhook({ request, secret: input.secret, maxBodyBytes: input.max, maxAgeSeconds: input.age });
  } catch (error) {
    if (ai.InvalidArgumentError.isInstance(error)) return { name: error.name, message: error.message };
    if (!ai.GatewayWebhookVerificationError.isInstance(error)) throw error;
    return { statusCode: error.statusCode, name: error.name, type: error.type, isRetryable: error.isRetryable, message: error.message, cause: webhookCause(error.cause) };
  } finally { Date.now = now; }
}
// The error struct of Blood always has a status. The SDK has none for a refused option.
export const projectWebhook = value => value?.name === 'AI_InvalidArgumentError' ? { name: value.name, message: value.message } : value;

export function webhookCases() {
  const secret = 'fixture';
  const sign = (text, fields = {}) => ({ secret, body: [...Buffer.from(text)],
    signature: `t=0,v1=${createHmac('sha256', secret).update('0.').update(text).digest('hex')}`, ...fields });
  const good = sign('{"type":"batch.completed","data":{"jobId":"id"}}');
  const cases = [sign(''), { ...good, signature: undefined }, { ...good, body: [] }, { ...sign(''), signature: undefined }];
  for (const wrong of [{ max: 0 }, { max: 0, secret: '' }, { max: 0, signature: undefined }, { secret: '', signature: undefined }, { max: 1, signature: 'x' }]) cases.push({ ...good, ...wrong });
  // JSON.stringify changes 1e400 and -0.0, and a Blood string cannot hold half of a surrogate pair.
  for (const text of ['{"constructor":{"prototype":0},"constructor":1}', '{"constructor":1,"constructor":{"prototype":0}}', '{"__proto__":1,"__proto__":2}',
    '{"constructor":[{"prototype":1}]}', '{"constructor":"prototype"}', '{"\\u005f_proto__":1}', '{"a":[[{"constructor":{"a":{"prototype":1}}}]]}', '[1,2']) cases.push(sign(text));
  return plain(cases);
}

// The older cases all run at time 0, where no signature is from the past and no time lies between two seconds.
export async function webhookClockReference({ now: time, text, signature, secret, age }) {
  const request = new Request('https://example.invalid/', { method: 'POST', headers: { 'x-ai-gateway-signature': signature }, body: text });
  const now = Date.now;
  Date.now = () => time;
  try {
    return await ai.verifyGatewayWebhook({ request, secret, maxAgeSeconds: age });
  } catch (error) {
    if (!ai.GatewayWebhookVerificationError.isInstance(error)) throw error;
    return [error.statusCode, error.message];
  } finally { Date.now = now; }
}

export function webhookClockCases() {
  const cases = [], secret = 'fixture', text = '{"type":"batch.completed"}', signed = 1767225600;
  for (const age of [undefined, 0, 1, 300, 9007199254740991]) {
    const limit = (age ?? 300) * 1000;
    for (const side of [-1, 1]) for (const shift of [-1000, -1, 0, 1, 500, 999, 1000]) {
      const now = signed * 1000 + side * (limit + shift);
      if (now < 0 || now > 4102444800000) continue;
      const signature = `t=${signed},v1=${createHmac('sha256', secret).update(`${signed}.${text}`).digest('hex')}`;
      cases.push({ kind: 'webhook', now, text, secret, signature, ...(age !== undefined && { age }) });
    }
    for (const now of [0, 1, signed * 1000 - 1, signed * 1000, signed * 1000 + 1]) cases.push({ ...cases[0], now, age });
  }
  return plain(cases);
}

// Every field of a wire object with a wrong type, null and nothing at all.
const damaged = value => Object.keys(value).flatMap(name => [null, undefined, typeof value[name] === 'string' ? 5 : 'x', [], {}].map(wrong => ({ ...value, [name]: wrong })));

export function accountCases() {
  const cases = [];
  const add = (account, payload, replies, fields = {}) => cases.push({ kind: 'gateway', vendor: 'gateway', account, payload,
    replies: [replies].flat().map(reply => reply.status !== undefined ? reply : { status: 200, body: typeof reply.raw === 'string' ? reply.raw : JSON.stringify(reply) }), ...fields });
  const calls = [
    ['models', {}, { models: [model] }],
    ['credits', {}, { balance: '1.50', total_used: '0' }],
    ['generation', { id: 'gen_1' }, { data: info }],
    ['spend', { startDate: '2026-01-01', endDate: '2026-01-31' }, { results: [row] }],
    ['realtime', { model: 'openai/gpt-realtime-2' }, { token: 'vcst_synthetic' }],
    ['speech', { model: 'openai/tts' }, { token: 'vcst_synthetic' }],
    ['transcription', { model: 'openai/stt' }, { token: 'vcst_synthetic' }],
  ];
  const failures = [];
  for (const type of ['authentication_error', 'invalid_request_error', 'rate_limit_exceeded', 'model_not_found', 'not_found', 'failed_dependency', 'forbidden', 'access_policy_denied', 'internal_server_error', 'new', undefined]) {
    failures.push({ status: type === 'authentication_error' ? 401 : 400, body: JSON.stringify({ error: { message: 'no', type }, generationId: 'gen' }) });
  }
  for (const status of [400, 401, 403, 404, 408, 429, 500, 503]) failures.push({ status, body: '' }, { status, body: '{"error":{"message":"m","type":"internal_server_error"}}' });
  failures.push({ status: 500, body: '{bad' }, { status: 500, body: '{"error":"text"}' }, { status: 500, body: 'null' }, { status: 0, body: '' });
  for (const [account, payload, reply] of calls) {
    add(account, payload, reply);
    for (const failure of failures) add(account, payload, failure);
    for (const raw of ['', '{bad', 'null', '[]', '{}', '5', '{"__proto__":{}}']) add(account, payload, { raw });
    for (const wrong of damaged(reply)) add(account, payload, wrong);
    add(account, payload, { ...reply, extra: 1 });
    for (const login of [{ key: '' }, { key: '', oidc: oidcToken }, { oidc: oidcToken }, { team: 'team_1' }, { team: 'my-team' }, { key: '', oidc: oidcToken, team: 'x' }]) {
      for (const baseURL of [undefined, 'https://example.invalid/v4/ai', 'https://ai-gateway.vercel.sh/other/', 'http://localhost:9/v4/ai', 'https://example.invalid:8443']) {
        add(account, payload, reply, { ...login, baseURL });
      }
      add(account, payload, failures[0], login);
    }
    for (const headers of [['x-a: 1'], ['authorization: Bearer other'], ['ai-gateway-auth-method: oidc'], ['x-vercel-ai-gateway-team: team_9'], ['x-vercel-ai-gateway-team:  '], ['X-Vercel-Ai-Gateway-Team: a b&c']]) {
      add(account, payload, reply, { headers });
      add(account, payload, failures[0], { headers });
      add(account, payload, reply, { headers, team: 'mine' });
    }
  }
  for (const pricing of [null, {}, { input: '1', output: '2' }, { input: 1, output: '2' }, { input: '1', output: '2', input_cache_read: '3', input_cache_write: '4', extra: 1 },
    { input: '1', output: '2', input_cache_read: '', input_cache_write: null }, 'x']) add('models', {}, { models: [{ ...model, pricing }] });
  for (const modelType of ['embedding', 'decision', 'evaluation', 'extraction', 'image', 'language', 'realtime', 'reranking', 'speech', 'transcription', 'video', 'new', '', null, 5]) {
    add('models', {}, { models: [{ ...model, modelType }, model] });
  }
  for (const wrong of [...damaged(model), ...damaged(model.specification).map(specification => ({ ...model, specification })), { ...model, description: null },
    { ...model, description: 'd', extra: 1 }, { ...model, description: 5 }, { ...model, specification: { ...model.specification, specificationVersion: 'v3' } },
    { ...model, specification: { ...model.specification, extra: 1 } }]) add('models', {}, { models: [wrong] });
  add('models', {}, { models: [] });
  // The kept list: fresh, at the limit, after it, and with a failing refresh or a failing first request.
  const other = { models: [{ ...model, id: 'openai/other' }] };
  const list = { models: [model] };
  const down = { status: 500, body: '{"error":{"message":"down"}}' };
  for (const waits of [[0, 0], [0, 300000, 0], [0, 300001, 0], [0, 300001, 300001], [0, 200000, 200000, 0]]) {
    for (const replies of [[list, other, list], [list, down, other], [down, list, other], [down, down, list]]) {
      add('models', { waits }, replies);
      for (const refreshMs of [0, 1000]) add('models', { waits, refreshMs }, [...replies, other, other]);
    }
  }
  for (const wrong of damaged(info)) add('generation', { id: 'gen_1' }, { data: wrong });
  for (const name of ['market_cost', 'surcharge_cost', 'gateway_cost']) for (const value of [0, 1.5, null, 'x']) add('generation', { id: 'gen_1' }, { data: { ...info, [name]: value } });
  add('generation', { id: 'gen_1' }, { data: { ...info, extra: 1 } });
  for (const id of ['', 'a b', 'é/?&=#', "!'()*~", '😀', '%41', '+']) add('generation', { id }, { data: info });
  const span = { startDate: '2026-01-01', endDate: '2026-01-31' };
  for (const extra of [{ groupBy: 'day' }, { groupBy: '' }, { datePart: 'hour' }, { userId: 'a b/é&' }, { model: 'openai/demo' }, { provider: 'openai' }, { credentialType: 'byok' },
    { tags: [] }, { tags: [''] }, { tags: ['a', 'b,c', "!'()*~ +"] }, { startDate: '', endDate: '' },
    { groupBy: 'credential_type', datePart: 'day', userId: 'u', model: 'm', provider: 'p', credentialType: 'system', tags: ['t'] }]) add('spend', { ...span, ...extra }, { results: [] });
  const full = { day: 'd', hour: 'h', user: 'u', model: 'm', tag: 't', provider: 'p', credential_type: 'byok', total_cost: 1, market_cost: 2, input_tokens: 3, output_tokens: 4,
    cached_input_tokens: 5, cache_creation_input_tokens: 6, reasoning_tokens: 7, request_count: 8 };
  for (const entry of [full, { ...full, credential_type: 'system', extra: 1 }, ...damaged(full)]) add('spend', span, { results: [row, entry] });
  for (const account of ['realtime', 'speech', 'transcription']) {
    for (const name of ['openai/gpt-live-1', 'openai/gpt-live-1.1', 'openai/gpt-live-1.2', 'gpt-live-1', 'a b/é&+', "!'()*~"]) {
      for (const expiresAfterSeconds of [undefined, 0, 60]) add(account, { model: name, expiresAfterSeconds }, { token: 't', expiresAt: 1767225600.5 });
    }
    for (const expiresAt of [null, 0, 'x']) add(account, { model: 'm' }, { token: 't', expiresAt });
  }
  for (const api of ['live', 'realtime']) for (const name of ['openai/gpt-live-1', 'other']) add('realtime', { model: name, api }, { token: 't' });
  return plain(cases);
}
