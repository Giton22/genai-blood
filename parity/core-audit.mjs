// Core exports whose checklist items had no comparison yet. Inputs are JSON texts, because a parsed value has lost its
// number spelling and its repeated keys.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { openai } from '@ai-sdk/openai';
import { anthropic } from '@ai-sdk/anthropic';
import { google } from '@ai-sdk/google';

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

export async function testCoreAudit(compare, compareAsync) {
  await testMessageChecks(compareAsync);
  await testToolPrints(compareAsync);
}
