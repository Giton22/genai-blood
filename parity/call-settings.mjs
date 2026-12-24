import * as ai from 'ai';
import { jsonSchema, tool } from 'ai';
import { fixtureModel, ids } from './provider-http.mjs';
import { buffered, claude, events, google, responses } from './replay-agent.mjs';
import { diagnostic, withRetryClock } from './retry.mjs';

const failure = error => ({ name: error.name, ...diagnostic(error) });
const lookupSchema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object',
  properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false };

// The provider's own suffix names the JS runtime, so it is cut.
function sentHeaders(init) {
  const headers = Object.fromEntries(new Headers(init.headers));
  headers['user-agent'] = headers['user-agent'].replace(/ ?ai-sdk-(?!agent)[^ ]*\/.*$/, '');
  if (!headers['user-agent']) delete headers['user-agent'];
  return headers;
}

/**
 * One text or agent call over scripted replies, taken in order. It traces the headers of every request, the requests of
 * `bodies` cases, tool runs, stream errors and finishes, and the steps or the thrown error.
 */
export async function callSettings(input) {
  return withRetryClock(1234, async () => {
    const trace = ['settings'];
    let sent = 0;
    const model = fixtureModel(input.provider, input.id, async (url, init) => {
      const reply = input.replies[sent++];
      if (!reply) throw new Error('unexpected request');
      trace.push(['post', input.bodies ? { headers: sentHeaders(init), body: JSON.parse(init.body) } : sentHeaders(init)]);
      return new Response(reply.body, reply);
    });
    const lookup = tool({ inputSchema: jsonSchema(lookupSchema, { validate: value => typeof value?.city === 'string'
      ? { success: true, value } : { success: false, error: new Error('no city') } }),
    ...(input.modelOutput ? { toModelOutput: () => input.modelOutput } : {}),
    execute: (_, { toolCallId }) => { trace.push(['execute', toolCallId]); return { weather: 'sunny' }; } });
    const tools = input.tools ? Object.fromEntries(input.tools.map(name => [name, lookup])) : undefined;
    const settings = { model, tools, toolChoice: input.toolChoice, headers: input.callHeaders, maxRetries: input.maxRetries, topK: input.topK, frequencyPenalty: input.frequencyPenalty,
      providerOptions: input.providerOptions, stopWhen: ai.stepCountIs(input.maxSteps ?? 1) };
    const prompt = input.messages ? { messages: input.messages } : { prompt: 'Hi' };
    const step = step => ({ warnings: step.warnings, text: step.text, finishReason: step.finishReason, usage: step.usage,
      calls: step.toolCalls.map(call => call.toolCallId), results: step.toolResults.map(result => result.toolCallId) });
    try {
      const agent = new ai.ToolLoopAgent({ ...settings, onError: () => {} });
      if (input.mode === 'text' || input.mode === 'text-plain') {
        trace.push(['steps', (await ai.generateText({ ...settings, ...prompt })).steps.map(step)]);
      } else if (input.mode === 'agent') {
        trace.push(['steps', (await agent.generate(prompt)).steps.map(step)]);
      } else if (input.mode === 'agent-ui') {
        for await (const chunk of await ai.createAgentUIStream({ agent, uiMessages: [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] })) {
          if (chunk.type === 'error' || chunk.type === 'finish') trace.push([chunk.type, chunk.errorText ?? chunk.finishReason]);
        }
      } else {
        const result = input.mode.startsWith('stream') ? ai.streamText({ ...settings, ...prompt, onError: () => {} }) : await agent.stream(prompt);
        for await (const part of result.fullStream) {
          if (input.mode === 'stream-plain') continue;
          if (part.type === 'error') trace.push(['stream-error', failure(part.error)]);
          if (part.type === 'tool-call') trace.push(['tool-call', part.toolCallId]);
          if (part.type === 'start-step') trace.push(['start-step', part.warnings]);
          if (part.type === 'finish-step' || part.type === 'finish') trace.push([part.type, part.finishReason]);
        }
        trace.push(['steps', (await result.steps).map(step)]);
      }
    } catch (error) {
      trace.push(['failed', failure(error)]);
    }
    return trace;
  });
}

