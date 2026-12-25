// Claude text and thinking blocks that are open at the same time, with text middleware, structured output and stream transforms.
import * as ai from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { outputFixture } from './output.mjs';
import { streamRun, sse } from './stream-run.mjs';
import { made, transformView } from './stream-transform.mjs';
import { randoms } from './core-audit.mjs';

const handlers = { reason: () => ai.extractReasoningMiddleware({ tagName: 'think' }), json: () => ai.extractJsonMiddleware(), custom: () => ai.extractJsonMiddleware({ transform: text => `[${text}]` }) };
/** Blood applies its list from the first entry on. The first middleware of the SDK is the outermost one. */
export const wrapped = (model, names) => names?.length ? ai.wrapLanguageModel({ model, middleware: names.map(name => handlers[name]()).toReversed() }) : model;

const begin = id => ({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: 'claude', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const finish = (reason, stopped = true) => [{ type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 2 } }, ...(stopped ? [{ type: 'message_stop' }] : [])];
const cite = { type: 'char_location', cited_text: 'q', document_index: 0, document_title: 'D', start_char_index: 0, end_char_index: 1 };
const change = (index, type, fields) => ({ type: 'content_block_delta', index, delta: { type, ...fields } });

/** The events of one block. `pieces` are its deltas. */
function frames(index, { kind, pieces, cited, closed = true, name = 'work' }) {
  const start = { text: { type: 'text', text: '' }, thinking: { type: 'thinking', thinking: '', signature: '' }, tool: { type: 'tool_use', id: `c${index}`, name, input: {} } }[kind];
  const deltas = pieces.map(piece => kind === 'text' ? change(index, 'text_delta', { text: piece }) : kind === 'thinking' ? change(index, 'thinking_delta', { thinking: piece }) : change(index, 'input_json_delta', { partial_json: piece }));
  return [{ type: 'content_block_start', index, content_block: start }, ...deltas, ...(kind === 'thinking' ? [change(index, 'signature_delta', { signature: `S${index}` })] : []), ...(cited ? [change(index, 'citations_delta', { citation: cite })] : []), ...(closed ? [{ type: 'content_block_stop', index }] : [])];
}

export const texts = ['{"a":1,"b":[1,2]}', '{"elements":["a","b","c"]}', '{"result":"yes"}', '```json\n{"a":1}\n```', '```\n{"elements":["x","y"]}\n```', '<think>why not</think>{"a":2}', '<think>first</think>Hello<think>second</think> there', 'Plain words here', '', '<thi', 'open <think>never closed', '```json\n<think>in</think>{"a":3}\n```', ' 🌍 ', '[1,2'];
export const kinds = [{ kind: 'json' }, { kind: 'object', schema: { type: 'object', properties: { a: { type: 'number' } } } }, { kind: 'array' }, { kind: 'choice', options: ['yes', 'no'] }, { kind: 'text' }];
// Claude answers a schema with many optional properties through a tool named json.
const wide = { kind: 'object', schema: { type: 'object', properties: Object.fromEntries('abcdefghijkl'.split('').map(key => [key, { type: 'number' }])) } };
export const layers = [['reason'], ['json'], ['reason', 'json'], ['json', 'reason'], ['custom'], ['reason', 'custom']];

function reply({ pick, chance, next }, at, tools, custom, answers, breaks) {
  const split = text => { const chars = [...text], size = pick([1, 2, 5, 100]), out = []; for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join('')); return out; };
  const blocks = Array.from({ length: pick([1, 2, 2, 3, 4]) }, () => chance(0.25) ? { kind: 'thinking', pieces: split(pick(['Let me see', 'Hm', ''])) } : { kind: 'text', pieces: split(pick(texts)), cited: chance(0.15), closed: !chance(0.06) });
  if (answers && chance(0.7)) blocks.splice(pick([0, 1, blocks.length]), 0, { kind: 'tool', name: 'json', pieces: split(pick(texts.slice(0, 3))) });
  if (tools) blocks.push({ kind: 'tool', pieces: ['{"x"', ':1}'] });
  // The custom middleware makes output of an empty text. If such a reply breaks off, the SDK ends the step with the reason "other".
  const silent = custom && chance(0.15);
  if (silent) for (const block of blocks) if (block.kind !== 'tool') block.pieces = [];
  const waiting = blocks.map((block, index) => frames(index, block)), rows = [];
  // Blocks start in order. Every event of an open block can come next.
  let open = 1;
  while (waiting.some(list => list.length)) {
    if (open < waiting.length && (waiting.slice(0, open).every(list => !list.length) || chance(0.3))) { rows.push(waiting[open].shift()); open++; continue; }
    const ready = waiting.slice(0, open).filter(list => list.length);
    if (ready.length) rows.push(ready[Math.floor(next() * ready.length)].shift());
  }
  // An error of the server while blocks are open.
  if (breaks) return { body: sse([begin(`b${at}`), ...rows.slice(0, Math.ceil(rows.length * pick([0.3, 0.6, 1]))), { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }]) };
  return { body: sse([begin(`r${at}`), ...rows, ...finish(tools ? 'tool_use' : 'end_turn', !chance(silent ? 0.6 : 0.05))]) };
}

