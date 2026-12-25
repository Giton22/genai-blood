// Text and thinking of Chat Completions, compatible, Responses and Google models with text middleware, structured output and stream transforms.
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { blockCall, callView, kinds, layers, texts, tool, upper, word, wrapped } from './claude-blocks.mjs';
import { streamRun, sse } from './stream-run.mjs';
import { made, transformView } from './stream-transform.mjs';
import { randoms } from './core-audit.mjs';
import { names } from './text-result.mjs';

const split = (text, size) => { const chars = [...text], out = []; for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join('')); return out; };
const link = 'https://a.test', image = { mimeType: 'image/png', data: 'AAEC' };

/** Each writer makes the frames of a reply: `blocks` in their order, then the end. */
const writers = {
  chat({ id, blocks, ends, reason, compatible }) {
    const head = { id, created: 1700000000, model: 'gpt-answer' }, row = (delta, end = null) => ({ ...head, choices: [{ index: 0, delta, finish_reason: end }] });
    const body = blocks.flatMap(({ kind, pieces, cited, refused, call }) => kind === 'thought' ? compatible ? pieces.map(text => row({ reasoning_content: text })) : []
      : kind === 'tool' ? pieces.map((text, n) => row({ tool_calls: [{ index: call, ...(!n && { id: `c${call}`, type: 'function' }), function: { ...(!n && { name: 'work' }), arguments: text } }] }))
      : [...pieces.map(text => row(refused ? { refusal: text } : { content: text })), ...(cited && !compatible ? [row({ annotations: [{ type: 'url_citation', url_citation: { start_index: 0, end_index: 1, url: link, title: 'T' } }] })] : [])]);
    return [row({ role: 'assistant', content: '' }), ...body, ...(ends ? [row({}, reason)] : [])];
  },
  compatible: reply => writers.chat({ ...reply, compatible: true }),
  responses({ id, blocks, ends }) {
    const head = { id, created_at: 1700000000, model: 'gpt-answer' };
    const body = blocks.flatMap(({ kind, pieces, cited, refused, closed, call, phase, secret }, output_index) => {
      const at = { item_id: `i${output_index}`, output_index }, frame = (type, item) => ({ type: `response.output_item.${type}`, output_index, item });
      const done = item => closed === false ? [] : [frame('done', item)];
      if (kind === 'thought') {
        const item = { type: 'reasoning', id: at.item_id, ...(secret && { encrypted_content: 'enc' }) }, summary = pieces.length ? [pieces, ['More']].slice(0, secret ? 2 : 1) : [];
        return [frame('added', { ...item, summary: [] }), ...summary.flatMap((list, summary_index) => [{ type: 'response.reasoning_summary_part.added', ...at, summary_index }, ...list.map(delta => ({ type: 'response.reasoning_summary_text.delta', ...at, summary_index, delta })), { type: 'response.reasoning_summary_part.done', ...at, summary_index }]), ...done({ ...item, summary: summary.map(list => ({ type: 'summary_text', text: list.join('') })) })];
      }
      if (kind === 'tool') {
        const item = { type: 'function_call', id: at.item_id, call_id: `c${call}`, name: 'work' };
        return [frame('added', { ...item, arguments: '', status: 'in_progress' }), ...pieces.map(delta => ({ type: 'response.function_call_arguments.delta', ...at, delta })), frame('done', { ...item, arguments: pieces.join(''), status: 'completed' })];
      }
      const annotation = { type: 'url_citation', start_index: 0, end_index: 1, url: link, title: 'T' }, item = { type: 'message', id: at.item_id, role: 'assistant', status: 'completed', ...(phase && { phase }) };
      return [frame('added', { ...item, content: [] }), ...pieces.map(delta => ({ type: refused ? 'response.refusal.delta' : 'response.output_text.delta', ...at, content_index: 0, delta })), ...(cited ? [{ type: 'response.output_text.annotation.added', ...at, content_index: 0, annotation_index: 0, annotation }] : []),
        ...done({ ...item, content: [refused ? { type: 'refusal', refusal: pieces.join('') } : { type: 'output_text', text: pieces.join(''), annotations: cited ? [annotation] : [] }] })];
    });
    return [{ type: 'response.created', response: head }, ...body, ...(ends ? [{ type: 'response.completed', response: { ...head, usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } } }] : [])];
  },
  google({ id, blocks, ends }) {
    const head = { responseId: id, modelVersion: 'gemini-answer' }, row = (parts, more) => ({ ...head, candidates: [{ content: { role: 'model', parts }, ...more }] });
    const body = blocks.flatMap(({ kind, pieces, signed, call }) => {
      if (kind === 'tool') return [[{ functionCall: { id: `c${call}`, name: 'work', args: { x: 1 } }, thoughtSignature: 'sig' }]];
      if (kind === 'file') return [[{ inlineData: image }]];
      const thought = kind === 'thought' && { thought: true };
      return [...pieces.map((text, n) => [{ text, ...thought, ...(signed === n && { thoughtSignature: `s${n}` }) }]), ...(signed === -1 ? [[{ text: '', ...thought, thoughtSignature: 'last' }]] : [])];
    });
    return [...body.map(parts => row(parts)), ...(ends ? [{ ...head, candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2, totalTokenCount: 3 } }] : [])];
  },
};
const failures = { chat: { error: { message: 'busy', type: 'server_error', code: 503 } }, responses: { type: 'error', sequence_number: 1, code: 'server_error', message: 'busy', param: null }, google: { error: { code: 503, status: 'UNAVAILABLE', message: 'busy' } } };

