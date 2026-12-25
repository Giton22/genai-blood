// Streams of a Gateway model as the SDK's V4 parts: every part with the fields that it can have, blocks that overlap, errors and broken ends.
import { randoms } from './core-audit.mjs';
import { failureRows, fileRows, gatewayRun, loginRows } from './gateway-model.mjs';
import { sse, streamRun, streamView } from './stream-run.mjs';
import { changes, several, stops, transformRun, transformView } from './stream-transform.mjs';

const base = { provider: 'gateway', prompt: { prompt: 'Hi' }, stopWhen: [], settings: { maxRetries: 0, toolChoice: 'auto' } };
const usage = { inputTokens: { total: 3, noCache: 3 }, outputTokens: { total: 2, text: 2 } };
const end = rest => ({ type: 'finish', finishReason: { unified: 'stop', raw: 'end' }, usage, ...rest });
const metadata = { openai: { itemId: 'i1' }, gateway: { cost: '0.5' } }, signed = { anthropic: { signature: 's' } };
const text = (id, ...deltas) => [{ type: 'text-start', id }, ...deltas.map(delta => ({ type: 'text-delta', id, delta })), { type: 'text-end', id }];
const done = { body: sse([...text('0', 'Done'), end()]) };
const row = (parts, rest = {}) => JSON.stringify({ ...base, replies: [{ body: typeof parts === 'string' ? parts : sse(parts) }, done, done], ...rest, settings: { ...base.settings, ...rest.settings } });

/** An error of the stream alone, after text and before a finish, and with a retry. */
function errorRows() {
  const errors = ['busy', null, 7, {}, { message: 7 }, { message: 'Overloaded' }, { message: ' internal server error ' }, { message: 'm', type: 'rate_limit_error', code: 429 }, { message: 'm', code: '503', type: 7 }, { message: 'm', statusCode: 400, status: 500 },
    { message: 'm', status_code: 408 }, { message: 'm', code: 'c', isRetryable: true }, { message: 'm', is_retryable: false, status: 500 }, { type: 'outer', code: 'o', error: { message: 'inner', type: 'overloaded_error' } }, { error: { message: 'inner', status: '529' }, statusCode: 404 },
    { response: { error: { message: 'deep', code: 'x' } }, error: { message: 'inner' } }, { error: { message: 7 }, message: 'top' }, { error: 'text', message: 'top' }, { statusCode: 600, message: 'm' }, { name: 'AI_APICallError', message: 'm', statusCode: 500, isRetryable: true, responseHeaders: {} }];
  return errors.flatMap(error => [[], text('0', 'One'), [{ type: 'text-start', id: '0' }, { type: 'text-delta', id: '0', delta: 'One' }], [{ type: 'response-metadata', id: 'r' }], [{ type: 'stream-start', warnings: [] }]].flatMap(before => [
    ...[[], [end()], text('1', 'Two'), [...text('1', 'Two'), end()]].map(after => row([...before, { type: 'error', error }, ...after])),
    row([...before, { type: 'error', error }], { settings: { maxRetries: 2 } }), row([...before, { type: 'error', error }, end()], { recover: true, settings: { maxRetries: 0, streamRetries: 1 } }),
    row([...before, end(), { type: 'error', error }]), row([...before, end(), { type: 'error', error }], { settings: { maxRetries: 2 } })]));
}

