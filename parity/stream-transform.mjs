// experimental_transform of streamText runs: what the application reads, its callbacks, the steps, the results and the next requests.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import { streamRows, streamRun, streamView, streamed, sse, testStreamAborts } from './stream-run.mjs';
import { answers } from './text-result.mjs';
import { randoms } from './core-audit.mjs';

/**
 * A transform written as data. A rule names its parts, and optionally the step, the call, a text in the part or which of the matching parts.
 * It can change the part, drop it, hold it until the step or the stream ends, add parts around it and stop the run.
 */
const ruled = ({ rules, end = [] }) => ({ stopStream }) => {
  let step = 0;
  const seen = {}, held = { step: [], end: [] };
  return new TransformStream({
    transform(part, out) {
      if (part.type === 'start-step') step++;
      if (part.type === 'finish-step') for (const next of held.step.splice(0)) out.enqueue(next);
      const at = rules.findIndex(({ on, in: only, id, has }) => on.includes(part.type) && (only === undefined || only === step) && (id === undefined || id === part.toolCallId) && (has === undefined || (part.text ?? '').includes(has)));
      let rule = rules[at];
      if (rule?.nth !== undefined) { seen[at] = (seen[at] ?? 0) + 1; if (seen[at] !== rule.nth) rule = undefined; }
      if (rule?.stop) stopStream();
      for (const next of rule?.before ?? []) out.enqueue(next);
      const next = rule ? Object.fromEntries(Object.entries({ ...part, ...rule.set, ...(rule.upper && { text: part.text.replace(/[a-z]/g, letter => letter.toUpperCase()) }) }).filter(([key]) => !rule.unset?.includes(key))) : part;
      if (rule?.hold) held[rule.hold].push(next); else if (!rule?.drop) out.enqueue(next);
      for (const next of rule?.after ?? []) out.enqueue(next);
    },
    flush(out) { for (const next of [...held.step, ...held.end, ...end]) out.enqueue(next); },
  });
};
export const made = (list = [], note) => list.map(entry => entry.smooth ? ai.smoothStream({ chunking: entry.smooth, delayInMs: entry.ms, _internal: { delay: async ms => { if (ms !== null) note('pause', ms); } } }) : ruled(entry));
export const transformRun = text => streamRun(text, made);

const on = (names, change) => ({ on: [names].flat(), ...change }), one = (...rule) => [{ rules: [on(...rule)] }];
const block = (kind, id, text, providerMetadata) => [{ type: `${kind}-start`, id }, { type: `${kind}-delta`, id, text }, { type: `${kind}-end`, id, ...(providerMetadata && { providerMetadata }) }];
const meta = { anthropic: { signature: 'other', cacheControl: { type: 'ephemeral' } }, google: { thoughtSignature: 'b3RoZXI=' }, openai: { itemId: 'it_9', reasoningEncryptedContent: 'enc' }, test: { n: 1 } };
const usage = n => ({ inputTokens: n, inputTokenDetails: { noCacheTokens: n }, outputTokens: n + 1, outputTokenDetails: { textTokens: n }, totalTokens: 99, raw: { own: n } });
const call = { type: 'tool-call', toolCallId: 'x1', toolName: 'work', input: { x: 3 } }, result = { ...call, type: 'tool-result', output: { found: 1 } };
const ending = finishReason => [{ type: 'finish-step', finishReason, rawFinishReason: 'own', usage: usage(4), performance: {}, response: { id: 'own', modelId: 'own', timestamp: '2026-01-01T00:00:00.000Z' } }, { type: 'finish', finishReason, rawFinishReason: 'own', totalUsage: usage(5) }];
const picked = { base64: 'b3RoZXI=', mediaType: 'image/webp' };

