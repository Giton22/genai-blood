// Core exports whose checklist items had no comparison yet. Inputs are JSON texts, because a parsed value has lost its
// number spelling and its repeated keys.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createOpenAI, openai } from '@ai-sdk/openai';
import { anthropic } from '@ai-sdk/anthropic';
import { google } from '@ai-sdk/google';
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
async function toolRun(text) {
  const input = JSON.parse(text), trace = ['run'], note = (kind, ...row) => trace.push([kind, row.map(value => value === undefined ? null : value)]);
  let sent = 0;
  const model = createOpenAI({ apiKey: 'synthetic', fetch: async (_, init) => {
    trace.push(['post', JSON.parse(init.body)]);
    return new Response(input.replies[sent++], { headers: { 'content-type': input.stream ? 'text/event-stream' : 'application/json' } });
  } }).chat('gpt-4.1-mini');
  const tools = Object.fromEntries(input.order.map(name => {
    const { search, ranking, maxResults, dynamic, schema, callback, hooks, approval, noExecute, output, yields, broken, mapped, stops, ...fields } = input.tools[name];
    const stop = place => { if (stops === place) throw new Error('host stop'); };
    if (search) return [name, ai.toolSearch({ maxResults, search: ranking && (async ({ query, tools }) => { note('rank', name, query, tools); if (typeof ranking === 'string') throw ranking; return ranking; }) })];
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
    const settings = { model, tools, messages: input.messages, toolsContext: input.contexts, activeTools: input.activeTools, toolOrder: input.toolOrder, toolCallConcurrency: 1, maxRetries: 0,
      stopWhen: ai.stepCountIs(input.maxSteps), onError() {}, _internal: { generateId: () => 'generated' } };
    const steps = input.stream ? await ai.streamText(settings).steps : (await ai.generateText(settings)).steps;
    trace.push(['steps', steps.map(step => ({ text: step.text, finishReason: step.finishReason, calls: step.toolCalls, outputs: step.content.filter(part => part.type === 'tool-result' || part.type === 'tool-error'),
      messages: step.response.messages.map(message => Array.isArray(message.content) ? { ...message, content: message.content.map(named) } : message) }))]);
  } catch (error) { trace.push(error.message === 'host stop' ? ['host', 'stop'] : ['failed', failure(error)]); }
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
    if (chance(0.3)) order.sort(() => chance(0.5) ? 1 : -1);
    // Blood declares its searches after the tools.
    const searches = ['discover', ...(chance(0.3) ? ['5'] : [])];
    for (const name of searches) add(name, { search: true, ...(chance(0.5) && { maxResults: pick([1, 2, 5, 6]) }), ...(chance(0.3) && { ranking: chance(0.15) ? 'ranking failed' : some(6, () => pick([...names, 'unknown', 'discover'])) }) });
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

/** Every option of tool and dynamicTool that a run reads, together, over several steps. */
export async function testToolRuns(compare) {
  // Left out: an input that repeats a key. Blood's schema check refuses it, and the SDK takes the last value.
  const { pick, chance, some } = randoms(17), maybe = (p, key, values) => chance(p) ? { [key]: pick(values) } : {}, rows = [];
  const names = ['work', 'Other', '7', '10', 'constructor', 'toString', 'last_one'];
  const values = ['ok', '', 'è\n"q"', null, true, false, 0, -1.5, 1e21, [], [1, null, 'x'], {}, { a: { b: [1] }, 7: 1, 2: 0 }, { type: 'text', value: 'odd' }, { constructor: 1 }];
  const outputs = [{ type: 'text', value: 'mapped' }, { type: 'text', value: '' }, { type: 'json', value: { m: 1 } }, { type: 'json', value: null }, { type: 'error-text', value: 'refused' }, { type: 'error-json', value: { code: 1 } }, { type: 'execution-denied', reason: 'no' }, { type: 'execution-denied' },
    { type: 'content', value: [{ type: 'text', text: 'part' }] }];
  for (let i = 0; i < 2500; i++) {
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
    const turns = Array.from({ length: 4 }, (_, turn) => chance(0.15) ? { text: 'Done' } : { ...(chance(0.2) && { text: 'So:' }), ...(chance(0.5) && { split: true }), calls: Array.from({ length: pick([1, 1, 2, 3]) }, (_, n) => ({ id: `c${turn}${n}`, name: chance(0.96) ? pick(order) : 'unknown',
      args: pick(['{"x":1}', '{"x":1}', '{"x":2,"b":{"c":[1,null]}}', '{"x":0,"ask":true}', '{ "x" : 5 }', '{}', '', ' ', '{"y":1}', 'null', '[1]', '{oops']) })) });
    rows.push(JSON.stringify({ stream, order, tools, messages: [{ role: 'user', content: 'Hi' }], maxSteps: pick([1, 2, 3, 4]), replies: turns.map(turn => reply(stream, turn)),
      ...(chance(0.2) && { activeTools: order.filter(() => chance(0.7)) }), ...(chance(0.6) && { contexts: Object.fromEntries(order.filter(() => chance(0.6)).map(name => [name, pick([{ token: 't' }, 'text', null, 0, []])])) }) }));
  }
  await pages(compare, 'audit-run', rows, toolRun);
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
}