export const tool = { description: 'Works', schema: { type: 'object', properties: {} }, output: { found: 1 } };
export const word = [{ smooth: 'word', ms: 1 }], upper = [{ rules: [{ on: ['text-delta'], upper: true }] }];

export function blockRows(count, seed) {
  const tools = randoms(seed), { pick, chance } = tools;
  return Array.from({ length: count }, () => {
    const middleware = chance(0.6) ? pick(layers) : [], output = !middleware.length || chance(0.5) ? pick([...kinds, wide]) : undefined, steps = chance(0.4) ? 2 : 1;
    const custom = middleware.includes('custom'), retries = chance(0.15), again = retries ? [reply(tools, 9, false, custom, output === wide, true)] : [];
    return { provider: 'anthropic', middleware, ...(output && { output, partials: output.kind === 'array' ? 'elements' : true }), ...(chance(0.2) && { transforms: pick([word, upper]) }),
      order: ['work'], tools: { work: tool }, prompt: { prompt: 'Hi' }, settings: { maxRetries: 0, ...(retries && chance(0.7) && { streamRetries: 1 }), toolChoice: 'auto' }, stopWhen: [{ steps: 3 }],
      replies: [...again, ...Array.from({ length: steps }, (_, at) => reply(tools, at, at + 1 < steps, custom, output === wide))] };
  });
}

/** One model call. Blood's events have no text IDs, so its text parts are compared as one stream. Its Generation keeps no empty text; the runs compare that. */
export async function blockCall(text, connect = fetch => createAnthropic({ apiKey: 'synthetic', fetch })('claude-opus-4-6')) {
  globalThis.AI_SDK_LOG_WARNINGS = false;
  const { middleware, output, replies: [{ body }] } = JSON.parse(text), log = ['call'];
  const model = wrapped(connect(async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })), middleware);
  const run = ai.streamText({ model, prompt: 'Hi', maxRetries: 0, ...(output && { output: outputFixture(output) }), onError() {} });
  for await (const part of run.fullStream) {
    if (part.type === 'text-delta' && part.text) log.push(['text', part.text]);
    if (part.type.startsWith('reasoning-')) log.push(['reasoning', [part.type, part.id, part.text ?? null]]);
  }
  if (output) for await (const value of run.partialOutputStream) log.push(['partial', value]);
  if (output?.kind === 'array') try { for await (const value of run.elementStream) log.push(['element', value]); } catch (error) { log.push(['element', error.name]); }
  try {
    const content = (await run.content).filter(part => (part.type === 'text' && (part.text || part.providerMetadata)) || part.type === 'reasoning').map(({ type, text }) => [type, text]);
    log.push(['result', { text: await run.text, reasoning: await run.reasoningText ?? null, content }]);
    if (output) log.push(['output', await run.output.then(value => value ?? null, error => ({ error: error.name }))]);
  } catch (error) { log.push(['failed', error.name]); }
  return JSON.parse(JSON.stringify(log));
}
/** The SDK reads its partial outputs and elements after the text. The runs above compare the request. A second block with the same ID gets a random one. */
export function callView(log) {
  const view = { stream: [], partial: [], element: [], result: [] };
  for (const entry of log.slice(1)) if (entry[0] !== 'post') view[['text', 'reasoning'].includes(entry[0]) ? 'stream' : entry[0] === 'partial' || entry[0] === 'element' ? entry[0] : 'result'].push(entry);
  const made = [];
  return JSON.parse(JSON.stringify(view, (_, value) => /^aitxt-[A-Za-z0-9]{24}$/.test(value) ? `made-${(made.includes(value) ? made : (made.push(value), made)).indexOf(value)}` : value));
}

export async function testClaudeBlocks(compare, count = 1200, seed = 47) {
  const rows = blockRows(count, seed).map(row => JSON.stringify(row)), run = text => streamRun(text, made, wrapped);
  for (let i = 0; i < rows.length; i += 200) {
    await compare('stream-run', rows.slice(i, i + 200), run, transformView);
    await compare('claude-call', rows.slice(i, i + 200).filter(text => !JSON.parse(text).transforms && JSON.parse(text).replies.length === 1), blockCall, callView);
  }
}