/** Changes of every kind of part. */
export const changes = [
  one('text-delta', { upper: true }), one(['text-delta', 'reasoning-delta'], { upper: true }), one('text-start', { drop: true }), one(['text-start', 'text-delta', 'text-end'], { drop: true }), one(['reasoning-start', 'reasoning-delta', 'reasoning-end'], { drop: true }),
  one('text-delta', { set: { text: '' } }), one('text-delta', { set: { providerMetadata: meta } }), one('text-delta', { set: { providerMetadata: meta }, nth: 1 }), one(['text-end', 'reasoning-end', 'tool-call', 'file'], { set: { providerMetadata: meta } }), one(['text-start', 'text-delta', 'text-end', 'reasoning-start', 'reasoning-delta', 'reasoning-end', 'tool-call', 'tool-result', 'source', 'file'], { unset: ['providerMetadata'] }),
  one('start-step', { after: block('text', 'first', 'Note. ') }), one('finish-step', { before: block('text', 'last', ' End.', meta) }), one('finish-step', { before: block('reasoning', 'why', 'Because.', meta) }), one('text-start', { before: [{ type: 'text-start', id: 'a' }, { type: 'text-delta', id: 'a', text: 'A' }], after: [{ type: 'text-delta', id: 'a', text: 'B' }, { type: 'text-end', id: 'a' }] }),
  one('text-delta', { hold: 'step' }), one('text-delta', { hold: 'end' }), one('text-end', { hold: 'end' }), one('source', { drop: true }), one('source', { hold: 'step' }), one('file', { set: { file: picked } }), one('file', { drop: true }),
  one('tool-call', { set: { input: { x: 9 } } }), one('tool-call', { set: { title: 'New', toolMetadata: { a: 1 } } }), one('tool-call', { set: { toolName: 'other' } }), one(['tool-call', 'tool-result', 'tool-error'], { set: { toolName: 'other' } }), one(['tool-input-start', 'tool-input-delta', 'tool-input-end'], { drop: true }),
  one('tool-result', { set: { output: 'none' } }), one('tool-result', { set: { output: { seen: 2 } } }), one('tool-result', { set: { output: null } }), one('tool-result', { hold: 'step' }), one('tool-result', { drop: true }), one('tool-call', { drop: true }), one(['tool-call', 'tool-result', 'tool-error'], { drop: true }), one('tool-result', { set: { type: 'tool-error', error: 'no' }, unset: ['output'] }), one('tool-error', { set: { type: 'tool-result', output: 'fine' }, unset: ['error'] }), one('tool-error', { set: { error: 'other' } }),
  one('finish-step', { in: 1, before: [call, result] }), one('finish-step', { in: 1, before: [{ type: 'source', sourceType: 'url', id: 's1', url: 'https://example.invalid/' }, { type: 'file', file: picked }] }),
  ...['stop', 'length', 'tool-calls', 'error', 'other'].map(finishReason => one('finish-step', { set: { finishReason, rawFinishReason: 'own' } })), one('finish-step', { unset: ['rawFinishReason', 'providerMetadata'] }), one('finish-step', { set: { usage: usage(7), providerMetadata: { test: { n: 2 } }, response: { id: 'own', modelId: 'own', timestamp: '2026-01-01T00:00:00.000Z' } } }),
  one('finish', { set: { finishReason: 'length', rawFinishReason: 'own', totalUsage: usage(9), stoppedBy: 'approval' } }), one('finish', { drop: true }), one('finish', { unset: ['rawFinishReason', 'stoppedBy'] }), one('start-step', { set: { warnings: [{ type: 'other', message: 'own' }] } }), one('start-step', { set: { request: { body: 'own' } } }), one('start', { drop: true }), one('start-step', { drop: true }), one('start-step', { in: 2, drop: true }),
  one('finish-step', { before: [{ type: 'error', error: { name: 'Error', message: 'own', why: 'own' } }] }), one('text-delta', { nth: 1, after: [{ type: 'own', value: 1 }] }), [{ rules: [], end: [{ type: 'own', value: 2 }] }], [{ rules: [], end: block('text', 'end', 'After.') }],
];
// Between two steps the time decides which callbacks see such a part.
const lately = one('finish-step', { in: 2, after: block('text', 'late', 'Late.') });
export const several = [
  [{ smooth: 'word' }], [{ smooth: 'word', ms: null }], [{ smooth: 'line', ms: 5 }], [{ smooth: 'word', ms: 7 }, ...changes[0]], [...changes[0], { smooth: 'word', ms: 7 }], [...changes[7], { smooth: 'word', ms: 3 }],
  [...changes[10], ...changes[0]], [...changes[0], ...changes[10]], [...one('text-delta', { hold: 'end' }), ...changes[1]], [...one('tool-result', { set: { output: 'one' } }), ...one('tool-result', { after: [{ type: 'own' }] }), ...changes[0]], [{ smooth: 'word', ms: 1 }, { smooth: 'line', ms: 2 }],
];
/** Ways to end the run. */
export const stops = [
  one('text-delta', { nth: 1, stop: true }), one('text-delta', { nth: 2, stop: true, drop: true }), one('text-delta', { nth: 2, stop: true, after: ending('stop') }), one('text-delta', { nth: 1, stop: true, drop: true, after: ending('length') }), one('text-delta', { nth: 2, stop: true, after: [{ type: 'text-end', id: '0' }, ending('stop')[0]] }), one('text-end', { nth: 1, stop: true, after: ending('stop') }),
  one('text-delta', { in: 2, nth: 1, stop: true, after: ending('stop') }), one('text-delta', { in: 2, nth: 1, stop: true }), one('start-step', { in: 2, stop: true }), one('tool-result', { nth: 1, stop: true }), one('tool-result', { nth: 1, stop: true, after: ending('stop') }),
  [...one('text-delta', { nth: 2, stop: true, after: ending('stop') }), ...changes[0]], [{ smooth: 'word', ms: 2 }, ...one('text-delta', { nth: 2, stop: true, after: ending('stop') })], [{ rules: [on('text-delta', { nth: 2, stop: true })], end: ending('other') }], [...one('text-delta', { hold: 'end' }), ...one('text-end', { stop: true })],
];

