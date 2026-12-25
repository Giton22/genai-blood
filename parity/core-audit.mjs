// Core exports whose checklist items had no comparison yet. Inputs are JSON texts, because a parsed value has lost its
// number spelling and its repeated keys.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createOpenAI, openai } from '@ai-sdk/openai';
import { anthropic, createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle, google } from '@ai-sdk/google';
import { paced } from './smooth-live.mjs';

/** A repeatable random source. */
export function randoms(seed) {
  const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = list => list[Math.floor(next() * list.length)];
  return { next, pick, chance: p => next() < p, some: (max, make) => Array.from({ length: Math.floor(next() * (max + 1)) }, make) };
}

async function pages(compare, operation, rows, sdk) {
  for (let i = 0; i < rows.length; i += 400) await compare(operation, rows.slice(i, i + 400), sdk);
}

/** The complete result of validateModelMessages, with the text of each issue. */
export async function testMessageChecks(compare) {
  const { next, pick, chance, some } = randoms(7);
  const ids = ['a', 'b', 'c', 'constructor', '', 0, null, '"q"\n'], names = ['x', 'y', 'toString', '', 1], approvals = ['p', 'q', '', 2];
  const id = () => chance(0.93) ? pick(ids.slice(0, 4)) : pick(ids), name = () => chance(0.93) ? pick(names.slice(0, 2)) : pick(names), approval = () => chance(0.93) ? pick(['p', 'q']) : pick(approvals);
  const flag = () => chance(0.7) ? {} : { providerExecuted: pick([true, false, null, 0, 1, '', 'no', [], {}]) };
  const inputs = ['{}', '{"x":1}', '{"x":1.0}', '{"x":1,"y":2}', '{"y":2,"x":1}', '{"x":2,"x":1}', 'null', '[]', '[1]', '[1e0]', '"1"', '1', '0', '-0', 'true', '{"constructor":{"a":1}}', '{"constructor":{}}',
    '{"__proto__":{"a":1}}', '{"a":{"constructor":[1]}}', '{"0":1}', '9007199254740993', '9007199254740992', '1e400', '"\\u00e9"', '"\u00e9"'];
  const input = () => chance(0.1) ? {} : { input: { raw: pick(inputs) } };
  const output = () => chance(0.9) ? { type: pick(['text', 'json', 'execution-denied', 'error-text', 'error-json', 'content']) } : pick([null, [], {}, 'text', { type: 'other' }, { type: 1 }]);
  const parts = {
    text: () => ({ type: 'text', text: pick(['t', '', 't', null, 1]) }), reasoning: () => ({ type: 'reasoning', ...(chance(0.8) && { text: 'r' }) }),
    custom: () => ({ type: 'custom', kind: pick(['a.b', 'a.b', '', 3]) }), image: () => ({ type: 'image', ...(chance(0.8) && { image: pick(['i', null, '']) }) }),
    file: () => ({ type: pick(['file', 'reasoning-file']), ...(chance(0.8) && { data: pick(['d', null, {}]) }), ...(chance(0.8) && { mediaType: pick(['m', 'm', '', 1]) }) }),
    call: () => ({ type: 'tool-call', toolCallId: id(), toolName: name(), ...input(), ...flag() }), result: () => ({ type: 'tool-result', toolCallId: id(), toolName: name(), output: output(), ...flag() }),
    request: () => ({ type: 'tool-approval-request', toolCallId: id(), approvalId: approval() }), response: () => ({ type: 'tool-approval-response', approvalId: approval(), approved: pick([true, false, true, false, null, 'yes']), ...flag() }),
    odd: () => pick([null, 1, 'text', [], {}, { type: 1 }, { type: '' }, { type: 'other' }, { type: 'constructor' }]),
  };
  const usual = { user: ['text', 'text', 'image', 'file'], assistant: ['text', 'call', 'call', 'call', 'result', 'request', 'request', 'reasoning', 'custom', 'file'], tool: ['result', 'result', 'result', 'response', 'response'] };
  const message = () => {
    if (chance(0.03)) return pick([null, 1, [], {}, { role: 1 }, { role: 'other', content: [] }, { role: '' }, { role: 'toString' }, 'user']);
    const role = pick(['system', 'user', 'assistant', 'assistant', 'assistant', 'tool', 'tool']);
    if (role === 'system') return { role, content: chance(0.8) ? 's' : pick([[], null, {}]) };
    if (chance(0.06)) return { role, content: pick(['t', '', null, {}, [], 1]) };
    if (chance(0.02)) return { role };
    return { role, content: Array.from({ length: 1 + Math.floor(next() * 4) }, () => parts[chance(0.04) ? pick(Object.keys(parts)) : pick(usual[role])]()) };
  };
  const text = value => JSON.stringify(value).replaceAll(/\{"raw":("(?:[^"\\]|\\.)*")\}/g, (_, raw) => JSON.parse(raw));
  const rows = [];
  for (let i = 0; i < 6000; i++) {
    const messages = some(5, message), row = { messages };
    if (chance(0.5)) row.allowSystemMessages = chance(0.5);
    if (chance(0.5)) row.allowTrailingPendingToolCalls = chance(0.3);
    // The earlier history often holds the same pending calls.
    if (chance(0.5)) row.previousMessages = chance(0.5) ? some(3, message) : messages.map(item => chance(0.8) ? item : message());
    rows.push(text(row));
  }
  const pending = raw => ({ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'x', ...(raw && { input: { raw } }) }] });
  for (const a of ['', ...inputs]) for (const b of ['', ...inputs]) rows.push(text({ messages: [pending(a)], previousMessages: [pending(b)] }));
  for (const messages of [null, {}, 'text', 1, []]) for (const previousMessages of [undefined, [], [null], [pending('{}')]]) rows.push(text({ messages, previousMessages }));
  await pages(compare, 'audit-messages', rows, source => {
    const { valid, messages, issues } = ai.validateModelMessages(JSON.parse(source));
    // Blood has no copy of the messages in its result. The caller has them.
    if (messages) assert.deepEqual(messages, JSON.parse(source).messages);
    return { valid, issues };
  });
}

