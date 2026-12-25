import assert from 'node:assert/strict';
import * as ai from 'ai';
import { fillText, provided } from './provider-jobs.mjs';
import { batchOutput, batchToolSet } from './service-gaps.mjs';

// The provider of the SDK makes new IDs with this function.
const known = { generateId: () => 'token' };

// The SDK downloads a file whose address the provider cannot read. No case may do that here.
async function offline(run) {
  const { fetch } = globalThis;
  let used = false;
  globalThis.fetch = async url => { used = true; throw new Error(`download of ${url}`); };
  try { return await run(); } finally { globalThis.fetch = fetch; assert(!used, 'no case downloads a file'); }
}

// A file of 2 GB is too much for a comparison, so the limit moves to a small file.
// The SDK reads the size first for its limit, where the difference is added, and then for the header.
async function fileLimit(limit, run) {
  if (limit === undefined) return run();
  const { Blob } = globalThis;
  let reads = 0;
  globalThis.Blob = class extends Blob { get size() { return reads++ ? super.size : super.size + 2 * 1024 ** 3 - limit; } };
  try { return await run(); } finally { globalThis.Blob = Blob; assert(reads > 0, 'the SDK checks the size'); }
}

export const providerStartReference = input => fileLimit(input.payload.googleFileBytes, () => offline(() => provided(input, async (api, settings) => {
  const { requests, webhookUrl, trusted, providerOptions, output } = input.payload;
  try {
    return await ai.experimental_startBatch({ ...settings, provider: api, providerOptions, webhookUrl, output: output && batchOutput(output),
      requests: requests.map(({ tools, ...request }) => ({ ...request, ...(request.fill && { prompt: fillText(request.fill) }), ...(trusted && { allowSystemInMessages: true }), ...(tools !== undefined && { tools: batchToolSet(tools) }) })) });
  } catch (error) {
    // The SDK keeps the requests with the tools of the fixture.
    if (error.parameter === 'requests' && Array.isArray(error.value)) error.value = requests;
    throw error;
  }
}, known)));

// Found by the size of the request that the SDK sends.
const FITS = 19_999_576;
// The size of the file of three requests, one of them with 20 million letters.
const SIZE = 20_000_296;
const models = { openai: 'gpt-5', anthropic: 'claude-sonnet-4-5', google: 'gemini-2.5-flash', xai: 'grok-4' };
// Models with other rules for the call settings.
const others = { openai: ['gpt-4.1-mini'], anthropic: ['claude-opus-4-8', 'claude-3-haiku-20240307'], google: ['gemini-2.0-flash', 'gemini-3-pro-preview'], xai: ['grok-3', 'grok-4.5'] };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const failures = { openai: { error: { message: 'bad', type: 't', param: null, code: 'c' } }, anthropic: { type: 'error', error: { type: 't', message: 'bad' } },
  google: { error: { code: 400, message: 'bad', status: 'INVALID_ARGUMENT' } }, xai: { error: { message: 'bad', type: 't', code: 5 } } };
const stored = { openai: { id: 'file-1' }, xai: { id: 'file-1' } };
const created = {
  openai: { id: 'batch_1', status: 'validating', created_at: 1767225600, output_file_id: 'o', request_counts: { total: 1, completed: 0, failed: 0 } },
  anthropic: { id: 'msgbatch_1', type: 'message_batch', processing_status: 'in_progress', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z',
    request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 } },
  google: { name: 'batches/abc', metadata: { state: 'BATCH_STATE_PENDING', createTime: '2026-01-01T00:00:00Z' } },
  xai: { batch_id: 'b1', create_time: '2026-01-01T00:00:00Z' },
};
const good = vendor => stored[vendor] ? [stored[vendor], created[vendor]] : [created[vendor]];
const asReply = reply => typeof reply === 'string' ? { status: 200, body: reply } : reply.body === undefined ? { status: 200, body: JSON.stringify(reply) } : reply;

