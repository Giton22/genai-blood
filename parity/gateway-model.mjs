// What only a Gateway language model has: its settings, its failures, and prompts and answers in the SDK's own form.
import { randoms } from './core-audit.mjs';
import { oidcToken, withOidc } from './provider-jobs.mjs';
import { textRun } from './text-result.mjs';

const base = { provider: 'gateway', prompt: { prompt: 'Hi' }, stopWhen: [], settings: { maxRetries: 0, toolChoice: 'auto' } };
const usage = { inputTokens: { total: 3, noCache: 3 }, outputTokens: { total: 2, text: 2 } };
const answer = (content, rest) => ({ body: JSON.stringify({ content, finishReason: { unified: 'stop', raw: 'end' }, usage, warnings: [], ...rest }) });
const done = answer([{ type: 'text', text: 'Done' }]);
const failed = (status, body, headers) => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body), ...(headers && { headers }) });
const all = { requestBody: true, requestMessages: true, responseBody: true };

/** Every kind of refusal, with the values that its parts can have, alone and followed by an answer. */
export function failureRows() {
  const bodies = [], message = 'Refused', params = [undefined, null, 'x', {}, { modelId: 'a/b' }, { modelId: 7 }, { ruleId: 'r1' }, { policyIds: ['p1'], removedModels: ['a/b'], removedProviders: [] }, { policyIds: [7] }, []];
  for (const type of ['authentication_error', 'invalid_request_error', 'rate_limit_exceeded', 'model_not_found', 'not_found', 'internal_server_error', 'failed_dependency', 'forbidden', 'access_policy_denied', 'later', null, undefined])
    for (const param of params) bodies.push({ error: { message, type, param }, generationId: param === undefined ? 'gen_1' : undefined });
  for (const code of ['c', 7, 0.5, null, {}, true]) bodies.push({ error: { message, type: 'not_found', code } });
  for (const id of ['', null, 7, 0, false, {}, []]) bodies.push({ error: { message }, generationId: id }, { generationId: id });
  bodies.push('', 'busy', '"busy"', 'null', '7', '[]', '{}', '{"error":null}', '{"error":"busy"}', '{"error":{}}', '{"error":{"message":7}}', '{"error":{"message":"m","type":7}}', '{"error":{"message":"m","extra":1},"more":2}',
    '{"__proto__":{"a":1}}', '{"message":"top"}', '{"error":');
  const rows = [];
  bodies.forEach((body, i) => {
    const status = [400, 401, 403, 404, 408, 409, 424, 429, 500, 503][i % 10];
    rows.push({ replies: [failed(status, body)] });
    rows.push({ settings: { maxRetries: i % 3 }, replies: [failed([429, 500][i % 2], body, [undefined, { 'retry-after-ms': '30' }, { 'retry-after': '2' }][i % 3]), failed(status, body), failed(503, 'busy')] });
  });
  // Any failure can come before the answer, and the answer itself can be broken.
  for (const status of [408, 409, 429, 500, 502, 503]) rows.push({ settings: { maxRetries: 1 }, replies: [failed(status, { error: { message, type: 'later' } }, { 'retry-after-ms': '40', 'x-request-id': 'q' }), done] });
  for (const body of ['', 'busy', '{"content":', '{"__proto__":{"a":1}}']) for (const maxRetries of [0, 1]) rows.push({ settings: { maxRetries }, replies: [{ body }, done, done] });
  return rows;
}

function settingRows() {
  const rows = [], user = [undefined, { 'x-a': '1' }, { 'User-Agent': 'app/1' }, { 'ai-language-model-id': 'own', 'AI-Language-Model-Streaming': 'yes', authorization: 'Bearer own' }, { 'content-type': 'text/x' }];
  for (const gateway of [{}, { baseURL: 'https://gw.test/v9' }, { baseURL: 'https://gw.test/v9/' }, { headers: { 'x-b': '2', 'x-a': 'provider' } }, { headers: { 'User-Agent': 'host/2', 'ai-language-model-id': 'provider' } }, { teamIdOrSlug: 'team' }])
    for (const headers of user) rows.push({ gateway, settings: { ...(headers && { headers }) }, replies: [done] });
  return rows;
}