const streamed = {
  chat: (blocks, reason) => chatFrames(blocks, reason),
  compatible: (blocks, reason) => chatFrames(blocks, reason),
  responses: blocks => events(responses(blocks.map(streamBlock))),
  anthropic: (blocks, stop) => events(claude(blocks.map(streamBlock), stop ? { stop } : {})),
  gemini: blocks => events(google(blocks.map(block => typeof block === 'string' ? { text: block }
    : { functionCall: { id: block.id, name: 'lookup', args: { city: 'Rome' } } }))),
};
const streamBlock = block => typeof block === 'string' ? block : { id: block.id, args: ['{"city":"Rome"}'] };

function chatFrames(blocks, reason) {
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const calls = blocks.filter(block => typeof block !== 'string');
  return events([...blocks.filter(block => typeof block === 'string').map(content => chunk({ content })),
    ...calls.map(({ id }, index) => chunk({ tool_calls: [{ index, id, type: 'function', function: { name: 'lookup', arguments: '{"city":"Rome"}' } }] })),
    { ...chunk({}, reason ?? (calls.length ? 'tool_calls' : 'stop')), usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }]);
}

const isStream = mode => mode.includes('stream') || mode === 'agent-ui';
const answer = (provider, mode, blocks, reason) => isStream(mode) ? streamed[provider](blocks, reason) : buffered(provider, blocks, reason);
const refusal = (status, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ type: 'error', error: { message: 'busy', type: 'test', code: 'test', param: null } }) });
const modes = ['text', 'text-plain', 'stream', 'stream-plain', 'agent', 'agent-stream', 'agent-ui'];

function headerCases() {
  const cases = [];
  const call = { id: 'a' };
  for (const [provider, id] of Object.entries(ids)) for (const mode of modes) {
    const add = extra => cases.push({ op: 'call-settings', provider, id, mode, replies: [answer(provider, mode, ['ok'])], ...extra });
    for (const callHeaders of [undefined, {}, { 'x-a': '1' }, { 'X-A': '  padded\t' }, { 'x-a': '1', 'X-A': '2' }, { 'User-Agent': 'mine/1' }, { 'user-agent': '' },
      { Authorization: 'Bearer own' }, { authorization: null }, { 'x-api-key': 'own' }, { 'x-goog-api-key': null }, { 'Content-Type': 'text/x' }, { 'x-a': null, 'x-b': '' }]) add({ callHeaders });
    const callHeaders = { 'X-Trace': 'job', 'user-agent': 'mine/1' };
    // Every retry and every step sends them again.
    for (const headers of [callHeaders, undefined]) {
      if (mode.endsWith('plain')) add({ callHeaders: headers, replies: [refusal(429), refusal(503), answer(provider, mode, ['ok'])] });
      else add({ callHeaders: headers, maxSteps: 3, tools: ['lookup'], replies: [refusal(429), answer(provider, mode, [call]), refusal(503), answer(provider, mode, ['ok'])] });
    }
    if (provider !== 'anthropic') continue;
    for (const anthropicBeta of [undefined, ['opt'], ['opt', 'user-a']]) for (const name of ['anthropic-beta', 'Anthropic-Beta']) {
      for (const value of ['user-a', ' User-A , user-b,,user-a', '']) add({ callHeaders: { [name]: value },
        ...(anthropicBeta ? { providerOptions: { anthropic: { anthropicBeta } } } : {}) });
    }
    // A thread asks its caller to pin the betas that the message content enables.
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'Read' },
      { type: 'file', mediaType: 'application/pdf', data: 'JVBERg==' }] }];
    if (mode !== 'agent-ui') for (const thread of [{ type: 'create' }, undefined]) for (const pinned of [undefined, { 'anthropic-beta': 'pdfs-2024-09-25' },
      { 'anthropic-beta': 'PDFS-2024-09-25,other' }, { 'Anthropic-Beta': 'pdfs-2024-09-25' }, { 'anthropic-beta': 'other' }]) {
      for (const anthropicBeta of [undefined, ['pdfs-2024-09-25']]) add({ messages, callHeaders: pinned, id: 'claude-opus-5',
        providerOptions: { anthropic: { ...(thread ? { thread } : {}), ...(anthropicBeta ? { anthropicBeta } : {}) } } });
    }
  }
  return cases;
}