/** Streams that end early, cannot be read or do not follow the order of their parts. */
function brokenRows() {
  const starts = [[], [{ type: 'stream-start', warnings: [{ type: 'other', message: 'm' }] }], [{ type: 'response-metadata', id: 'r', modelId: 'm', timestamp: '2020-01-01T00:00:00.000Z' }], text('0', 'One'), [{ type: 'text-start', id: '0' }], [{ type: 'text-start', id: '0' }, { type: 'text-delta', id: '0', delta: 'On' }],
    [{ type: 'reasoning-start', id: '0' }, { type: 'reasoning-delta', id: '0', delta: 'Hm' }], [{ type: 'custom', kind: 'a.b' }], [{ type: 'source', sourceType: 'url', id: 's', url: 'https://a.test' }], [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AAEC' } }]];
  const tails = ['', 'data: [DONE]\n\n', 'data: {"type":\n\n', 'data: busy\n\n', 'data: {"__proto__":{"a":1}}\n\n', ...[{ type: 'text-delta', id: 'x', delta: 'lost' }, { type: 'text-end', id: 'x' }, { type: 'reasoning-delta', id: 'x', delta: 'lost' }, { type: 'reasoning-end', id: 'x' }, { type: 'text-delta', id: 'x', delta: '' }].map(part => sse([part]))];
  return starts.flatMap(start => tails.flatMap(tail => [row(sse(start) + tail), row(sse(start) + tail + sse([...text('9', 'After'), end()])), row(sse([...start, end()]) + tail)]));
}

function partRows(count) {
  const { pick, chance, some } = randoms(29), rows = [], own = (value = metadata) => chance(0.3) ? { providerMetadata: value } : {};
  const tools = { work: { description: 'Work', title: 'Works', schema: { type: 'object', properties: {} }, output: 'ok', hooks: true } };
  const usages = [usage, { inputTokens: {}, outputTokens: {} }, { inputTokens: { total: 1.5 }, outputTokens: { total: null } }, { inputTokens: { total: 10, noCache: 4, cacheRead: 5, cacheWrite: 1 }, outputTokens: { total: 7, text: 3, reasoning: 4 }, raw: { any: [1] } }];
  for (let i = 0; i < count; i++) {
    let next = 0;
    const words = () => some(3, () => pick(['One ', 'Two ', '', 'é😀'])), local = chance(0.3), overlap = chance(0.4), raw = chance(0.2);
    const block = type => { const id = chance(0.1) ? 'same' : `b${next++}`, extra = type === 'text' ? metadata : signed;
      return [{ type: `${type}-start`, id, ...own(extra) }, ...words().map(delta => ({ type: `${type}-delta`, id, delta, ...own(extra) })), ...(chance(0.05) ? [] : [{ type: `${type}-end`, id, ...own(extra) }])]; };
    const input = (id, toolName, args, fields = {}) => chance(0.7) ? [{ type: 'tool-input-start', id, toolName, ...fields, ...own() }, ...some(2, () => pick([args, '', '{'])).map(delta => ({ type: 'tool-input-delta', id, delta })), { type: 'tool-input-end', id, ...own() }] : [];
    const hosted = () => { const id = `h${next++}`, fields = pick([{ providerExecuted: true, dynamic: true }, { providerExecuted: true }]), args = pick(['{"q":1}', '{}', '']);
      return [...input(id, 'search', args, fields), { type: 'tool-call', toolCallId: id, toolName: 'search', input: args, ...fields, ...own() },
        ...(chance(0.8) ? [...(chance(0.2) ? [{ type: 'tool-result', toolCallId: id, toolName: 'search', result: 'half', preliminary: true, ...(fields.dynamic && { dynamic: true }) }] : []), { type: 'tool-result', toolCallId: id, toolName: 'search', result: pick(['found', { a: [1] }, null]), ...(chance(0.2) && { isError: true }), ...(fields.dynamic && { dynamic: true }), ...own() }] : [])]; };
    const others = [() => block('text'), () => block('text'), () => block('reasoning'), () => block('reasoning'), () => [{ type: 'custom', kind: 'openai.compaction', ...own() }], () => [{ type: 'source', sourceType: 'url', id: `s${next++}`, url: 'https://a.test', ...own() }],
      () => [{ type: 'source', sourceType: 'document', id: 'd', mediaType: 'application/pdf', title: 'B' }], () => [{ type: pick(['file', 'reasoning-file']), mediaType: 'image/png', data: { type: 'data', data: 'AAEC' }, ...own() }], hosted];
    const queues = [...some(4, () => pick(others)()), ...(local ? [[...input('c1', 'work', '{"x":1}'), { type: 'tool-call', toolCallId: 'c1', toolName: 'work', input: pick(['{}', '{"x":1}', '']), ...own() }]] : [])];
    let parts = [];
    if (overlap) while (queues.some(queue => queue.length)) parts.push(pick(queues.filter(queue => queue.length)).shift()); else parts.push(...queues.flat());
    if (raw) parts.splice(Math.floor(parts.length / 2), 0, { type: 'raw', rawValue: { any: [i] } });
    const head = [...(chance(0.7) ? [{ type: 'stream-start', warnings: pick([[], [{ type: 'unsupported', feature: 'seed' }]]) }] : []), ...(chance(0.6) ? [{ type: 'response-metadata', ...pick([{ id: 'r1' }, { modelId: 'other' }, { id: 'r2', modelId: 'real', timestamp: '2020-01-01T00:00:00.000Z' }, {}]) }] : [])];
    rows.push(row([...head, ...parts, ...(chance(0.95) ? [end({ usage: pick(usages), finishReason: { unified: pick(['stop', 'length', 'content-filter', 'tool-calls', 'error', 'other']), ...(chance(0.6) && { raw: 'r' }) }, ...own() })] : [])],
      { ...(local && { order: ['work'], tools, stopWhen: [{ steps: 2 }] }), settings: { ...(chance(0.3) && { include: { requestBody: true, rawChunks: chance(0.7) } }) } }));
  }
  return rows;
}

// The transforms of a run over the parts of a Gateway model: two steps with a tool, blocks next to each other, provider data and a failed stream.
/** Files that come with an address, in every place of a stream. A stream waits for each of them. */
const addressRows = () => fileRows(content => ({ body: sse([{ type: 'stream-start', warnings: [] }, ...content.flatMap((part, i) =>
  part.type === 'text' ? text(String(i), part.text) : part.type === 'reasoning' ? [{ type: 'reasoning-start', id: String(i) }, { type: 'reasoning-delta', id: String(i), delta: part.text }, { type: 'reasoning-end', id: String(i) }] : [part]), end()]) }))
  .flatMap(row => [undefined, ...(row.tools ? [1] : [])].map(streamRetries => JSON.stringify({ ...base, ...row, settings: { ...base.settings, ...row.settings, streamRetries } })));

/** Every order of up to five starts, pieces and ends of one block. A start can repeat the ID of an open block, and a piece can have no block. */
function repeatedRows() {
  const orders = [[]], rows = [];
  for (let from = 0, size = 1; size <= 5; size++) { const to = orders.length; for (; from < to; from++) for (const edge of ['start', 'delta', 'end']) orders.push([...orders[from], edge]); }
  for (const type of ['text', 'reasoning']) for (const order of orders.slice(1)) {
    const parts = order.map((edge, i) => ({ type: `${type}-${edge}`, id: '0', ...(edge === 'delta' && { delta: `${i} ` }), ...(i % 2 && { providerMetadata: { x: { i } } }) }));
    rows.push(row([...parts, end()]));
    // The other block keeps the ID apart, and a failed attempt ends what is open.
    if (order.length < 5) rows.push(row([{ type: 'text-start', id: 'a' }, ...parts, { type: 'text-delta', id: 'a', delta: 'A' }, { type: 'text-end', id: 'a' }, end()]));
    if (order.length < 5) rows.push(row([...parts, { type: 'error', error: 'busy' }], { recover: true, settings: { streamRetries: 1 } }));
    // The error of a missing call shows the pieces under the IDs of the provider.
    if (order.length < 5) rows.push(row([...parts, end()], { order: ['work'], tools: { work: { description: 'Works', schema: { type: 'object', properties: {} }, output: null } }, settings: { toolChoice: 'required' } }));
  }
  return rows;
}

function transformRows() {
  const tools = { work: { description: 'Works', schema: { type: 'object', properties: {} }, output: { a: 1 } }, fail: { description: 'Fails', schema: { type: 'object', properties: {} }, output: null, broken: 'broken' } };
  const use = [{ type: 'stream-start', warnings: [] }, { type: 'reasoning-start', id: 'w' }, { type: 'reasoning-delta', id: 'w', delta: 'Let me see' }, { type: 'reasoning-end', id: 'w', providerMetadata: signed }, ...text('t', 'I will', ' look'),
    { type: 'tool-input-start', id: 'c1', toolName: 'work' }, { type: 'tool-input-delta', id: 'c1', delta: '{"x":1}' }, { type: 'tool-input-end', id: 'c1' }, { type: 'tool-call', toolCallId: 'c1', toolName: 'work', input: '{"x":1}', providerMetadata: metadata },
    end({ finishReason: { unified: 'tool-calls', raw: 'tools' } })];
  const last = [...text('a', 'All is ', 'done now'), { type: 'source', sourceType: 'url', id: 's', url: 'https://a.test' }, { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AAEC' } }, end({ providerMetadata: metadata })];
  const beside = [{ type: 'text-start', id: 'a' }, { type: 'text-delta', id: 'a', delta: 'One ' }, { type: 'reasoning-start', id: 'b' }, { type: 'text-start', id: 'c' }, { type: 'text-delta', id: 'c', delta: 'two ' }, { type: 'reasoning-delta', id: 'b', delta: 'Hm' },
    { type: 'text-delta', id: 'a', delta: 'three', providerMetadata: metadata }, { type: 'text-end', id: 'c' }, { type: 'reasoning-end', id: 'b' }, { type: 'text-end', id: 'a' }, end()];
  const long = [...text('a', ...Array.from({ length: 60 }, (_, i) => `word${i} `)), end()], answer = parts => ({ body: sse(parts) }), given = { ...base, order: ['work', 'fail'], tools, stopWhen: [{ steps: 2 }] };
  const rows = [];
  for (const transforms of [...changes, ...several]) rows.push({ ...given, transforms, replies: [answer(use), answer(last), done] }, { ...given, transforms, replies: [answer(beside), done] },
    { ...given, transforms, replies: [answer([...text('a', 'Lost'), { type: 'error', error: 'busy' }]), done, done] });
  for (const transforms of stops) if (!/"text-end"\],"(nth|stop)/.test(JSON.stringify(transforms))) rows.push({ ...given, transforms, replies: [answer(long), done] });
  return rows.map(entry => JSON.stringify(entry));
}

export async function testGatewayParts(compare) {
  const changed = transformRows();
  for (let i = 0; i < changed.length; i += 200) await compare('stream-run', changed.slice(i, i + 200), input => gatewayRun(input, transformRun), transformView);
  // The failures and logins of a buffered call. The answers after them are streams.
  const early = [...failureRows(), ...loginRows()].map(given => JSON.stringify({ ...base, ...given, settings: { ...base.settings, ...given.settings },
    replies: given.replies.map(reply => (reply.status ?? 200) === 200 ? done : reply) }));
  for (const rows of [addressRows(), repeatedRows(), early, errorRows(), brokenRows(), partRows(800)])
    for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), input => gatewayRun(input, streamRun), streamView);
}