/** Runs without a key, with the token of a deployment and with the short text that production shows for a refused login. */
export function loginRows() {
  const rows = [], login = failed(401, { error: { message: 'No', type: 'authentication_error' }, generationId: 'gen_1' });
  for (const gateway of [{ key: '' }, { key: '', oidc: oidcToken }, { oidc: oidcToken }, {}, { production: true }, { key: '', production: true }, { key: '', oidc: oidcToken, production: true }])
    for (const replies of [[done], [login], [failed(429, 'busy'), login, done], [failed(503, 'busy'), failed(503, 'busy')]]) rows.push({ gateway, settings: { maxRetries: 1 }, replies });
  return rows;
}

const environment = process.env.NODE_ENV;
export async function gatewayRun(text, run = textRun) {
  const { gateway } = JSON.parse(text);
  if (gateway?.production) process.env.NODE_ENV = 'production';
  try { return await withOidc(gateway?.oidc, () => run(text)); } finally {
    if (environment === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = environment;
  }
}

const metadata = { openai: { itemId: 'i1' }, gateway: { cost: '0.5' } };
const parts = [
  { type: 'text', text: 'One' }, { type: 'text', text: '' }, { type: 'text', text: 'Two', providerMetadata: metadata },
  { type: 'reasoning', text: 'Hm' }, { type: 'reasoning', text: '' }, { type: 'reasoning', text: 'Then', providerMetadata: { anthropic: { signature: 's' } } }, { type: 'reasoning', text: '', providerMetadata: { anthropic: { redactedData: 'r' } } },
  { type: 'custom', kind: 'openai.compaction' }, { type: 'custom', kind: 'openai.note', providerMetadata: metadata },
  { type: 'source', sourceType: 'url', id: 'a', url: 'https://a.test' }, { type: 'source', sourceType: 'document', id: 'b', mediaType: 'application/pdf', title: 'B', filename: 'b.pdf', providerMetadata: metadata },
  { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AAEC' } }, { type: 'file', mediaType: 'text/plain', data: { type: 'data', data: 'SGk=' }, providerMetadata: metadata }, { type: 'reasoning-file', mediaType: 'image/png', data: { type: 'data', data: 'AQ==' } },
];
const hosted = [
  [{ type: 'tool-call', toolCallId: 'h1', toolName: 'search', input: '{"q":1}', providerExecuted: true }, { type: 'tool-result', toolCallId: 'h1', toolName: 'search', result: { found: [1, 0.5] } }],
  [{ type: 'tool-call', toolCallId: 'h2', toolName: 'search', input: '{}', providerExecuted: true, dynamic: true, providerMetadata: metadata }, { type: 'tool-result', toolCallId: 'h2', toolName: 'search', result: 'no', isError: true, dynamic: true, providerMetadata: metadata }],
  [{ type: 'tool-call', toolCallId: 'h3', toolName: 'search', input: '', providerExecuted: true, dynamic: true }],
];
const usages = [usage, { inputTokens: {}, outputTokens: {} }, { inputTokens: { total: 10, noCache: 4, cacheRead: 5, cacheWrite: 1 }, outputTokens: { total: 7, text: 3, reasoning: 4 }, raw: { any: [1] } },
  { inputTokens: { total: 1.5, noCache: 1.5 }, outputTokens: { total: 0.25 } }, { inputTokens: { total: null, noCache: null, cacheRead: null, cacheWrite: null }, outputTokens: { total: null, text: null, reasoning: null } }, { inputTokens: { total: 3 }, outputTokens: {} }];

function answerRows(count) {
  const { pick, chance, some } = randoms(91), few = list => some(3, () => pick(list)), rows = [];
  const tools = { work: { description: 'Work', schema: { type: 'object', properties: {} }, output: 'ok' } };
  for (let i = 0; i < count; i++) {
    const content = [...few(parts), ...(chance(0.4) ? pick(hosted) : []), ...few(parts)], local = chance(0.3);
    if (local) content.push({ type: 'tool-call', toolCallId: 'c1', toolName: 'work', input: pick(['{}', '{"x":1}', '']), ...(chance(0.4) && { providerMetadata: metadata }) });
    rows.push({ settings: { ...(chance(0.6) && { include: all }) }, ...(local && { order: ['work'], tools, stopWhen: [{ steps: 2 }] }), prompt: pick([{ prompt: 'Hi' }, { messages: [{ role: 'user', content: 'Hi' }] }]),
      replies: [answer(content, { usage: pick(usages), finishReason: { unified: pick(['stop', 'length', 'content-filter', 'tool-calls', 'error', 'other']), ...(chance(0.6) && { raw: 'r' }) },
        warnings: pick([undefined, [], [{ type: 'unsupported', feature: 'seed', details: 'no' }, { type: 'compatibility', feature: 'f' }, { type: 'other', message: 'm' }]]), ...(chance(0.4) && { providerMetadata: metadata }), ...(chance(0.3) && { extra: 1, request: { body: 'theirs' }, response: { id: 'theirs' } }) }), done] });
  }
  return rows;
}

const text = value => ({ type: 'text', text: value }), options = { openai: { detail: 'low' }, gateway: { order: ['openai'] } };
const files = [
  { type: 'image', image: 'AAEC', mediaType: 'image/png' }, { type: 'image', image: 'https://a.test/x.png' }, { type: 'image', image: 'data:image/png;base64,AAEC', providerOptions: options }, { type: 'file', data: 'JVBERi0=', mediaType: 'application/pdf', filename: 'a.pdf' },
  { type: 'file', data: 'https://a.test/a.pdf', mediaType: 'application/pdf' }, { type: 'file', data: 'http://a.test/a.mp3', mediaType: 'audio/mpeg', providerOptions: options }, { type: 'file', data: { type: 'text', text: 'Note' }, mediaType: 'text/plain' },
  { type: 'file', data: { type: 'reference', reference: { openai: 'file-1', anthropic: 'f2' } }, mediaType: 'application/pdf' }, { type: 'file', data: 'AAEC', mediaType: 'image/*' }, { type: 'file', data: 'AAEC', mediaType: 'application/x-any' },
];
const outputs = [{ type: 'text', value: 'ok' }, { type: 'json', value: { a: [1] } }, { type: 'json', value: null }, { type: 'error-text', value: 'bad' }, { type: 'error-json', value: { e: 1 } }, { type: 'execution-denied', reason: 'no' }, { type: 'text', value: 'x', providerOptions: options },
  { type: 'content', value: [text('part'), { type: 'file', data: { type: 'data', data: 'AAEC' }, mediaType: 'image/png' }, { type: 'file', data: { type: 'url', url: 'https://a.test/x.pdf' }, mediaType: 'application/pdf', filename: 'x.pdf' }] }];

function promptRows(count) {
  const { pick, chance, some } = randoms(17), few = list => some(3, () => pick(list)), rows = [], extra = () => chance(0.3) ? { providerOptions: options } : {};
  for (let i = 0; i < count; i++) {
    const messages = [];
    for (let turn = 0; turn < pick([1, 2, 3]); turn++) {
      const user = [...few(files), { ...text(pick(['Look', ''])), ...extra() }, ...few(files)];
      messages.push({ role: 'user', content: chance(0.3) ? 'Hi' : user, ...extra() });
      if (chance(0.7)) {
        const id = `t${turn}`, hostedCall = chance(0.3);
        const content = [...(chance(0.4) ? [{ type: 'reasoning', text: pick(['Hm', '']), ...extra() }] : []), ...(chance(0.6) ? [{ ...text(pick(['So', ''])), ...extra() }] : []),
          ...(chance(0.2) ? [{ type: 'file', data: 'AAEC', mediaType: 'image/png', ...extra() }] : []), ...(chance(0.2) ? [{ type: 'reasoning-file', data: 'AAEC', mediaType: 'image/png' }] : []), ...(chance(0.2) ? [{ type: 'custom', kind: 'openai.compaction', ...extra() }] : []),
          ...(hostedCall ? [{ type: 'tool-call', toolCallId: `h${turn}`, toolName: 'search', input: { q: 1 }, providerExecuted: true, ...extra() }, { type: 'tool-result', toolCallId: `h${turn}`, toolName: 'search', output: pick(outputs), ...extra() }] : []),
          { type: 'tool-call', toolCallId: id, toolName: 'work', input: pick([{}, { x: [1, 'a'] }]), ...extra() }];
        messages.push({ role: 'assistant', content, ...extra() }, { role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: 'work', output: pick(outputs), ...extra() }], ...extra() });
      }
    }
    if (messages.at(-1).role !== 'user' && chance(0.5)) messages.push({ role: 'user', content: 'Go on' });
    rows.push({ prompt: { messages }, settings: { include: all, ...(chance(0.3) && { instructions: { role: 'system', content: 'Be kind.', providerOptions: options } }), ...(chance(0.4) && { providerOptions: { ...options, anthropic: { thinking: { type: 'enabled', budgetTokens: 2000 } } } }) }, replies: [done] });
  }
  return rows;
}

