import * as ai from 'ai';
import { jsonSchema, tool } from 'ai';
import { fixtureModel, ids } from './provider-http.mjs';
import { buffered, claude, events, google, responses } from './replay-agent.mjs';
import { diagnostic, withRetryClock } from './retry.mjs';

const failure = error => ({ name: error.name, ...diagnostic(error) });
// The SDK keeps adding later parts to the content array of an error that it has already reported. The trace shows the error as reported.
const reported = error => JSON.parse(JSON.stringify(error));
const lookupSchema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object',
  properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false };

// The provider's own suffix names the JS runtime, so it is cut.
export function sentHeaders(init) {
  const headers = Object.fromEntries(new Headers(init.headers));
  headers['user-agent'] = headers['user-agent'].replace(/ ?ai-sdk-(?!agent)[^ ]*\/.*$/, '');
  if (!headers['user-agent']) delete headers['user-agent'];
  return headers;
}

// Events that come one by one, so that the reader sees each part before the next event arrives.
function paced(body) {
  const frames = body.split(/(?<=\n\n)/), encoder = new TextEncoder();
  return new ReadableStream({ async pull(controller) {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    if (frames.length) controller.enqueue(encoder.encode(frames.shift())); else controller.close();
  } }, { highWaterMark: 0 });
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
      return new Response(input.paced ? paced(reply.body) : reply.body, reply);
    });
    const lookup = tool({ inputSchema: jsonSchema(lookupSchema, { validate: value => typeof value?.city === 'string'
      ? { success: true, value } : { success: false, error: new Error('no city') } }),
    ...(input.modelOutput ? { toModelOutput: () => input.modelOutput } : {}),
    execute: /plain|direct/.test(input.mode) ? undefined : (_, { toolCallId }) => { trace.push(['execute', toolCallId]); return { weather: 'sunny' }; } });
    const tools = input.tools ? Object.fromEntries(input.tools.map(name => [name, lookup])) : undefined;
    const settings = { model, tools, toolChoice: input.toolChoice, activeTools: input.activeTools, headers: input.callHeaders, maxRetries: input.maxRetries, topK: input.topK, frequencyPenalty: input.frequencyPenalty,
      providerOptions: input.providerOptions, stopWhen: ai.stepCountIs(input.maxSteps ?? 1) };
    // The SDK runs these as soon as a chunk arrives, ahead of the reader, so only their own order counts.
    const callbacks = [];
    const onError = () => {};
    if (input.hooks) Object.assign(settings, {
      repairToolCall: async ({ toolCall }) => {
        callbacks.push(`repair ${toolCall.toolCallId}`);
        return toolCall.toolCallId === 'mend' ? { ...toolCall, toolName: 'lookup', input: '{"city":"Oslo"}' } : null;
      },
      experimental_refineToolInput: Object.fromEntries(input.tools.map(name => [name, value => { callbacks.push(`refine ${name}`); return value; }])),
    });
    const prompt = input.messages ? { messages: input.messages } : { prompt: 'Hi' };
    const consume = async result => {
      // Blood's step keeps its first error.
      let first = true;
      const violations = [];
      for await (const part of result.fullStream) {
        if (part.type === 'start-step') first = true;
        if (part.type === 'error' && first) {
          first = false;
          if (ai.ToolChoiceViolationError.isInstance(part.error)) violations.push(reported(failure(part.error)));
        }
        if (input.mode === 'stream-plain' || input.mode === 'stream-direct') continue;
        if (part.type === 'error') trace.push(['stream-error', reported(part.error)]);
        if (part.type.startsWith('tool-')) trace.push([part.type, part.toolCallId ?? part.id]);
        if (part.type === 'start-step') trace.push(['start-step', part.warnings]);
        if (part.type === 'finish-step' || part.type === 'finish') trace.push([part.type, part.finishReason]);
      }
      const steps = (await result.steps).map(step);
      trace.push(['violations', violations], ['steps', steps]);
      return result;
    };
    const step = step => ({ warnings: step.warnings, text: step.text, finishReason: step.finishReason, usage: step.usage,
      calls: step.toolCalls.map(call => call.toolCallId), rawFinishReason: step.rawFinishReason, results: step.toolResults.map(result => result.toolCallId) });
    try {
      const agent = new ai.ToolLoopAgent({ ...settings, onError });
      if (input.mode.endsWith('resume')) {
        // The first call asks for approval, and the second one continues from its messages.
        const run = async (messages, toolChoice) => {
          const agent = new ai.ToolLoopAgent({ ...settings, toolChoice, onError, toolApproval: () => 'user-approval' });
          if (input.mode === 'agent-stream-resume') return consume(await agent.stream({ messages }));
          const result = await agent.generate({ messages });
          trace.push(['steps', result.steps.map(step)]);
          return result;
        };
        const messages = input.messages ?? [{ role: 'user', content: 'Hi' }];
        const asked = await run(messages, input.toolChoice);
        const approvals = (await asked.content).filter(part => part.type === 'tool-approval-request').map(({ approvalId }) => ({ type: 'tool-approval-response', approvalId, approved: input.approved ?? true }));
        await run([...messages, ...(await asked.response).messages, { role: 'tool', content: approvals }], input.resumeChoice);
      } else if (input.mode === 'text' || input.mode === 'text-plain' || input.mode === 'text-direct') {
        trace.push(['steps', (await ai.generateText({ ...settings, ...prompt })).steps.map(step)]);
      } else if (input.mode === 'agent' || input.mode === 'agent-history') {
        trace.push(['steps', (await agent.generate(prompt)).steps.map(step)]);
      } else if (input.mode === 'agent-ui') {
        for await (const chunk of await ai.createAgentUIStream({ agent, uiMessages: [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] })) {
          if (chunk.type === 'error' || chunk.type === 'finish') trace.push([chunk.type, chunk.errorText ?? chunk.finishReason]);
          if (chunk.type.startsWith('tool-')) trace.push([chunk.type, chunk.toolCallId]);
        }
      } else {
        const result = input.mode.startsWith('stream') ? ai.streamText({ ...settings, ...prompt, onError }) : await agent.stream(prompt);
        await consume(result);
      }
    } catch (error) {
      trace.push(['failed', failure(error)]);
    }
    if (input.hooks) trace.push(['callbacks', callbacks]);
    return trace;
  });
}