export function providerStartCases() {
  const cases = [];
  const add = (vendor, payload, replies = good(vendor), fields = {}) => cases.push({ kind: 'gateway', vendor, operation: 'start', payload, replies: replies.map(asReply), ...fields });
  const vendorsOf = Object.keys(models);
  const schema = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'], additionalProperties: false };
  const tool = { description: 'Adds', inputSchema: schema };
  const user = content => ({ role: 'user', content });
  const call = { type: 'tool-call', toolCallId: 'c', toolName: 't', input: { a: 1 } };
  const answered = output => ({ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 't', output }] });

  for (const vendor of vendorsOf) {
    const model = models[vendor];
    const row = { type: 'text', id: 'r', model, prompt: 'Hi é😀' };
    const { prompt: _prompt, ...bare } = row;
    const start = (...rows) => add(vendor, { requests: rows.map((fields, index) => ({ ...row, id: `r${index}`, ...fields })) });

    // Prompts, instructions and trust.
    for (const fields of [{ prompt: 'a' }, { prompt: '' }, { prompt: 'a', system: 'S' }, { prompt: 'a', instructions: 'I', system: 'S' }, { prompt: 'a', instructions: [{ role: 'system', content: 'x' }, { role: 'system', content: 'y' }] },
      { messages: [user('b')] }, { prompt: [user('p'), { role: 'assistant', content: 'q' }, user('r')] }, { prompt: 'a', messages: [user('b')] }, { messages: [] }, { messages: [{ role: 'system', content: 's' }, user('b')] },
      { messages: [user([{ type: 'text', text: 'x' }, { type: 'image', image: png }])] }, { messages: [user([{ type: 'image', image: vendor === 'google' ? 'https://generativelanguage.googleapis.com/v1beta/files/abc' : 'https://files.example.test/a.png' }])] },
      { messages: [user([{ type: 'file', data: 'JVBERi0xLjQK', mediaType: 'application/pdf', filename: 'a.pdf' }])] },
      { messages: [user([{ type: 'file', data: { type: 'reference', reference: { [vendor]: 'f1' } }, mediaType: 'application/pdf' }])] },
      { messages: [user([{ type: 'file', data: { type: 'reference', reference: { other: 'f1' } }, mediaType: 'application/pdf' }])] },
      ...[{ type: 'json', value: { b: 2 } }, { type: 'text', value: 'x' }, { type: 'error-text', value: 'x' }, { type: 'error-json', value: [1] }, { type: 'execution-denied' }, { type: 'execution-denied', reason: 'no' },
        { type: 'content', value: [{ type: 'text', text: 'x' }, { type: 'file-data', data: png, mediaType: 'image/png' }] }].map(output =>
        ({ messages: [user('a'), { role: 'assistant', content: [{ type: 'text', text: 'b' }, call] }, answered(output), user('c')], tools: { t: tool } }))]) {
      for (const trusted of [false, true]) add(vendor, { requests: [{ ...bare, ...fields }], trusted });
    }

    // Call settings and the checks of their numbers.
    for (const fields of [{ maxOutputTokens: 500, temperature: 0.5 }, { topP: 0.9 }, { topK: 3 }, { presencePenalty: 0.1, frequencyPenalty: -0.1 }, { seed: 4 }, { stopSequences: ['x'] },
      ...['provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(reasoning => ({ reasoning })),
      { maxOutputTokens: 0 }, { maxOutputTokens: 1.5 }, { seed: 1.5 }, { temperature: 0.25, topP: 0.5 }, { stopSequences: [] }, { stopSequences: [''] },
      { temperature: 0, topP: 1, topK: 40, seed: 0 }, { presencePenalty: 0, frequencyPenalty: 2 }, { temperature: 1e-7, topP: 0.1 }]) start(fields);
    // The types refuse null, but JSON requests can have it. The SDK sends most of them.
    const unset = ['maxOutputTokens', 'temperature', 'topP', 'topK', 'presencePenalty', 'frequencyPenalty', 'seed', 'stopSequences', 'reasoning', 'providerOptions', 'toolChoice', 'tools', 'toolOrder'];
    for (const name of unset) start({ [name]: null }, { [name]: null, temperature: 0.5, reasoning: 'low' });
    for (const other of others[vendor]) {
      for (const name of unset) start({ model: other, [name]: null });
      for (const fields of [{ stopSequences: [] }, { temperature: 0, topP: 1 }, { presencePenalty: 0, frequencyPenalty: 1 }]) start({ model: other, ...fields });
    }

    // Tools, their choice and order.
    for (const tools of [{ t: tool }, { t: { ...tool, strict: true } }, { t: { inputSchema: schema, strict: false } }, { b: tool, a: tool }, {}]) {
      for (const toolChoice of [undefined, 'auto', 'none', 'required', { type: 'tool', toolName: 't' }]) start({ tools, toolChoice });
    }
    start({ tools: { a: tool, c: tool, b: tool }, toolOrder: ['c'] });
    start({ tools: { t: tool } }, { tools: { t: { ...tool, description: 'Other' } } });
    start({ tools: { x: { type: 'provider', id: 'other.tool', args: {}, inputSchema: schema } } });

    // Several requests, models, request types and IDs.
    start({}, { prompt: 'b' }, { prompt: 'c', maxOutputTokens: 5 });
    start({}, { model: `${model}-mini` });
    for (const type of ['image', 'audio', undefined, 5]) { start({ type }); start({}, { type }); start({ type, model: 'm/two' }, {}); }
    add(vendor, { requests: [] });
    for (const ids of [[''], ['a', 'a'], ['a b'], ['x'.repeat(64)], ['x'.repeat(65)], ['é'], ['a_B-9'], ['a.b'], ['a "q"']]) start(...ids.map(id => ({ id })));

    // Formats of the answers.
    for (const output of [{ kind: 'text' }, { kind: 'json' }, { kind: 'json', name: 'N', description: 'D' }, { kind: 'object', schema }, { kind: 'object', schema, name: 'N', description: 'D' }, { kind: 'array', schema }, { kind: 'choice', options: ['x', 'y'] }]) {
      add(vendor, { requests: [row, { ...row, id: 's', tools: { t: tool } }], output });
    }

    // The webhook, and settings of the service and the call.
    for (const webhookUrl of ['https://hooks.example.test/a', '', null]) add(vendor, { requests: [row, { ...row, id: 's', stopSequences: ['x'], topK: 2 }], webhookUrl });
    add(vendor, { requests: [row] }, good(vendor), { baseURL: 'https://proxy.example.test/v9/', headers: ['X-Team: demo', 'Authorization: Bearer second', 'x-api-key: second', 'x-goog-api-key: second', 'anthropic-version: 1', 'Anthropic-Beta: provider'],
      callHeaders: ['x-team: call', 'X-Other: 1', ...(stored[vendor] ? [] : ['content-type: text/plain'])] });
    add(vendor, { requests: [row] }, good(vendor), { callHeaders: ['anthropic-beta: mine'] });

    // A start is sent once. Every reply can fail or be unreadable.
    const busy = { status: 503, body: JSON.stringify(failures[vendor]), headers: { 'retry-after': '1' } };
    const steps = good(vendor);
    steps.forEach((_, index) => {
      const at = reply => add(vendor, { requests: [row] }, [...steps.slice(0, index), reply, ...steps.slice(index)]);
      at(busy);
      at({ status: 0, body: '' });
      for (const body of ['', '{', 'null', '[]', '{}', '"x"', '{"id":5}', '{"__proto__":{"a":1}}']) at({ status: 200, body });
      for (const error of [failures[vendor], failures.openai, failures.google, { error: 'plain' }, { code: 'c1', error: 'plain' }, 'x']) for (const status of [400, 429]) at({ status, body: JSON.stringify(error) });
      at({ status: 404, body: '<html>' });
    });
    add(vendor, { requests: [row] }, steps, { abort: 'request' });
  }

  // OpenAI and xAI upload the requests as a file. Their options set how long the files stay.
  const row = vendor => ({ type: 'text', id: 'r', model: models[vendor], prompt: 'Hi' });
  for (const vendor of ['openai', 'xai']) {
    for (const own of [{}, null, 5, 'x', [], ...['inputFileExpiresAfter', 'outputFileExpiresAfter'].flatMap(name => [3600, 2592000, 3599, 2592001, 3600.5, 5.5, '3600', null].map(value => ({ [name]: value }))),
      { inputFileExpiresAfter: 7200, outputFileExpiresAfter: 9000, extra: 1 }]) add(vendor, { requests: [row(vendor)], providerOptions: { [vendor]: own, other: { a: 1 } } });
    for (const file of [{ id: 'f 1', expires_at: 1767225600 }, { id: 'f', expires_at: 1767225600.5 }, { id: 'f', expires_at: null }, { id: 'f', expires_at: 'x' }, { id: 'f', bytes: 'x' }, { id: 'f', bytes: 1, created_at: 2, filename: 'n', purpose: 'batch', status: 's', object: 'file', extra: 1 }]) {
      add(vendor, { requests: [row(vendor)] }, [file, created[vendor]]);
    }
  }
  add('openai', { requests: [row('openai')] }, [stored.openai, { ...created.openai, output_file_id: undefined, errors: { data: [{ message: 'm', code: 'c' }] } }]);
  for (const id of ['openai.code_interpreter', 'openai.custom', 'openai.file_search', 'openai.web_search', 'openai.web_search_preview', 'openai.image_generation', 'openai.mcp', 'openai.local_shell']) {
    const args = { 'openai.custom': { name: 'write', description: 'd' }, 'openai.file_search': { vectorStoreIds: ['v'] }, 'openai.mcp': { serverLabel: 'l', serverUrl: 'https://mcp.example.test' } }[id] ?? {};
    add('openai', { requests: [{ ...row('openai'), tools: { [id.slice(7)]: { type: 'provider', id, args, inputSchema: {} }, t: tool }, topK: 1 }], webhookUrl: 'https://a.example.test' });
  }
  for (const own of [{ store: false }, { reasoningEffort: 'low', textVerbosity: 'low' }, { store: 'x' }, { metadata: { a: 'b' }, serviceTier: 'flex' }]) add('openai', { requests: [{ ...row('openai'), providerOptions: { openai: own } }] });

  // Claude: betas of the batch and of the requests, and what a batch cannot do.
  const claude = (fields, payload = {}) => add('anthropic', { requests: [{ ...row('anthropic'), ...fields }], ...payload });
  for (const anthropicBeta of [[], ['b1'], ['b1', 'b2', 'b1'], 'b1', [5], null]) {
    claude({}, { providerOptions: { anthropic: { anthropicBeta } } });
    claude({ providerOptions: { anthropic: { anthropicBeta } } });
    claude({ tools: { code_execution: { type: 'provider', id: 'anthropic.code_execution_20250825', args: {}, inputSchema: {} } } }, { providerOptions: { anthropic: { anthropicBeta } } });
  }
  add('anthropic', { requests: [row('anthropic')], providerOptions: { anthropic: { anthropicBeta: ['b1'] } } }, undefined, { callHeaders: ['anthropic-beta: mine'], headers: ['anthropic-beta: own'] });
  for (const own of [{ speed: 'fast' }, { speed: 'standard' }, { fallbacks: [{ model: 'claude-haiku-4-5' }] }, { fallbacks: [{ model: 'claude-haiku-4-5', speed: 'fast' }] }, { thread: { type: 'new' } }, { thread: { id: 't' } }, { thinking: { type: 'enabled', budgetTokens: 2000 } },
    { cacheControl: { type: 'ephemeral' } }, { structuredOutputMode: 'jsonTool' }, { structuredOutputMode: 'outputFormat' }, { effort: 'low' }]) {
    claude({ providerOptions: { anthropic: own }, model: 'claude-opus-4-6' });
    claude({ providerOptions: { anthropic: own } }, { output: { kind: 'object', schema } });
  }
  claude({ model: 'claude-3-haiku-20240307' }, { output: { kind: 'object', schema } });
  for (const [name, id] of [['web_search', 'anthropic.web_search_20250305'], ['search', 'anthropic.web_search_20250305'], ['bash', 'anthropic.bash_20250124'], ['sh', 'anthropic.bash_20250124'], ['x', 'anthropic.unknown'], ['memory', 'anthropic.memory_20250818']]) {
    claude({ tools: { [name]: { type: 'provider', id, args: {}, inputSchema: {} }, t: tool } });
  }

  // Gemini: schemas are refused, and image requests ask for an image.
  for (const structuredOutputs of [true, false]) for (const output of [{ kind: 'json' }, { kind: 'object', schema }]) {
    add('google', { requests: [{ ...row('google'), providerOptions: { google: { structuredOutputs } } }], output });
  }
  add('google', { requests: [{ ...row('google'), model: 'tunedModels/mine' }] });
  add('google', { requests: [{ ...row('google'), tools: { google_search: { type: 'provider', id: 'google.google_search', args: {}, inputSchema: {} } } }] });
  const images = [{ prompt: 'a cat' }, { prompt: { text: 'edit', images: [png] } }, { prompt: { images: [png, 'https://files.example.test/a.png'] } }, { prompt: { text: 'edit', images: [`data:image/webp;base64,${png}`], mask: png } }, { prompt: '' },
    { n: 1 }, { n: 2 }, { n: null }, { size: '1x1' }, { aspectRatio: '16:9' }, { aspectRatio: '7:5' }, { seed: 5 }, { size: '1x1', seed: 5, aspectRatio: '1:1', n: 1 }];
  const options = {
    google: [{}, { imageConfig: { imageSize: '2K' } }, { imageConfig: { imageSize: '2K', aspectRatio: '1:1' } }, { imageConfig: { imageSize: 'x' } }, { responseModalities: ['TEXT'] }, { responseModalities: ['X'] }, { googleSearch: {} }, { googleSearch: { searchTypes: { webSearch: {} }, x: 1 } },
      { googleSearch: 5 }, { safetySettings: [{ category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' }] }, { thinkingConfig: { includeThoughts: true } }],
    xai: [{}, { aspect_ratio: '2:1', output_format: 'png', sync_mode: true, resolution: '1k', quality: 'low', user: 'u' }, { responseFormat: 'url' }, { responseFormat: 'b64_json' }, { storageOptions: { filename: 'a' } }, { storageOptions: { filename: '' } },
      { storageOptions: { filename: 'a', expiresAfter: 3600, publicUrl: { expiresAfter: 3599 } } }, { storageOptions: { filename: 'a', publicUrl: true } }, { resolution: '4k' }, { quality: 5 }, { user: null }],
  };
  for (const [vendor, model] of [['google', 'gemini-2.5-flash-image'], ['xai', 'grok-imagine-image']]) {
    const image = { type: 'image', id: 'i', model, prompt: 'a cat' };
    for (const fields of images) add(vendor, { requests: [{ ...image, ...fields }] });
    for (const own of options[vendor]) for (const aspectRatio of [undefined, '3:4']) add(vendor, { requests: [{ ...image, aspectRatio, providerOptions: { [vendor]: own } }] });
    add(vendor, { requests: [image, { ...image, id: 't', type: 'text' }] });
    add(vendor, { requests: [image, { ...image, id: 'j', prompt: { images: [] } }] });
  }

  // Requests of 20 MB or more go to Google as a file, in two steps.
  const long = (fill, replies, payload = {}) => add('google', { requests: [{ type: 'text', id: 'a', model: models.google, prompt: 'Hi' }, { type: 'text', id: 'é', model: models.google, fill }, { type: 'text', id: 'c', model: models.google, prompt: 'Ho' }], ...payload }, replies);
  const opened = { status: 200, body: '', headers: { 'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=u1' } };
  const busy = { status: 503, body: JSON.stringify(failures.google) };
  const kept = { file: { name: 'files/in', expirationTime: '2026-01-03T00:00:00Z' } };
  // The first of these lengths is the last that fits in the request.
  long(FITS, [created.google]);
  long(FITS + 1, [opened, kept, created.google]);
  const over = 20_000_000;
  long(over, [opened, { file: { name: 'files/in', expirationTime: null } }, created.google], { webhookUrl: 'https://hooks.example.test/a' });
  for (const missing of [1, 0, -1]) long(over, [opened, kept, created.google], { googleFileBytes: SIZE - missing });
  long(over, [busy]);
  long(over, [{ status: 200, body: '{}' }]);
  long(over, [opened, busy]);
  long(over, [opened, { file: { name: 5 } }]);
  long(over, [opened, kept, busy]);
  add('google', { requests: [{ type: 'text', id: 'a', model: models.google, fill: over }, { type: 'image', id: 'i', model: models.google, prompt: 'a cat' }] }, [opened, kept, created.google]);

  // Grok: every model rule for the reasoning level, the tools and the options.
  const grok = (fields, payload = {}) => add('xai', { requests: [{ ...row('xai'), ...fields }], ...payload });
  for (const model of ['grok-4.7', 'grok-4.6', 'grok-4.5', 'grok-4.20-reasoning', 'grok-4.20-non-reasoning', 'grok-4.20-0309-reasoning', 'grok-4.20-multi-agent', 'grok-4-1', 'grok-4-1-fast-reasoning', 'grok-4', 'grok-4-fast', 'grok-3-mini', 'grok-3', 'grok-4.3', 'grok-latest', 'grok-4.8', 'grok-4.55', 'grok-4.9-x', 'grok-5', 'grok-5-mini', 'grok-12.1', 'grok-50x', 'grok-05', 'other']) {
    for (const reasoning of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'odd']) grok({ model, reasoning });
  }
  for (const own of [{ reasoningEffort: 'low' }, { reasoningEffort: 'max' }, { reasoningSummary: 'auto' }, { logprobs: true }, { logprobs: false }, { topLogprobs: 0 }, { topLogprobs: 9 }, { minP: 0.1 }, { minP: 2 }, { maxTurns: 3 }, { maxTurns: 1.5 }, { parallelToolCalls: false }, { promptCacheKey: 'k', safetyIdentifier: 's', serviceTier: 'priority', user: 'u' },
    { store: false }, { store: true }, { store: false, include: ['file_search_call.results'] }, { include: [] }, { include: null }, { include: ['x'] }, { previousResponseId: 'p' }, 5, { extra: 1 }]) grok({ providerOptions: { xai: own }, reasoning: 'high' });
  const hosted = { web_search: [{}, { allowedDomains: ['a'], excludedDomains: ['b'], enableImageSearch: true, enableImageUnderstanding: false }, { allowedDomains: ['1', '2', '3', '4', '5', '6'] }], x_search: [{}, { allowedXHandles: ['a'], excludedXHandles: ['b'], fromDate: '2026-01-01', toDate: '2026-01-02', enableImageUnderstanding: true, enableVideoUnderstanding: true }],
    code_execution: [{}], view_image: [{}], view_x_video: [{}], image_generation: [{}, { action: 'edit' }], file_search: [{ vectorStoreIds: ['v'], maxNumResults: 4 }], mcp: [{ serverUrl: 'https://mcp.example.test', serverLabel: 'l', serverDescription: 'd', allowedTools: ['a'], headers: { a: 'b' }, authorization: 'x' }, { serverUrl: 'https://mcp.example.test' }], unknown: [{}] };
  for (const [name, list] of Object.entries(hosted)) for (const args of list) for (const toolChoice of [undefined, { type: 'tool', toolName: name }, { type: 'tool', toolName: 't' }, 'required']) {
    grok({ tools: { [name]: { type: 'provider', id: `xai.${name}`, args, inputSchema: {} }, t: tool }, toolChoice, reasoning: 'max' });
  }
  for (const content of [[{ type: 'file', data: 'https://files.example.test/a.pdf', mediaType: 'application/pdf' }], [{ type: 'file', data: { type: 'text', text: 'x' }, mediaType: 'text/plain' }], [{ type: 'image', image: png, providerOptions: { xai: { imageDetail: 'low' } } }],
    [{ type: 'image', image: png, providerOptions: { xai: { imageDetail: 'odd' } } }], [{ type: 'file', data: png, mediaType: 'image/*' }], [{ type: 'file', data: 'aGk=', mediaType: 'image/*' }], [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]]) grok({ prompt: undefined, messages: [user(content)] });
  for (const content of [[{ type: 'reasoning', text: 'r' }, { type: 'text', text: 'b' }], [{ type: 'reasoning', text: 'r', providerOptions: { xai: { itemId: 'i' } } }], [{ type: 'reasoning', text: '', providerOptions: { xai: { reasoningEncryptedContent: 'e' } } }],
    [{ type: 'reasoning', text: 'r', providerOptions: { xai: { itemId: 'i', reasoningEncryptedContent: 'e' } } }], [{ type: 'text', text: 'b', providerOptions: { xai: { itemId: 'i' } } }], [{ type: 'file', data: png, mediaType: 'image/png' }],
    [{ ...call, providerExecuted: true }, { type: 'tool-result', toolCallId: 'c', toolName: 't', output: { type: 'text', value: 'x' } }]]) grok({ prompt: undefined, messages: [user('a'), { role: 'assistant', content }, user('c')] });
  grok({ prompt: undefined, messages: [user('a'), { role: 'assistant', content: [{ ...call, providerOptions: { xai: { itemId: 'i' } } }] }, answered({ type: 'content', value: [{ type: 'text', text: 'x' }, { type: 'image-url', url: 'https://files.example.test/a.png' }, { type: 'file-data', data: 'aGk=', mediaType: 'text/plain' }] })], tools: { t: tool } });
  return cases;
}