const providers = ['chat', 'compatible', 'responses', 'anthropic', 'google'], wired = provider => provider === 'compatible' ? 'chat' : provider;
const tool = output => ({ description: 'Works', schema: { type: 'object', properties: {} }, output });
const base = { order: ['work', 'other', 'fail'], tools: { work: tool({ a: 1 }), other: tool('ok'), fail: { ...tool(null), broken: 'broken' } }, prompt: { prompt: 'Hi' }, settings: { maxRetries: 0, toolChoice: 'auto', include: { requestMessages: true } }, stopWhen: [{ steps: 4 }] };
const reply = (provider, answer, pieces = 3) => ({ body: streamed(JSON.stringify(answers[wired(provider)]({ usage: [3, 5, 0, 0], ...answer })), wired(provider), pieces) });
const use = (provider, name = 'work', more) => reply(provider, { id: 'r0', text: 'I will look', thought: 'Let me see', calls: [{ id: 'c1', name, args: '{"x":1}' }], ...more });
const last = provider => reply(provider, { id: 'r1', text: 'All is done now', thought: 'Fine', links: ['https://a.test'], file: true });

export function changeCases() {
  const cases = [];
  for (const provider of providers) for (const transforms of [...changes, lately, ...several]) {
    const touches = JSON.stringify(transforms), run = { ...base, provider, transforms };
    cases.push({ ...run, replies: [use(provider), last(provider), last(provider), last(provider)] });
    if (/tool-|finish/.test(touches)) cases.push({ ...run, replies: [use(provider, 'fail'), last(provider), last(provider), last(provider)] }, { ...run, replies: [use(provider, 'work', { calls: ['c1', 'c2'].map((id, n) => ({ id, name: ['work', 'other'][n], args: '{}' })) }), last(provider), last(provider), last(provider)] });
  }
  return cases;
}