// JSON texts that JSON.stringify never writes.
const spellings = ['1.0', '1e2', '1E+2', '1.50', '0.10', '-0', '-0.0', '1e400', '-1e400', '1e-400', '100000000000000000000.0', '1e21', '1.0e-7', '0.0000010', '5e-324', '9007199254740992', '1.7976931348623157e308',
  '"\\u00e9"', '"\\ud83d\\ude00"', '"\\/\\u0008\\f"', '"\\u007f\\u2028"', '{"b":1,"a":2,"b":3}', '{"a":{"x":1,"x":2.0},"a":{"y":[1.0]}}', '{"10":1,"9":2,"a":3,"01":4}', '{"":1," ":2}', '[1.0,[],{},null,true]', '{"__proto__":{"a":1.0}}'];

/** Fingerprints of definitions as a server sends them, of the tools that providers and the SDK define, and signatures over the same text form. */
export async function testToolPrints(compare) {
  const digest = async tools => ai.fingerprintTools(tools);
  const texts = [];
  for (const raw of spellings) {
    texts.push(`{"t":{"description":"d","inputSchema":{"type":"object","default":${raw}}}}`, `{"t":{"title":${raw},"inputSchema":{"type":"object"}}}`, `{"t":{"inputSchema":{"properties":{"p":{"enum":[${raw},${raw}]}},"type":"object"}}}`);
  }
  texts.push('{"t":{"description":"a"},"t":{"description":"b"}}', '{"b":{},"a":{},"b":{"title":"x"}}', '{"t":{"description":"a","description":"b"}}', '{"t":{"inputSchema":{"type":"string"},"inputSchema":{"type":"object"}}}',
    '{"__proto__":{"description":"p"},"a":{}}', '{"t":{"title":"a","title":null}}', '{"t":{"type":"provider","id":"a.b","args":{"x":1}}}', '{"t":{"strict":true,"metadata":{"a":1},"providerOptions":{"a":{}},"inputExamples":[],"outputSchema":{},"deferLoading":true}}');
  await compare('audit-fingerprint', texts, async text => digest(Object.fromEntries(Object.entries(JSON.parse(text)).map(([name, item]) =>
    [name, item.inputSchema == null ? item : { ...item, inputSchema: ai.jsonSchema(item.inputSchema) }]))));

  const factories = { ...openai.tools, ...Object.fromEntries([anthropic, google, ai.gateway].flatMap(({ tools }) => Object.entries(tools))) };
  const all = [openai, anthropic, google, ai.gateway].flatMap(({ tools }) => Object.values(tools).map(make => make({})));
  assert.ok(all.length > Object.keys(factories).length - 1 && all.length > 50);
  const made = new Map(all.map(item => [item.id, item]));
  const schema = { type: 'object', properties: { z: { type: 'number' }, a: { type: 'string' } } }, functions = [];
  for (const dynamic of [false, true]) for (const description of [undefined, '', 'd', 'function']) for (const title of [undefined, '', 'T']) for (const extra of [{}, { strict: true, metadata: { a: 1 }, deferLoading: true, inputExamples: [{ input: {} }], providerOptions: { a: {} } }])
    functions.push({ function: { dynamic, ...(description !== undefined && { description }), ...(title !== undefined && { title }), ...extra } });
  functions.push({ function: { callback: true } }, { function: { callback: true, dynamic: true, title: 'T' } });
  const rows = [...[...made.keys()].map(id => ({ id })), ...[undefined, 1, 5, 12].flatMap(maxResults => [false, true].map(custom => ({ search: { ...(maxResults && { maxResults }), custom } }))), ...functions];
  await compare('audit-tools', rows.map(row => JSON.stringify(row)), async text => {
    const { id, search, function: fields } = JSON.parse(text);
    if (id) return digest({ t: made.get(id) });
    if (search) return digest({ t: ai.toolSearch({ maxResults: search.maxResults, search: search.custom ? () => [] : undefined }) });
    const { dynamic, callback, ...rest } = fields, definition = { ...rest, inputSchema: ai.jsonSchema(schema), ...(callback && { description: () => { throw Error('evaluated'); } }) };
    return digest({ t: dynamic ? ai.dynamicTool(definition) : ai.tool(definition) });
  });

  const inputs = spellings.filter(raw => raw.startsWith('{') && !raw.includes('__proto__')).concat(spellings.filter(raw => !raw.startsWith('{')).map(raw => `{"x":${raw}}`), '{ "x" : 1.0 ,\n"y":[ ] }');
  // Left out: numbers beyond the range of JavaScript. The SDK signs them as null, so a signature for null covers them. Blood keeps them apart.
  await compare('audit-signature', inputs.filter(input => !input.includes('1e400')), async input => {
    const model = new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: 'tool-call', toolName: 'run', toolCallId: 'c', input }],
      usage: { inputTokens: {}, outputTokens: {} }, finishReason: { unified: 'tool-calls' }, warnings: [] }) });
    const result = await ai.generateText({ model, prompt: 'Hi', _internal: { generateId: () => 'id' }, experimental_toolApprovalSecret: 'fixture',
      tools: { run: ai.tool({ inputSchema: ai.jsonSchema({ type: 'object' }), needsApproval: true, execute: () => 1 }) } });
    return result.response.messages[0].content[1].signature;
  });
}