const image = { type: 'image', image: 'iVBORw0KGgo=', mediaType: 'image/png' };
const png = { type: 'data', data: 'iVBORw0KGgo=' };
/** Older tool result content, one entry per deprecated type. */
const olderContent = [
  { type: 'file-data', data: 'JVBERg==', mediaType: 'application/pdf', filename: 'a.pdf' },
  { type: 'image-data', data: 'iVBORw0KGgo=', mediaType: 'image/png' },
  { type: 'file-url', url: 'https://example.test/a.pdf' },
  { type: 'file-url', url: 'https://example.test/a.pdf', mediaType: 'application/pdf' },
  { type: 'image-url', url: 'https://example.test/a.png' },
  { type: 'file-id', fileId: 'file-1' },
  { type: 'file-reference', providerReference: { openai: 'file-1', anthropic: 'file-1', google: 'file-1', compatible: 'file-1' } },
  { type: 'image-file-id', fileId: 'file-2' },
  { type: 'image-file-reference', providerReference: { openai: 'file-2', anthropic: 'file-2', google: 'file-2', compatible: 'file-2' } },
];

// Warnings of the prompt come before those of the provider in every step, and only if its messages have older content.
function warningCases() {
  const cases = [];
  const call = { id: 'a' };
  const content = (...value) => ({ type: 'content', value });
  const user = (...parts) => ({ role: 'user', content: parts });
  const asked = id => ({ role: 'assistant', content: [{ type: 'text', text: 'Looking' }, { type: 'tool-call', toolCallId: id, toolName: 'lookup', input: { city: 'Rome' } }] });
  const answered = (id, output) => ({ role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: 'lookup', output }] });
  const text = { type: 'text', text: 'Look' };
  for (const [provider, id] of Object.entries(ids)) for (const mode of modes) {
    if (mode === 'agent-ui') continue;
    const add = extra => cases.push({ op: 'call-settings', provider, id, mode, replies: [answer(provider, mode, ['ok'])], ...extra });
    const prompts = [
      [user(text, image)], [user(image), user(text), user(image, image)], [user(text, { type: 'file', data: png, mediaType: 'image/png' })],
      [user(text), asked('t'), answered('t', content(olderContent[1])), user(image)],
      [user(image), asked('t'), answered('t', content({ type: 'text', text: 'Seen' }, olderContent[0], olderContent[1]))],
      [user(text), asked('t'), answered('t', { type: 'text', value: 'plain' }), asked('u'), answered('u', content(olderContent[1])), { role: 'assistant', content: 'Fine' }, user(image)],
    ];
    for (const messages of prompts) for (const extra of [{}, { topK: 3, frequencyPenalty: 0.5 }]) add({ messages, ...extra });
    if (mode.endsWith('plain')) continue;
    // The next step reports the prompt again, then what the tool returned.
    const replies = [answer(provider, mode, [call]), answer(provider, mode, ['ok'])];
    for (const messages of [[user(text)], [user(image)]]) for (const extra of [{}, { topK: 3, frequencyPenalty: 0.5 }]) {
      for (const modelOutput of [undefined, content(olderContent[1]), content({ type: 'text', text: 'Seen' }, olderContent[0], olderContent[1])]) {
        add({ messages, modelOutput, maxSteps: 3, tools: ['lookup'], replies, ...extra });
      }
    }
    const approval = [user(image), { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 't', toolName: 'lookup', input: { city: 'Rome' } },
      { type: 'tool-approval-request', approvalId: 'p', toolCallId: 't' }] }, { role: 'tool', content: [{ type: 'tool-approval-response', approvalId: 'p', approved: true }] }];
    for (const modelOutput of [undefined, content(olderContent[1])]) add({ messages: approval, modelOutput, tools: ['lookup'], maxSteps: 2 });
  }
  // Each older type has its own wording. The Responses API takes them all.
  for (const mode of modes.filter(mode => mode !== 'agent-ui')) for (const item of olderContent) {
    cases.push({ op: 'call-settings', provider: 'responses', id: ids.responses, mode, replies: [answer('responses', mode, ['ok'])],
      messages: [user(text), asked('t'), answered('t', content(item))] });
  }
  return cases;
}

export async function testCallSettings(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    for (const cases of [headerCases(), warningCases()]) {
      for (let i = 0; i < cases.length; i += 80) await compareAsync('model-gaps', cases.slice(i, i + 80), callSettings);
    }
  } finally {
    if (old === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = old;
  }
}