const failures = { chat: { error: { message: 'Busy', type: 'fatal', code: 400 } }, responses: { type: 'error', sequence_number: 1, code: 'invalid_request_error', message: 'Busy', param: null }, anthropic: { type: 'error', error: { type: 'invalid_request_error', message: 'Busy' } }, google: { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Busy' } } };
/** A reply that breaks off with an error after its first `count` events. */
const broken = (provider, count, answer) => { const rows = streamed(JSON.stringify(answers[wired(provider)]({ id: 'r9', text: 'This one is lost', usage: [1, 1, 0, 0], ...answer })), wired(provider), 4).split('\n\n').slice(0, count); return { body: `${rows.join('\n\n')}\n\n${sse([failures[wired(provider)]])}` }; };

function retryCases() {
  const cases = [], kept = [changes[0], changes[7], changes[10], changes[14], changes[15], several[0], several[8], one('text-delta', { nth: 3, set: { text: 'third' } }), [{ rules: [], end: block('text', 'end', 'After.') }], one('error', { drop: true }), one('error', { after: [{ type: 'own' }] })];
  for (const provider of providers) for (const transforms of kept) for (const count of [3, 5]) {
    const run = { ...base, provider, transforms };
    for (const [streamRetries, replies] of [[1, [broken(provider, count), last(provider)]], [1, [use(provider), broken(provider, count), last(provider)]], [2, [broken(provider, count), broken(provider, count), use(provider), last(provider)]], [0, [use(provider), broken(provider, count)]], [undefined, [broken(provider, count)]]])
      cases.push({ ...run, replies, settings: { ...run.settings, ...(streamRetries !== undefined && { streamRetries }) } });
  }
  return cases;
}

export function stopCases() {
  const cases = [];
  // The SDK reads a little ahead, so a stop near the end of a reply can still report the end of its model call. More text follows here.
  const text = 'Many more words follow after the place where the run stops. '.repeat(4), long = provider => reply(provider, { id: 'r1', text, thought: 'Fine' }, 60);
  for (const provider of providers) for (const transforms of stops) for (const replies of [[long(provider)], [use(provider), long(provider), long(provider)]]) {
    if ((replies.length > 1 && provider !== 'google') || !/"text-end"\],"(nth|stop)/.test(JSON.stringify(transforms))) cases.push({ ...base, provider, transforms, replies });
  }
  return cases;
}

const texts = { json: ['{"a":1,"b":[1,2]}', 'not json'], object: ['{"a":1}', '{"a":"x"}'], choice: ['{"result":"yes"}'], array: ['{"elements":["a","b","c"]}'], text: ['Some plain text'] };
function outputCases() {
  const cases = [], kinds = { json: {}, text: {}, choice: { options: ['yes', 'no'] }, array: {}, object: { schema: { type: 'object', properties: { a: { type: 'number' } } } } };
  const own = [changes[0], changes[2], changes[7], changes[10], changes[14], several[0], one('text-delta', { nth: 1, before: [{ type: 'text-delta', id: '0', text: ' ' }] }), one('finish-step', { before: block('text', 'last', 'End') }), one(['text-start', 'text-delta', 'text-end'], { set: { id: 'own' } }),
    [{ rules: [on('text-start', { after: [{ type: 'text-delta', id: 'k', text: '{"elements":["z"' }], before: [{ type: 'text-start', id: 'k' }] }), on('text-end', { after: [{ type: 'text-delta', id: 'k', text: ',"y"]}' }, { type: 'text-end', id: 'k' }] })] }]];
  for (const provider of providers) for (const [kind, fields] of Object.entries(kinds)) for (const text of texts[kind]) for (const transforms of own) for (const steps of [1, 2]) {
    const answer = reply(provider, { id: 'r1', text }, 5);
    cases.push({ ...base, provider, transforms, output: { kind, ...fields }, partials: kind === 'array' ? 'elements' : true, replies: steps === 1 ? [answer] : [use(provider, 'work', { text }), answer] });
  }
  return cases;
}

/** The random runs of streamText's comparison, each with one or two transforms. */
export function mixedCases(count, seed) {
  const { pick, chance } = randoms(seed);
  return streamRows(count, seed).map(text => ({ ...JSON.parse(text), transforms: [...pick([...changes, ...several]), ...(chance(0.4) ? pick(changes) : [])] }));
}

/** The SDK reads the partial outputs, the elements and the pauses one list after the other. Blood tells them as they happen. */
export function transformView(trace) {
  const view = streamView(trace), kinds = ['partial', 'element', 'pause'];
  for (const kind of kinds) view[kind] = view.other.filter(([name]) => name === kind);
  view.other = view.other.filter(([name]) => !kinds.includes(name));
  return view;
}

export async function testStreamTransforms(compare, count = 800, seed = 91) {
  for (const cases of [changeCases(), retryCases(), stopCases(), outputCases(), mixedCases(count, seed)]) {
    const rows = cases.map(entry => JSON.stringify(entry));
    assert(rows.length);
    for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), transformRun, transformView);
  }
}

/** An abort of a run with transforms. Its abort part goes through them, and then they end. */
export async function testTransformAborts(compare, count = 800, seed = 113) {
  await testStreamAborts(compare, count, seed, mixedCases(count, seed).map(entry => JSON.stringify(entry)), transformRun, transformView);
}