const reply = (stream, turn) => {
  const calls = turn.calls?.map(({ id, name, args }, index) => ({ ...(stream && { index }), id, type: 'function', function: { name, arguments: args } }));
  const message = { ...(turn.text !== undefined && { content: turn.text }), ...(calls && { tool_calls: calls }) }, finish_reason = calls ? 'tool_calls' : 'stop';
  if (!stream) return JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason }] });
  if (turn.split && calls) {
    const chunk = (delta, reason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`;
    return [...(turn.text === undefined ? [] : [chunk({ content: turn.text })]), ...calls.flatMap(call => { const text = call.function.arguments, middle = text.length >> 1;
      return [chunk({ tool_calls: [{ ...call, function: { ...call.function, arguments: text.slice(0, middle) } }] }), chunk({ tool_calls: [{ index: call.index, function: { arguments: text.slice(middle) } }] })]; }),
    chunk({}, finish_reason), 'data: [DONE]\n\n'].join('');
  }
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta: message, finish_reason }] })}\n\ndata: [DONE]\n\n`;
};
const failure = error => JSON.parse(JSON.stringify({ name: error.name, message: error.message, ...error }));

// Blood checks every input. The SDK checks one only if the schema has a validator, so these schemas have one.
const checked = schema => ai.jsonSchema(schema, { validate: value => value !== null && typeof value === 'object' && !Array.isArray(value) && (schema.required ?? []).every(key => Object.hasOwn(value, key))
  ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') } });

// The SDK makes a random ID for an approval request. Blood's ID names the call.
const named = part => {
  if (part.type !== 'tool-approval-request') return part;
  assert.equal(part.approvalId, 'generated');
  return { ...part, approvalId: `approval-${part.toolCallId}` };
};

/** One run over scripted replies. It traces each request body, each callback of a tool with its arguments, and the steps. */
const models = { anthropic: 'claude-sonnet-4-5', google: 'gemini-3-pro-preview' };
async function toolRun(text) {
  const input = JSON.parse(text), trace = ['run'], note = (kind, ...row) => trace.push([kind, row.map(value => value === undefined ? null : value)]);
  let sent = 0, ids = 0, raised;
  const provider = { chat: createOpenAI, responses: createOpenAI, anthropic: createAnthropic, google: createGoogle }[input.provider ?? 'chat']({ apiKey: 'synthetic', generateId: () => `gemini-${ids++}`, fetch: async (_, init) => {
    trace.push(['post', JSON.parse(init.body)]);
    return new Response(input.replies[sent++], { headers: { 'content-type': input.stream ? 'text/event-stream' : 'application/json' } });
  } });
  const model = provider[input.provider ?? 'chat']?.('gpt-4.1-mini') ?? provider(models[input.provider]);
  const tools = Object.fromEntries(input.order.map(name => {
    const { search, ranking, maxResults, dynamic, schema, callback, hooks, approval, noExecute, output, yields, broken, mapped, stops, ...fields } = input.tools[name];
    const stop = place => { if (stops === place) throw new Error('host stop'); };
    if (search) return [name, ai.toolSearch({ maxResults, search: ranking && (async ({ query, tools }) => { note('rank', name, query, tools); if (typeof ranking === 'string') throw ranking; return ranking; }) })];
    if (fields.hosted) return [name, { ...provider.tools[fields.hosted]({}), ...(fields.deferLoading && { deferLoading: true }) }];
    const run = 'yields' in input.tools[name]
      ? async function* (value, { toolCallId, context }) { note('execute', name, toolCallId, context, value); yield* yields; if (broken !== undefined) throw broken; }
      : async (value, { toolCallId, context }) => { note('execute', name, toolCallId, context, value); if (broken !== undefined) throw broken; return output; };
    return [name, (dynamic ? ai.dynamicTool : ai.tool)({ ...fields, inputSchema: checked(schema),
      ...(callback && { description: ({ context }) => context === undefined ? 'About nothing' : `About ${JSON.stringify(context)}` }),
      ...(hooks && { onInputStart: ({ toolCallId, context }) => { note('start', name, toolCallId, context); stop('start'); },
        onInputDelta: ({ toolCallId, context, inputTextDelta }) => { note('delta', name, toolCallId, context, inputTextDelta); stop('delta'); },
        onInputAvailable: ({ toolCallId, context, input }) => { note('available', name, toolCallId, context, input); stop('available'); } }),
      ...(approval !== undefined && { needsApproval: approval === 'callback' ? (value, { toolCallId, context }) => { note('approval', name, toolCallId, context, value); return value.ask === true; } : approval }),
      ...(!noExecute && { execute: run }),
      ...(mapped && { toModelOutput: ({ toolCallId, input, output }) => { note('mapped', name, toolCallId, input, output); stop('mapped'); return mapped; } }) })];
  }));
  try {
    const { repair, refine = {} } = input.mend ?? {};
    const mending = { ...(repair && { repairToolCall: async ({ toolCall, error, messages }) => {
      note('repair', toolCall.toolCallId, toolCall.toolName, toolCall.input, error.name, messages.length);
      if (repair === 'throw') throw new Error('no repair');
      return { nothing: null, same: toolCall, input: { ...toolCall, input: '{"x":7}' }, name: { ...toolCall, toolName: input.order[0] }, ghost: { ...toolCall, toolName: 'ghost' }, broken: { ...toolCall, input: '{oops' } }[repair];
    } }), experimental_refineToolInput: Object.fromEntries(Object.entries(refine).map(([name, change]) => [name, async value => { note('refine', name, value); if (change === 'throw') throw new Error('no refinement'); return change; }])) };
    const settings = { ...(input.mend && mending), toolChoice: input.toolChoice, model, tools, messages: input.messages, toolsContext: input.contexts, activeTools: input.activeTools, toolOrder: input.toolOrder, toolCallConcurrency: 1, maxRetries: 0,
      stopWhen: ai.stepCountIs(input.maxSteps), onError({ error }) { raised ??= error; }, _internal: { generateId: () => 'generated' } };
    if (input.ui) {
      let made = 0;
      const output = ai.streamText({ ...settings, _internal: { generateId: () => `aitxt-${String(made++).padStart(24, '0')}` } });
      for await (const part of output.toUIMessageStream({ generateMessageId: () => 'r' })) trace.push(['ui', part.type === 'tool-approval-request' ? { ...part, approvalId: `approval-${part.toolCallId}` } : part]);
      trace.push(['ended', trace.at(-1)[1].type !== 'error']);
      return trace;
    }
    const steps = input.stream ? await ai.streamText(settings).steps : (await ai.generateText(settings)).steps;
    trace.push(['steps', steps.map(step => ({ text: step.text, finishReason: step.finishReason, calls: step.toolCalls, outputs: step.content.filter(part => part.type === 'tool-result' || part.type === 'tool-error'),
      messages: step.response.messages.map(message => Array.isArray(message.content) ? { ...message, content: message.content.map(named) } : message) }))]);
  } catch (error) {
    // A stream reports the reason to onError, and its promises only say that there is no output.
    const reason = error.name === 'AI_NoOutputGeneratedError' && raised ? raised : error;
    trace.push(reason.message === 'host stop' ? ['host', 'stop'] : ['failed', failure(reason)]);
  }
  return trace;
}

/** Discovery over several steps and over saved histories, buffered and streamed. */
export async function testSearchRuns(compare) {
  const { pick, chance, some } = randoms(11);
  const names = ['findCity', 'find_city', 'weatherReport2Day', '7', '10', 'constructor', 'toString', 'Größe', 'x'];
  const words = ['find', 'city', 'City', 'weather', 'report', '2', 'day', 'größe', 'GRÖSSE', 'x', '7', 'ΣΑΣ', 'σας', 'İstanbul', '\u01C5', 'e\u0301', '\u0663', '💫', '東京 天気', 'to', 'string', 'constructor', 'aB1C', 'HTTPServer', '½', 'Ⅳ', '_', 'nothing', 'about'];
  const say = max => some(max, () => pick(words)).join(pick([' ', ' ', '-', '', '\n']));
  // Left out: a description callback of a tool with the name of an inherited JavaScript property. Without a context the
  // SDK gives it that inherited function as its context.
  const schema = { type: 'object' }, rows = [];
  for (let i = 0; i < 1500; i++) {
    const order = [], tools = {}, stream = chance(0.5), add = (name, tool) => { order.push(name); tools[name] = tool; };
    const chosen = names.filter(() => chance(0.6)).sort(() => chance(0.5) ? 1 : -1);
    for (const name of chosen) add(name, { schema, output: pick(['ok', { a: 1 }]), ...(chance(0.8) && { deferLoading: true }), ...(chance(0.2) && !(name in {}) ? { callback: true } : chance(0.8) && { description: say(4) }), ...(chance(0.2) && { hooks: true }) });
    const searches = ['discover', ...(chance(0.3) ? ['5'] : [])];
    for (const name of searches) add(name, { search: true, ...(chance(0.5) && { maxResults: pick([1, 2, 5, 6]) }), ...(chance(0.3) && { ranking: chance(0.15) ? 'ranking failed' : some(6, () => pick([...names, 'unknown', 'discover'])) }) });
    if (chance(0.7)) order.sort(() => chance(0.5) ? 1 : -1);
    const all = [...chosen, ...searches], messages = [{ role: 'user', content: 'Hi' }], found = () => ({ tools: some(3, () => pick([{ name: pick(all) }, { name: pick(names) }, { name: pick(names), description: 'd' }, null, 1, { name: 1 }, {}])) });
    if (chance(0.5)) for (let turn = 0; turn <= (chance(0.3) ? 1 : 0); turn++) {
      const calls = some(3, () => ({ name: chance(0.6) ? pick(searches) : pick(all) })).map((call, n) => ({ ...call, id: `old${turn}${n}` }));
      if (!calls.length) continue;
      const result = ({ name, id }) => ({ type: 'tool-result', toolCallId: id, toolName: chance(0.95) ? name : pick(all), output: pick([{ type: 'json', value: found() }, { type: 'json', value: found() }, { type: 'json', value: pick([null, 'text', [], { tools: 'x' }, { tools: {} }]) }, { type: 'text', value: '{"tools":[{"name":"x"}]}' },
        { type: 'error-json', value: found() }, { type: 'error-text', value: 'no' }, { type: 'execution-denied', reason: 'no' }, { type: 'execution-denied' }, { type: 'content', value: [{ type: 'text', text: 'part' }] }]) });
      const inline = new Set(calls.filter(() => chance(0.15)));
      messages.push({ role: 'assistant', content: calls.flatMap(call => { const part = { type: 'tool-call', toolCallId: call.id, toolName: call.name, input: { query: 'q' }, ...(inline.has(call) && { providerExecuted: true }) }; return inline.has(call) ? [part, result(call)] : [part]; }) });
      const rest = calls.filter(call => !inline.has(call));
      if (rest.length) messages.push({ role: 'tool', content: rest.map(result) });
      if (chance(0.5)) messages.push({ role: 'user', content: 'Next' });
    }
    const turns = Array.from({ length: 4 }, (_, turn) => chance(0.15) ? { text: 'Done' } : { calls: Array.from({ length: pick([1, 1, 2, 3]) }, (_, n) => {
      const name = chance(0.65) ? pick(searches) : chance(0.95) ? pick(all) : 'unknown';
      return { id: `c${turn}${n}`, name, args: chance(0.96) ? JSON.stringify({ query: say(3) }) : pick(['{}', '{"query":1}', '{"query":null}', 'null', '', '{oops']) };
    }) });
    const active = chance(0.7) ? undefined : all.filter(() => chance(0.7)).concat(chance(0.2) ? ['missing'] : []);
    rows.push(JSON.stringify({ stream, order, tools, messages, maxSteps: pick([2, 3, 4]), replies: turns.map(turn => reply(stream, turn)), activeTools: active,
      ...(chance(0.2) && { toolOrder: some(4, () => pick([...all, 'missing'])) }), ...(chance(0.5) && { contexts: Object.fromEntries(chosen.filter(() => chance(0.6)).map(name => [name, pick([{ topic: 'city' }, 'weather', null, { find: 1 }])])) }) }));
  }
  await pages(compare, 'audit-run', rows, toolRun);
}

const frames = rows => rows.map(row => `event: ${row.type}\ndata: ${JSON.stringify(row)}\n\n`).join('');
/** A tool that waits for a search is also declared after a result of its own: live from the provider, or saved. */
export async function testLoadedTools(compare) {
  const { pick, chance, some } = randoms(29), rows = [], usage = { input_tokens: 1, output_tokens: 1 };
  const hosted = { anthropic: ['webSearch_20250305', 'web_search'], responses: ['webSearch', 'web_search_call'], google: ['codeExecution', 'code'] };
  // One reply per provider: calls and results that it ran itself, then calls of the application's tools.
  const replies = {
    anthropic: (stream, parts, id) => {
      const content = parts.map(part => part.call ? { type: 'server_tool_use', id: part.call, name: 'web_search', input: { query: 'q' } } : part.result ? { type: 'web_search_tool_result', tool_use_id: part.result, content: part.failed ? { type: 'web_search_tool_result_error', error_code: 'unavailable' } : [] } : part.name ? { type: 'tool_use', id: part.id, name: part.name, input: { query: 'q' } } : { type: 'text', text: 'Done' });
      const message = { type: 'message', role: 'assistant', id, model: 'claude', content, stop_reason: parts.some(part => part.name) ? 'tool_use' : 'end_turn', stop_sequence: null, usage };
      return stream ? frames([{ type: 'message_start', message: { ...message, content: [], stop_reason: null } }, ...content.flatMap((part, index) => [{ type: 'content_block_start', index, content_block: part.type === 'text' ? { type: 'text', text: '' } : 'input' in part ? { ...part, input: {} } : part },
        ...('input' in part || part.type === 'text' ? [{ type: 'content_block_delta', index, delta: part.type === 'text' ? { type: 'text_delta', text: part.text } : { type: 'input_json_delta', partial_json: JSON.stringify(part.input) } }] : []), { type: 'content_block_stop', index }]),
      { type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' }]) : JSON.stringify(message);
    },
    responses: (stream, parts, id) => {
      const output = parts.flatMap(part => part.call ? [{ type: 'web_search_call', id: part.call, status: 'completed', action: { type: 'search', query: 'q' } }] : part.name ? [{ type: 'function_call', id: 'fc_' + part.id, call_id: part.id, name: part.name, arguments: '{"query":"q"}', status: 'completed' }] : part.result ? [] : [{ type: 'message', id: 'm' + id, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Done', annotations: [] }] }]);
      const response = { id, created_at: 1, model: 'gpt', status: 'completed', output, usage };
      return stream ? frames([{ type: 'response.created', response: { id, created_at: 1, model: 'gpt' } }, ...output.flatMap((item, output_index) => [{ type: 'response.output_item.added', output_index, item: item.type === 'message' ? { ...item, content: [] } : item.arguments ? { ...item, arguments: '' } : item },
        ...(item.type === 'message' ? [{ type: 'response.output_text.delta', item_id: item.id, output_index, content_index: 0, delta: 'Done' }] : item.arguments ? [{ type: 'response.function_call_arguments.delta', item_id: item.id, output_index, delta: item.arguments }, { type: 'response.function_call_arguments.done', item_id: item.id, output_index, arguments: item.arguments }] : []), { type: 'response.output_item.done', output_index, item }]),
      { type: 'response.completed', response }]) : JSON.stringify(response);
    },
    google: (stream, parts) => {
      const body = JSON.stringify({ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: parts.map(part => part.call ? { executableCode: { language: 'PYTHON', code: '1' } } : part.result ? { codeExecutionResult: { outcome: part.failed ? 'OUTCOME_FAILED' : 'OUTCOME_OK', output: '1' } } : part.name ? { functionCall: { id: part.id, name: part.name, args: { query: 'q' } } } : { text: 'Done' }) } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } });
      return stream ? `data: ${body}\n\n` : body;
    },
  };
  for (let i = 0; i < 1200; i++) {
    const provider = pick(['anthropic', 'responses', 'google']), stream = chance(0.5), name = provider === 'google' ? 'code_execution' : pick(['lookup', 'web_search']), schema = { type: 'object' };
    const tools = { work: { schema, output: 'ok', ...(chance(0.3) && { deferLoading: true }) }, [name]: { hosted: hosted[provider][0], ...(chance(0.85) && { deferLoading: true }) }, hidden: { schema, output: 1, deferLoading: true, description: 'find' }, discover: { search: true } };
    const order = Object.keys(tools).sort(() => chance(0.5) ? 1 : -1), messages = [{ role: 'user', content: 'Hi' }];
    if (chance(0.5)) {
      // Gemini keeps a result with its own IDs in the turn of the model, wherever the result was saved.
      const ids = chance(0.6) ? { google: { serverToolCallId: 's', serverToolType: 'GOOGLE_SEARCH_WEB', thoughtSignature: 'sig' } } : undefined, saved = some(3, () => pick(['hidden', 'discover', 'work', name])).map((toolName, n) => ({ toolName, toolCallId: 'old' + n }));
      const result = ({ toolName, toolCallId }) => ({ type: 'tool-result', toolCallId, toolName: chance(0.95) ? toolName : 'hidden', ...(ids && chance(0.8) && { providerOptions: ids }), output: toolName === 'code_execution' ? { type: 'json', value: { outcome: 'OUTCOME_OK', output: '1' } } : toolName === name ? { type: 'json', value: [] } : pick([{ type: 'json', value: { tools: [{ name: pick([name, 'hidden', 'work']) }] } }, { type: 'json', value: 1 }, { type: 'text', value: 'x' }, { type: 'error-text', value: 'no' }]) });
      const inline = new Set(saved.filter(() => chance(0.4))), calls = saved.flatMap(part => { const call = { type: 'tool-call', ...part, input: part.toolName === 'code_execution' ? { language: 'PYTHON', code: '1' } : { query: 'q' }, ...(ids && { providerOptions: ids }), ...((inline.has(part) || (ids && chance(0.5))) && { providerExecuted: true }) }; return inline.has(part) ? [call, result(part)] : [call]; });
      if (calls.length) messages.push({ role: 'assistant', content: calls });
      const rest = saved.filter(part => !inline.has(part));
      if (rest.length) messages.push({ role: 'tool', content: rest.map(result) });
      if (rest.length || calls.length) messages.push({ role: 'user', content: 'Next' });
    }
    const turns = Array.from({ length: 3 }, (_, turn) => {
      const parts = [], id = `srv${turn}`;
      if (chance(0.6)) { parts.push({ call: id }); if (chance(0.85)) parts.push({ result: id, failed: chance(0.3) }); }
      else if (turn && provider === 'anthropic' && chance(0.3)) parts.push({ result: `srv${turn - 1}`, failed: chance(0.3) });
      if (chance(0.8)) parts.push({ id: `c${turn}`, name: pick(['work', 'work', 'discover', 'hidden']) });
      return parts.length ? parts : [{ text: 'Done' }];
    });
    rows.push(JSON.stringify({ provider, stream, order, tools, messages, maxSteps: 3, replies: turns.map((parts, n) => replies[provider](stream, parts, 'r' + n)), ...(chance(0.2) && { activeTools: order.filter(() => chance(0.8)) }) }));
  }
  await pages(compare, 'audit-run', rows, toolRun);
}

/** Every option of tool and dynamicTool that a run reads, together, over several steps. */
export async function testToolRuns(compare) {
  await pages(compare, 'audit-run', toolRows(17, 2500), toolRun);
}

/** Calls that repeat an ID of the same reply or of an earlier step, as some local servers send them. The last third compares UI frames. */
export async function testRepeatedCalls(compare) {
  // Left out: a callback that fails while frames are sent. The SDK's stream then throws, and Blood ends it with an error frame.
  const { pick, chance } = randoms(29);
  // A saved chat that repeats an ID, and whose last calls the user answered.
  const saved = order => {
    const call = (id, name) => ({ type: 'tool-call', toolCallId: id, toolName: name, input: { x: 1 } }), used = pick(order), ids = pick([['call_0'], ['call_0'], ['call_0', 'call_1'], ['call_1', 'call_0']]);
    return [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [call('call_0', used)] }, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call_0', toolName: used, output: { type: 'text', value: 'old' } }] },
      { role: 'assistant', content: ids.flatMap(id => [call(id, pick(order)), { type: 'tool-approval-request', approvalId: `ask-${id}`, toolCallId: id }]) },
      { role: 'tool', content: ids.map(id => ({ type: 'tool-approval-response', approvalId: `ask-${id}`, approved: chance(0.7), ...(chance(0.3) && { reason: 'no' }) })) }];
  };
  const rows = toolRows(31, 2400, () => pick(['call_0', 'call_0', 'call_0', 'call_1'])).map((text, i) => {
    const row = JSON.parse(text);
    // The saved calls can name tools that the run does not offer.
    if (i % 5 === 0) return JSON.stringify({ ...row, messages: saved(row.order) });
    if (i % 3 !== 2 || !row.stream) return text;
    for (const tool of Object.values(row.tools)) delete tool.stops;
    return JSON.stringify({ ...row, ui: true });
  });
  // Callbacks and frames reach the application on two ways. The adapters replace a repeated ID of one reply by a random one, which gets a number here.
  // Blood adds a number to the approval ID of a repeated call, where the SDK's ID is random.
  const project = trace => {
    const made = new Map(), numbered = part => JSON.parse(JSON.stringify(part).replace(/(approval-[\w-]+)#\d+/g, '$1').replace(/\b([A-Za-z0-9]{16}(-\d+)?|aitxt-\d{24})\b(?=")/g, id => { if (!made.has(id)) made.set(id, `made-${made.size}`); return made.get(id); }));
    return [trace.filter(([kind]) => kind !== 'ui'), trace.filter(([kind]) => kind === 'ui')].map(numbered);
  };
  await pages((op, part, run) => compare(op, part, run, project), 'audit-run', rows, toolRun);
}

/** Repair and refinement of calls with every tool choice. */
export async function testMendedCalls(compare) {
  const { pick, chance } = randoms(53);
  const rows = toolRows(47, 1600).map(text => {
    const row = JSON.parse(text), changes = [{ x: 9 }, { y: 1 }, {}, 'throw'];
    // Left out: a hook that throws. The SDK's stream then still handles the parts that it has read ahead, which depends on its timing.
    for (const tool of Object.values(row.tools)) delete tool.stops;
    return JSON.stringify({ ...row, ...(chance(0.7) && { toolChoice: pick(['auto', 'none', 'none', 'required', { type: 'tool', toolName: row.order[0] }]) }),
      mend: { ...(chance(0.8) && { repair: pick(['nothing', 'same', 'input', 'input', 'name', 'name', 'ghost', 'broken', 'throw']) }), refine: Object.fromEntries(row.order.filter(() => chance(0.5)).map(name => [name, pick(changes)])) } });
  });
  // The SDK starts the callbacks of all calls of a buffered reply together. Only the order of its microtasks sorts them, so each step compares their set.
  const project = trace => {
    const groups = [[]];
    for (const row of trace) { groups.at(-1).push(row); if (row[0] === 'post') groups.push([]); }
    return groups.map(rows => { const early = rows.filter(([kind]) => kind === 'repair' || kind === 'refine'); return [early.map(row => JSON.stringify(row)).sort(), rows.filter(row => !early.includes(row))]; });
  };
  await pages((op, part, run) => compare(op, part, run, project), 'audit-run', rows, toolRun);
}

function toolRows(seed, count, repeated) {
  // Left out: an input that repeats a key. Blood's schema check refuses it, and the SDK takes the last value.
  const { pick, chance, some } = randoms(seed), maybe = (p, key, values) => chance(p) ? { [key]: pick(values) } : {}, rows = [];
  const names = ['work', 'Other', '7', '10', 'constructor', 'toString', 'last_one'];
  const values = ['ok', '', 'è\n"q"', null, true, false, 0, -1.5, 1e21, [], [1, null, 'x'], {}, { a: { b: [1] }, 7: 1, 2: 0 }, { type: 'text', value: 'odd' }, { constructor: 1 }];
  const outputs = [{ type: 'text', value: 'mapped' }, { type: 'text', value: '' }, { type: 'json', value: { m: 1 } }, { type: 'json', value: null }, { type: 'error-text', value: 'refused' }, { type: 'error-json', value: { code: 1 } }, { type: 'execution-denied', reason: 'no' }, { type: 'execution-denied' },
    { type: 'content', value: [{ type: 'text', text: 'part' }] }];
  for (let i = 0; i < count; i++) {
    const stream = chance(0.5), order = names.filter(() => chance(0.5)).sort(() => chance(0.5) ? 1 : -1);
    if (!order.length) order.push('work');
    const tools = Object.fromEntries(order.map(name => {
      const calm = chance(0.6);
      return [name, { schema: chance(0.3) ? { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] } : { type: 'object' }, output: pick(values),
        ...maybe(0.3, 'dynamic', [true]), ...maybe(0.4, 'title', ['Title', '', 'Größe']), ...maybe(0.4, 'metadata', [{ a: 1 }, {}, { a: { b: null } }]), ...maybe(0.3, 'strict', [true, false]),
        ...maybe(0.2, 'providerOptions', [{ openai: { x: 1 } }, {}]), ...maybe(0.2, 'inputExamples', [[], [{ input: { x: 1 } }]]), ...maybe(0.5, 'hooks', [true]), ...maybe(0.4, 'approval', calm ? [false, 'callback'] : [true, false, 'callback']),
        ...(!calm && maybe(0.2, 'noExecute', [true])), ...maybe(0.2, 'yields', [[], [1], [null, { a: 1 }], ['a', 'b', 'c']]), ...maybe(0.2, 'broken', ['broken', '', null, 42, false, { code: 1 }, ['x']]), ...maybe(0.4, 'mapped', outputs), ...maybe(0.04, 'stops', ['start', 'delta', 'available', 'mapped']),
        ...(chance(0.3) && !(name in {}) ? { callback: true } : maybe(0.7, 'description', ['Does it', '', 'è'])) }];
    }));
    const turns = Array.from({ length: 4 }, (_, turn) => chance(0.15) ? { text: 'Done' } : { ...(chance(0.2) && { text: 'So:' }), ...(chance(0.5) && { split: true }), calls: Array.from({ length: pick([1, 1, 2, 3]) }, (_, n) => ({ id: repeated?.() ?? `c${turn}${n}`, name: chance(0.96) ? pick(order) : 'unknown',
      args: pick(['{"x":1}', '{"x":1}', '{"x":2,"b":{"c":[1,null]}}', '{"x":0,"ask":true}', '{ "x" : 5 }', '{}', '', ' ', '{"y":1}', 'null', '[1]', '{oops']) })) });
    rows.push(JSON.stringify({ stream, order, tools, messages: [{ role: 'user', content: 'Hi' }], maxSteps: pick([1, 2, 3, 4]), replies: turns.map(turn => reply(stream, turn)),
      ...(chance(0.2) && { activeTools: order.filter(() => chance(0.7)) }), ...(chance(0.6) && { contexts: Object.fromEntries(order.filter(() => chance(0.6)).map(name => [name, pick([{ token: 't' }, 'text', null, 0, []])])) }) }));
  }
  return rows;
}

// One run whose caller aborts it inside a callback of a tool. Each call of a step works in the order of the calls,
// after all calls that may run beside it have started. So the trace does not depend on the scheduler.
async function abortRun(text) {
  const input = JSON.parse(text), caller = new AbortController(), notes = [], parts = [], batches = {}, { signal } = caller;
  const turn = () => new Promise(setImmediate), note = (...row) => notes.push(row);
  const settled = async () => { for (let i = 0; i < 20; i++) await turn(); };
  // The consumer reads all earlier parts first.
  const place = async (name, id) => { if (input.abort.place === name && input.abort.id === id) { await settled(); caller.abort(); } };
  let sent = 0, working = 0;
  const enter = async (id, abortSignal) => {
    const batch = batches[id[1]] ??= { entered: 0, ended: 0 }, index = Number(id[2]), size = input.sizes[id[1]];
    working++;
    while (batch.entered < index) await turn();
    note('enter', id, abortSignal.aborted);
    await place('enter', id);
    batch.entered++;
    while (batch.ended < index || batch.entered < Math.min(size, (signal.aborted ? 0 : index) + (input.limit ?? size))) await turn();
    note('work', id, abortSignal.aborted);
    return () => { batch.ended++; working--; };
  };
  const model = createOpenAI({ apiKey: 'synthetic', fetch: async (_, init) => {
    init.signal?.throwIfAborted();
    note('post', JSON.parse(init.body));
    await place('post', String(sent));
    init.signal?.throwIfAborted();
    return new Response(input.replies[sent++], { headers: { 'content-type': input.stream ? 'text/event-stream' : 'application/json' } });
  } }).chat('gpt-4.1-mini');
  const hook = name => async ({ toolCallId, abortSignal }) => { note(name, toolCallId, abortSignal.aborted); await place(name, toolCallId); };
  const tools = Object.fromEntries(Object.entries(input.tools).map(([name, { kind, hooks, approval, mapped }]) => {
    if (kind === 'search') return [name, ai.toolSearch({ search: async ({ query }) => { const leave = await enter(query, signal); await place('end', query); leave(); return []; } })];
    const execute = kind === 'yields' ? async function* (_, { toolCallId, abortSignal }) {
      const leave = await enter(toolCallId, abortSignal);
      try { for (let i = 0; i < 3; i++) { note('yield', toolCallId, i, abortSignal.aborted); await place('yield' + i, toolCallId); yield i; } await place('end', toolCallId); } finally { leave(); }
    } : async (_, { toolCallId, abortSignal }) => {
      const leave = await enter(toolCallId, abortSignal);
      await place('end', toolCallId);
      leave();
      if (kind === 'fails') throw 'broken';
      return toolCallId;
    };
    return [name, ai.tool({ inputSchema: ai.jsonSchema({ type: 'object' }), execute,
      ...(hooks && { onInputStart: hook('start'), onInputDelta: hook('delta'), onInputAvailable: hook('available') }),
      ...(approval && { needsApproval: async (_, { toolCallId }) => { note('approval', toolCallId); await place('approval', toolCallId); return false; } }),
      ...(mapped && { toModelOutput: async ({ toolCallId, output }) => { note('mapped', toolCallId, output); await place('mapped', toolCallId); return { type: 'text', value: 'mapped' }; } }) })];
  }));
  const settings = { model, tools, prompt: 'Hi', abortSignal: signal, maxRetries: 0, stopWhen: ai.stepCountIs(input.maxSteps), onError() {}, toolCallConcurrency: input.limit,
    onStepEnd: async step => { note('step', step.stepNumber, step.finishReason); await place('step', String(step.stepNumber)); } };
  let outcome;
  try {
    let steps;
    if (input.stream) {
      const result = ai.streamText(settings);
      result.steps.then(() => {}, () => {});
      for await (const part of result.fullStream) if (part.type.startsWith('tool-')) parts.push(part);
      steps = await result.steps;
    } else steps = (await ai.generateText(settings)).steps;
    outcome = steps.map(step => ({ text: step.text, calls: step.toolCalls, outputs: step.content.filter(part => part.type === 'tool-result' || part.type === 'tool-error'), messages: step.response.messages }));
  } catch (error) { outcome = error === signal.reason ? 'aborted' : failure(error); }
  while (working) await turn();
  await settled();
  return { notes, parts, outcome };
}

/** A caller that aborts before, during and after a tool works, with several tools and every limit, buffered and streamed. */
export async function testToolAborts(compare) {
  const { pick, chance } = randoms(23), rows = [], kinds = ['plain', 'yields', 'fails', 'search'];
  for (const stream of [false, true]) for (const size of [1, 2, 3]) for (const limit of [undefined, 1, 2, 3]) for (let index = 0; index < size; index++) for (const kind of kinds) {
    const places = kind === 'search' ? ['enter', 'end'] : ['start', 'delta', 'available', 'approval', 'enter', ...(kind === 'yields' ? ['yield0', 'yield1', 'yield2'] : []), 'end', ...(kind === 'fails' ? [] : ['mapped']), 'step', 'post'];
    for (const place of places) for (const last of [false, true]) {
      if (!stream && place === 'delta') continue;
      const lead = chance(0.3) ? 1 : 0, id = place === 'step' ? String(lead) : place === 'post' ? String(index) : `c${lead}${index}`, tools = {}, names = [];
      for (let i = 0; i < size; i++) {
        const other = i === index ? kind : pick(kinds), name = other + i;
        tools[name] = other === 'search' ? { kind: other } : { kind: other, hooks: true, ...(chance(0.5) || (i === index && place === 'approval') ? { approval: true } : {}), ...(chance(0.5) || (i === index && place === 'mapped') ? { mapped: true } : {}) };
        names.push(name);
      }
      const calls = Array.from({ length: 3 }, (_, turn) => (turn < lead ? [pick(names)] : names).map((name, i) => ({ id: `c${turn}${i}`, name, args: `{"query":"c${turn}${i}"}` })));
      rows.push(JSON.stringify({ stream, limit, order: names, tools, maxSteps: last ? lead + 1 : 3, abort: { place, id }, sizes: calls.map(batch => batch.length), replies: calls.map(batch => reply(stream, { calls: batch })) }));
    }
  }
  await pages(compare, 'audit-abort', rows, abortRun);
}

/** Random streams for smoothStream: each part, its time and the end of the stream. */
export async function testSmoothRuns(compare) {
  const { pick, chance, some } = randoms(13);
  const pieces = ['a', 'bc', 'word', ' ', '  ', '\n', '\n\n', '\r\n', '\t', '!', '?', '!?', '.', '\u00a0', '\u3000', '\ufeff', '\u200b', '\u2028', '\u0085', '中', '文。', 'é', 'e\u0301', '\u0301', '👨‍👩‍👦', '\u200d', '🇺🇸', '🇺', '👍🏽', 'हि', '각', '\u0000', '\\', '"'];
  const metadata = [undefined, undefined, undefined, undefined, null, {}, { vendor: { key: 1 } }, { vendor: { key: 2 } }];
  const delta = () => { const providerMetadata = pick(metadata), id = chance(0.9) ? pick(['a', 'a', 'a', 'b']) : pick(['', null, 1, '1', undefined]);
    return { type: chance(0.75) ? 'text-delta' : 'reasoning-delta', ...(id !== undefined && { id }), text: some(5, () => pick(pieces)).join(''), ...(providerMetadata !== undefined && { providerMetadata }), ...(chance(0.05) && { extra: 1 }) }; };
  const other = () => pick([{ type: 'ping' }, { type: 'ping' }, { type: 'text-start', id: 'a' }, { type: 'text-end', id: 'a' }, { type: 'reasoning-end', id: 'b', providerMetadata: { x: 1 } }, { type: 'tool-call', toolCallId: 'c', input: { x: 1 } },
    { type: 'source', id: 's' }, { type: 'error', error: 'bad' }, { type: 'abort' }, { type: 'finish-step' }, { type: 'raw', rawValue: null }, { type: 'custom', text: 'a b ' }]);
  const rows = [];
  for (let i = 0; i < 4000; i++) {
    const mode = pick([undefined, 'word', 'word', 'line', 'line', 'punctuation', 'scalar', 'segment', 'segment', 'empty', 'invalid', 'emptyMatch']);
    rows.push({ ...(mode && { mode }), chunks: some(10, () => chance(0.75) ? delta() : other()).concat(chance(0.7) ? [{ type: 'finish' }] : []),
      ...(chance(0.5) && { delayInMs: pick([null, 0, 1, 7, 25]) }), ...(chance(0.2) && { hideAt: pick([0, 7, 10, 30]) }) });
  }
  await pages(compare, 'smooth-live', rows, paced);
}

export async function testCoreAudit(compare, compareAsync) {
  await testMessageChecks(compareAsync);
  await testToolPrints(compareAsync);
  await testSmoothRuns(compareAsync);
  await testSearchRuns(compareAsync);
  await testToolRuns(compareAsync);
  await testLoadedTools(compareAsync);
}