const streamed = {
  chat: (blocks, reason) => chatFrames(blocks, reason),
  compatible: (blocks, reason) => chatFrames(blocks, reason),
  responses: blocks => events(responses(blocks.map(streamBlock))),
  anthropic: (blocks, stop) => events(claude(blocks.map(streamBlock), stop ? { stop } : {})),
  gemini: blocks => events(google(blocks.map(block => typeof block === 'string' ? { text: block }
    : { functionCall: { id: block.id, name: block.name ?? 'lookup', args: { city: block.city ?? 'Rome' } } }))),
};
const streamBlock = block => typeof block === 'string' ? block : { ...block, args: [JSON.stringify({ city: block.city ?? 'Rome' })] };

function chatFrames(blocks, reason) {
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const calls = blocks.filter(block => typeof block !== 'string');
  return events([...blocks.filter(block => typeof block === 'string').map(content => chunk({ content })),
    ...calls.map(({ id, name = 'lookup', city = 'Rome' }, index) => chunk({ tool_calls: [{ index, id, type: 'function', function: { name, arguments: JSON.stringify({ city }) } }] })),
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

const streamErrors = {
  chat: { error: { message: 'busy', type: 'server_error', code: 'x', param: null } },
  compatible: { error: { message: 'busy', type: 'server_error', code: 'x', param: null } },
  responses: { type: 'error', code: 'x', message: 'busy', param: null, sequence_number: 9 },
  anthropic: { type: 'error', error: { type: 'invalid_request_error', message: 'busy' } },
  gemini: { error: { code: 400, message: 'busy', status: 'INVALID_ARGUMENT' } },
};

const lateStart = { type: 'message_start', message: { id: 'm2', type: 'message', role: 'assistant', model: 'claude', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 7, output_tokens: 0 } } };
const lateEnd = [{ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }, { type: 'message_stop' }];
const lateText = index => [{ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index, delta: { type: 'text_delta', text: 'late' } }, { type: 'content_block_stop', index }];
const lateClaude = [lateEnd, lateText(5), [lateStart, ...lateText(0), ...lateEnd]];

// An answer that breaks the tool choice is an error with the raw content. None of its tools run.
function choiceCases() {
  const cases = [];
  const call = { id: 'a' }, other = { id: 'b', name: 'other' }, bad = { id: 'c', city: 3 };
  const named = toolName => ({ type: 'tool', toolName });
  const history = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'h', toolName: 'lookup', input: { city: 'Rome' } }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'h', toolName: 'lookup', output: { type: 'text', value: 'sunny' } }] }];
  for (const [provider, id] of Object.entries(ids)) for (const mode of modes) {
    const add = (blocks, toolChoice, extra = {}) => cases.push({ op: 'call-settings', provider, id, mode, tools: ['lookup', 'other'], toolChoice, maxSteps: mode.endsWith('plain') ? 1 : 2,
      replies: [answer(provider, mode, blocks), answer(provider, mode, ['later'])], ...extra });
    for (const toolChoice of ['none', 'required', named('lookup'), named('other')]) {
      for (const blocks of [['words'], ['words', call], [call], [other], ...(toolChoice === 'none' ? [[call, other], ['words', call, other]] : [])]) {
        // Gemini sends the text and the call in one frame, where the SDK's promise order runs the tool before it streams the call.
        if (provider === 'gemini' && (mode === 'stream' || mode === 'agent-ui') && blocks.length === 2 && ['required', 'lookup'].includes(toolChoice.toolName ?? toolChoice)) continue;
        add(blocks, toolChoice);
      }
      add([bad], toolChoice);
      add(['words'], toolChoice, { replies: [refusal(429), answer(provider, mode, ['words'])] });
    }
    for (const toolChoice of ['none', 'required']) {
      add(['words'], toolChoice, { providerOptions: { anthropic: { disableParallelToolUse: true } } });
      // The violation comes at the second step.
      add([], toolChoice, { replies: [answer(provider, mode, [call]), answer(provider, mode, ['words'])] });
    }
    // Without active tools, the choice becomes none once the history has tool calls.
    if (mode !== 'agent-ui' && !mode.endsWith('plain')) for (const messages of [undefined, history]) for (const blocks of [['words'], [call]]) add(blocks, undefined, { activeTools: [], messages });
    // User callbacks never see a call that choice none forbids. A repair can satisfy a named choice.
    if (!mode.endsWith('plain')) for (const [toolChoice, activeTools] of [['none'], [undefined, []], [named('lookup')], ['required'], ['none', []]]) {
      for (const block of [call, bad, { ...bad, id: 'mend' }, { id: 'a', name: 'ghost' }, { id: 'mend', name: 'ghost' }, { ...bad, name: 'ghost' }, { id: 'mend', name: 'other', city: 3 }]) {
        add([block], toolChoice, { activeTools, hooks: true });
      }
    }
    if (provider === 'chat' || provider === 'compatible') {
      for (const reason of ['length', 'content_filter', 'stop']) for (const toolChoice of ['none', 'required']) add([call], toolChoice,
        { replies: [answer(provider, mode, [call], reason), answer(provider, mode, ['later'])] });
      add(['words'], 'required', { replies: [answer(provider, mode, ['words'], 'length')] });
    }
    // Claude can send more events after a message has stopped with calls.
    if (provider === 'anthropic' && isStream(mode) && mode !== 'stream-plain') for (const toolChoice of ['none', 'required', named('lookup'), named('other')]) {
      const lateAnswer = (blocks, late, extra) => {
        const reply = answer(provider, mode, blocks);
        add(blocks, toolChoice, { ...extra, paced: true, replies: [{ ...reply, body: reply.body + late.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') }, answer(provider, mode, ['later'])] });
      };
      // Two calls that run start in any order in Blood, also without late events, so only choice none has them.
      for (const blocks of [['words'], [call], ['words', call], ...(toolChoice === 'none' ? [[call, other]] : [])]) for (const late of lateClaude) lateAnswer(blocks, late);
      // A repair can turn the call of an early message into the named tool.
      for (const block of [{ ...bad, id: 'mend' }, { id: 'mend', name: 'ghost' }, { id: 'mend', name: 'other', city: 3 }, { id: 'a', name: 'ghost' }]) for (const late of lateClaude) lateAnswer([block], late, { hooks: true });
    }
    // A single call drops the unfinished calls of a cut stream.
    if (!isStream(mode) || mode === 'stream-plain') continue;
    // A cut stream is interrupted, which only choice none still rejects.
    const cut = (blocks, drop) => { const reply = answer(provider, mode, blocks); return { ...reply, body: reply.body.split('\n\n').filter(Boolean).slice(0, -drop).join('\n\n') + '\n\n' }; };
    for (const toolChoice of ['none', 'required', named('other')]) for (const drop of [1, 2]) for (const blocks of [['words'], ['words', call]]) {
      add(blocks, toolChoice, { replies: [cut(blocks, drop)] });
    }
    // A provider error after some output.
    for (const toolChoice of ['none', 'required', named('other')]) for (const blocks of [['words'], ['words', call]]) for (const drop of [0, 1]) {
      const reply = answer(provider, mode, blocks);
      const frames = reply.body.split('\n\n').filter(Boolean);
      frames.splice(frames.length - drop, 0, `data: ${JSON.stringify(streamErrors[provider])}`);
      add(blocks, toolChoice, { replies: [{ ...reply, body: frames.join('\n\n') + '\n\n' }, answer(provider, mode, ['later'])] });
    }
  }
  return cases;
}

/** The same calls through Blood's functions that take prepared messages. */
function directCases(cases) {
  // stream_text reports neither prompt warnings nor a violated tool choice yet. Its change belongs in stream.blood.
  const names = { agent: 'agent-history', 'agent-stream': 'agent-stream-history', 'text-plain': 'text-direct' };
  // Saved approvals in the prompt run only through the prompt functions. Agent.generate fails with Blood's own error type, so it takes only the cases that end with an answer.
  return cases.filter(input => names[input.mode] && !(input.mode === 'agent' && (input.toolChoice || input.activeTools)) &&
    !input.messages?.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'tool-approval-response'))).map(input => ({ ...input, mode: names[input.mode] }));
}

/** An agent that waits for an approval and then continues. */
function resumeCases() {
  const cases = [];
  const call = { id: 'a' };
  const image = { type: 'content', value: [{ type: 'image-data', data: 'iVBORw0KGgo=', mediaType: 'image/png' }] };
  for (const [provider, id] of Object.entries(ids)) for (const mode of ['agent-resume', 'agent-stream-resume']) {
    const add = extra => cases.push({ op: 'call-settings', provider, id, mode, tools: ['lookup', 'other'], maxSteps: 2,
      replies: [answer(provider, mode, [call]), answer(provider, mode, ['ok'])], ...extra });
    for (const callHeaders of [undefined, { 'X-Trace': 'job', 'user-agent': 'mine/1' }]) {
      add({ callHeaders });
      add({ callHeaders, replies: [refusal(429), answer(provider, mode, [call]), refusal(503), answer(provider, mode, [{ id: 'b', name: 'other' }])] });
    }
    for (const approved of [true, false]) for (const modelOutput of [image, { type: 'text', value: 'x' }]) for (const topK of [undefined, 3]) {
      add({ approved, modelOutput, topK });
      add({ approved, modelOutput, topK, messages: [{ role: 'user', content: [{ type: 'image', image: 'iVBORw0KGgo=', mediaType: 'image/png' }] }] });
    }
    for (const resumeChoice of ['none', 'required', { type: 'tool', toolName: 'other' }]) for (const blocks of [['words'], [{ id: 'b' }], ['words', { id: 'b' }]]) {
      add({ resumeChoice, replies: [answer(provider, mode, [call]), answer(provider, mode, blocks), answer(provider, mode, ['later'])] });
    }
  }
  return cases;
}

export async function testCallSettings(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    const calls = [headerCases(), warningCases(), choiceCases()];
    for (const cases of [...calls, ...calls.map(directCases), resumeCases()]) {
      for (let i = 0; i < cases.length; i += 80) await compareAsync('model-gaps', cases.slice(i, i + 80), callSettings);
    }
  } finally {
    if (old === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = old;
  }
}