function reply({ pick, chance }, provider, at, tools, breaks, middleware, cuts) {
  const some = list => split(pick(list), pick([1, 2, 5, 100]));
  const blocks = Array.from({ length: pick([0, 1, 1, 2, 3, 4]) }, () => {
    if (chance(0.3)) return { kind: 'thought', pieces: some(['Let me see', 'Hm', '']), signed: pick([undefined, undefined, 0, -1]), closed: !chance(0.06), secret: chance(0.4) };
    if (provider === 'google' && chance(0.12)) return { kind: 'file' };
    return { kind: 'text', pieces: some(texts), cited: chance(0.15), refused: chance(0.05), closed: !chance(0.06), signed: pick([undefined, undefined, undefined, 0, -1]), phase: pick([undefined, undefined, 'commentary', 'final_answer']) };
  });
  // A tool input can also come before text.
  if (tools) for (let call = 0; call < pick([1, 1, 2]); call++) blocks.splice(chance(0.7) ? blocks.length : Math.floor(blocks.length / 2), 0, { kind: 'tool', call, pieces: ['{"x"', ':1}'] });
  const compatible = provider === 'compatible';
  // Thinking that never closes and the thinking of this provider have the same ID, and onLanguageModelCallEnd of the SDK joins the two.
  if (compatible && middleware.includes('reason') && blocks.some(({ pieces }) => pieces.join('').includes('never closed'))) for (const block of blocks) if (block.kind === 'thought') block.pieces = [];
  // The SDK sends the error about the missing end of a compatible reply together with the end of the model call. onLanguageModelCallEnd overtakes it without middleware, and before a retry.
  const rows = writers[provider]({ id: `r${at}`, blocks, ends: breaks || (compatible && !cuts) || !chance(0.08), reason: tools ? 'tool_calls' : 'stop' });
  if (breaks) return { body: sse([...rows.slice(0, Math.ceil((rows.length - 1) * pick([0.3, 0.6, 1]))), failures[provider] ?? failures.chat]) };
  return { body: `${sse(rows)}${['chat', 'compatible'].includes(provider) ? 'data: [DONE]\n\n' : ''}` };
}

export function providerRows(count, seed) {
  const tools = randoms(seed), { pick, chance } = tools;
  return Array.from({ length: count }, (_, at) => {
    const provider = Object.keys(writers)[at % 4], middleware = chance(0.9) ? pick(layers) : [], output = !middleware.length || chance(0.4) ? pick(kinds) : undefined, steps = chance(0.4) ? 2 : 1, retries = chance(0.15);
    return { provider, paced: true, middleware, ...(output && { output, partials: output.kind === 'array' ? 'elements' : true }), ...(chance(0.2) && { transforms: pick([word, upper]) }),
      order: ['work'], tools: { work: tool }, prompt: { prompt: 'Hi' }, settings: { maxRetries: 0, ...(retries && chance(0.7) && { streamRetries: 1 }), toolChoice: 'auto' }, stopWhen: [{ steps: 3 }],
      replies: [...(retries ? [reply(tools, provider, 9, chance(0.3), true, middleware)] : []), ...Array.from({ length: steps }, (_, at) => reply(tools, provider, at, at + 1 < steps, false, middleware, middleware.length && (!retries || at === 0)))] };
  });
}

const connect = { chat: fetch => createOpenAI({ apiKey: 'synthetic', fetch }).chat(names.chat), responses: fetch => createOpenAI({ apiKey: 'synthetic', fetch }).responses(names.responses),
  google: fetch => createGoogle({ apiKey: 'synthetic', fetch })(names.google), compatible: fetch => createOpenAICompatible({ name: 'test', baseURL: 'https://api.test/v1', apiKey: 'synthetic', fetch })('demo') };
export const providerCall = text => blockCall(text, connect[JSON.parse(text).provider]);

export async function testProviderBlocks(compare, count = 1600, seed = 53) {
  const rows = providerRows(count, seed).map(row => JSON.stringify(row)), run = text => streamRun(text, made, wrapped);
  for (let i = 0; i < rows.length; i += 200) {
    await compare('stream-run', rows.slice(i, i + 200), run, transformView);
    await compare('claude-call', rows.slice(i, i + 200).filter(text => !JSON.parse(text).transforms && JSON.parse(text).middleware.length && JSON.parse(text).replies.length === 1), providerCall, callView);
  }
}