/** The files that a reply gives by an address, with every end that a download can have. */
export const fileAddresses = { 'https://a.test/a.png': 'PNG', 'https://a.test/b.txt': 'Hi é😀', 'https://a.test/empty': '', 'https://a.test/none': null,
  'https://a.test/refused': { fail: { name: 'AI_DownloadError', message: 'No' } }, 'https://a.test/broken': { fail: { name: 'Error', message: 'Broken pipe' } }, 'https://a.test/stopped': { fail: { name: 'AbortError', message: 'Stopped' } } };
const addressed = (url, rest) => ({ type: 'file', mediaType: 'image/png', data: { type: 'url', url }, ...rest });
const call = { type: 'tool-call', toolCallId: 'c1', toolName: 'work', input: '{}' };
const work = { order: ['work'], tools: { work: { description: 'Work', schema: { type: 'object', properties: {} }, output: 'ok', hooks: true } }, stopWhen: [{ steps: 2 }] };

export function fileRows(reply) {
  const rows = [], add = (content, rest) => rows.push({ files: fileAddresses, ...rest, settings: { maxRetries: 2, ...rest?.settings }, replies: [reply(content), done, done] });
  for (const url of [...Object.keys(fileAddresses), 'https://a.test/unknown', 'not an address', '', 'HTTPS://A.test/a b.png'])
    for (const type of ['file', 'reasoning-file']) {
      const file = addressed(url, { type });
      add([file]); add([{ type: 'text', text: 'One' }, { ...file, providerMetadata: metadata }, { type: 'text', text: 'Two' }]);
      add([{ type: 'reasoning', text: 'Hm' }, file, call, { type: 'text', text: 'Two' }], work);
      add([call, file], { ...work, settings: { toolChoice: 'none' } }); add([file, { type: 'text', text: 'Two' }], { ...work, settings: { toolChoice: 'required' } });
      add([{ type: 'text', text: '{"a":1}' }, file], { output: { kind: 'json' } });
    }
  // The files come one after the other, and the first failure ends the call.
  const urls = Object.keys(fileAddresses);
  for (const a of urls) for (const b of urls) add([addressed(a), { type: 'text', text: 'One' }, addressed(b), { type: 'file', mediaType: 'text/plain', data: { type: 'data', data: 'SGk=' } }, addressed(a, { type: 'reasoning-file' })]);
  return rows;
}

export async function testGatewayModel(compare) {
  // An aborted download ends an agent of Blood with its own error for a stop, so only the stream cases compare it.
  const files = fileRows(content => answer(content)).filter(row => !JSON.stringify(row.replies).includes('a.test/stopped'));
  for (const rows of [files, failureRows(), settingRows(), loginRows(), answerRows(500), promptRows(500)]) {
    const cases = rows.map(row => JSON.stringify({ ...base, ...row, settings: { ...base.settings, ...row.settings } }));
    for (let i = 0; i < cases.length; i += 200) await compare('text-run', cases.slice(i, i + 200), input => gatewayRun(input));
  }
}
