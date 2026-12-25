import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { webhookCause } from './account-jobs.mjs';

async function testValidation(compare) {
  const cases = [];
  const add = (messages, allowSystem = true, allowTrailing = true, previous = undefined) => {
    assert.ok(previous === undefined || Array.isArray(previous));
    cases.push(previous === undefined
      ? [messages, allowSystem, allowTrailing]
      : [messages, allowSystem, allowTrailing, previous]);
  };
  const call = (id = 'a', name = 'b', extra = {}) => ({
    type: 'tool-call', toolCallId: id, toolName: name, input: { x: 1 }, ...extra,
  });
  const result = (id = 'a', name = 'b', extra = {}) => ({
    type: 'tool-result', toolCallId: id, toolName: name,
    output: { type: 'text', value: 'ok' }, ...extra,
  });
  const approvalRequest = (id = 'a', approval = 'p', extra = {}) => ({
    type: 'tool-approval-request', toolCallId: id, approvalId: approval, ...extra,
  });
  const approvalResponse = (approval = 'p', extra = {}) => ({
    type: 'tool-approval-response', approvalId: approval, approved: true, ...extra,
  });
  const message = (role, content, extra = {}) => ({ role, content, ...extra });

  const truthy = [true, false, null, 0, 1, -1, '', 'x', 'false', [], [1], {}, { x: 1 }];
  for (const providerExecuted of truthy) {
    add([message('assistant', [call('a', 'b', { providerExecuted })])], true, false);
    add([message('assistant', [call('a', 'b', { providerExecuted }), result()])]);
    add([message('assistant', [call('a', 'b'), result('a', 'b', { providerExecuted })])]);
    add([message('assistant', [approvalRequest('a', 'p', { providerExecuted })])]);
    add([message('tool', [approvalResponse('p', { providerExecuted })])]);
    add([message('assistant', [call(), approvalRequest()]),
      message('tool', [approvalResponse('p', { providerExecuted })])]);
    add([message('assistant', [call(), approvalRequest()]),
      message('tool', [approvalResponse('p', { providerExecuted }), approvalResponse('p')])]);
    add([message('assistant', [call('a', 'b', { providerExecuted })])], true, true,
      [message('assistant', [call('a', 'b')])]);
    add([message('assistant', [call('a', 'b')])], true, true,
      [message('assistant', [call('a', 'b', { providerExecuted })])]);
    add([message('assistant', [call('a', 'b', { providerExecuted })])], true, true,
      [message('assistant', [call('a', 'b')]), message('tool', [result()])]);
  }

  for (const id of ['', 0, null, 'a']) {
    for (const name of ['', 0, null, 'b']) {
      add([], true, true, [message('assistant', [call(id, name)])]);
      add([], true, true, [message('assistant', [call(id, name), result(id, name)])]);
      add([message('assistant', [call('a', 'b')])], true, true,
        [message('assistant', [call(id, name)])]);
    }
  }
  add([], true, true, [message('assistant', [call('', '')]), message('tool', [result(0, 'b')])]);
  add([message('assistant', [call('', '')])], true, true,
    [message('assistant', [call('', '')]), message('tool', [result(0, 'b')])]);
  add([message('assistant', [call('a', 'b')])], true, true,
    [message('assistant', [call('a', 'b')]), message('tool', [result(0, 'b')])]);

  const missing = { role: 'assistant', content: [call('a', 'b')] };
  const explicitNull = {
    role: 'assistant', content: [{ ...call('a', 'b'), input: null }],
  };
  const reordered = {
    role: 'assistant', content: [{ ...call('a', 'b'), input: { y: 3, x: 1 } }],
  };
  add([explicitNull], true, true, [missing]);
  add([missing], true, true, [explicitNull]);
  add([reordered], true, true, [missing]);
  add([missing], true, true, []);
  add([], true, true, [missing]);
  add([], true, true, [null]);
  add([message('assistant', [call('a', 'b')])], true, true, [null]);

  await compare('validate', cases, ([messages, allowSystemMessages, allowTrailingPendingToolCalls,
    previousMessages]) => ai.validateModelMessages({
    messages, allowSystemMessages, allowTrailingPendingToolCalls, previousMessages,
  }).issues.map(({ message: _message, ...issue }) => issue));
}

async function testShapes(compareAsync) {
  const shapes = {
    record: z.object({
      key: z.string(),
      number: z.number().int().optional(),
      choice: z.enum(['a', 'b']).nullable(),
    }),
    nested: z.object({
      items: z.array(z.object({
        type: z.literal('text'),
        value: z.union([z.string(), z.number()]),
      })),
    }),
  };
  const texts = [
    '{"key":"K","choice":null,"number":1.0}',
    '{"key":"K","choice":null,"number":1e0}',
    '{"key":"K","choice":null,"number":1E2}',
    '{"key":"K","choice":null,"number":-0}',
    '{"key":"K","choice":null,"number":-0.0}',
    '{"key":"K","choice":null,"number":0.0}',
    '{"key":"K","choice":null,"number":1e-1}',
    '{"key":"K","choice":null,"number":1e400}',
    '{"key":"K","choice":null,"number":9007199254740991}',
    '{"key":"K","choice":null,"number":9007199254740992}',
    '{"key":"K","choice":null,"number":-9007199254740991}',
    '{"key":"K","choice":null,"number":-9007199254740992}',
    '{"key":"K","choice":null,"number":null}',
    '{"key":"K","choice":null,"number":true}',
    '{"key":"K","choice":null,"number":"1"}',
    '{"key":"K","choice":null,"extra":{"__proto__":{}}}',
    '{"key":"K","choice":null,"__proto__":{}}',
    '{"key":"K","choice":null,"constructor":{"prototype":1}}',
    '{"key":"K","choice":null,"constructor":{}}',
    '\uFEFF{"key":"K","choice":null}',
    ' {"key":"K","choice":null} ',
    '{"key":"K","choice":null}\n',
    '{"key":"\uD83D\uDE00","choice":null}',
    '{"items":[{"type":"text","value":-0}]}',
    '{"items":[{"type":"text","value":1.0}]}',
    '{"items":[{"type":"text","value":1e2}]}',
    '{"items":[{"type":"text","value":"x","extra":1}]}',
    '{"items":[{"type":"text","value":-1.5}]}',
    '{"items":[{"type":"text","value":true}]}',
    '[1]', 'null', 'true', '1', '"x"', '{}', '{', '', '{"a":}', '{"a":1,}',
    '[1,]', 'nul', '{"key":"K","choice":null} x',
  ];
  const cases = [['none', ''], ['null', ''], ...Object.keys(shapes).flatMap(
    name => texts.map(text => [name, text]))];
  for (const schema of [
    {}, { type: 'object' }, { type: 'string', description: 'x', title: 't' },
    { $schema: 'http://json-schema.org/draft-07/schema#', type: 'array', items: { type: 'number' } },
    { anyOf: [{ type: 'null' }, { type: 'string', enum: ['a', 'b'] }] },
  ]) cases.push(['raw', JSON.stringify(schema)]);
  await compareAsync('shape', cases, async ([kind, text]) => {
    if (kind === 'none') return ai.asSchema(undefined).jsonSchema;
    if (kind === 'null') return ai.asSchema(null).jsonSchema;
    if (kind === 'raw') return ai.asSchema(ai.jsonSchema(JSON.parse(text))).jsonSchema;
    const validator = ai.asSchema(shapes[kind]);
    const schema = await validator.jsonSchema;
    try {
      return {
        schema,
        value: JSON.parse(JSON.stringify(await ai.Output.object({ schema: validator })
          .parseCompleteOutput({ text }, {}))),
      };
    } catch (error) {
      const cause = error.cause?.name;
      return { schema, error: error.name, message: error.message, text: error.text, cause };
    }
  });
}

async function testFingerprints(compareAsync) {
  const catalogs = [
    {},
    { a: { description: 'd' } },
    { a: { description: '', inputSchema: null } },
    { a: { description: null, inputSchema: { type: 'object' } } },
    { a: { description: 42, inputSchema: { type: 'object' } } },
    { a: { description: { x: 1 }, inputSchema: { type: 'object' } } },
    { a: { description: ['x'], inputSchema: { type: 'object' } } },
    { a: { title: '', description: 'd', inputSchema: { type: 'object' } } },
    { a: { title: null, description: 'd', inputSchema: { type: 'object' } } },
    { a: { title: 0, description: 'd', inputSchema: { type: 'object' } } },
    { a: { title: false, description: 'd', inputSchema: { type: 'object' } } },
    { a: { title: ['x', '\u2028'], description: 'd', inputSchema: { type: 'object' } } },
    { a: { title: { b: 2, a: 1, z: 'q"', n: null, t: true, f: false }, description: 'd',
      inputSchema: { type: 'object' } } },
    { a: { description: 'quote" back\\ slash\n line\r\t\u0000\u0001\u001f \u2028 \u2029 \u007f '
      + '\u0080 caf\u00e9 emoji \uD83D\uDE00 \uFEFF\uFFFF\uE000',
    inputSchema: { type: 'object' } } },
    { a: { description: 'd', inputSchema: { type: 'object', properties: {
      z: { type: 'number', default: 1e21 }, a: { type: 'number', default: 0 },
      m: { type: 'number', default: 1e-7 }, n: { type: 'number', default: 0.000001 },
      big: { type: 'number', default: 9007199254740992 },
    } } } },
    { a: { description: 'd', inputSchema: { type: 'object', 'a\nb': 1, 10: 2, 2: 3, '01': 4,
      '\uD83D\uDE00': 5, '\uFFFF': 6, '\uE000': 7 } } },
    { 10: { description: 'ten', inputSchema: { type: 'object' } },
      2: { description: 'two', inputSchema: { type: 'object' } },
      b: { description: 'b', inputSchema: { type: 'object' } },
      a: { description: 'a', inputSchema: { type: 'object' } },
      '01': { description: '01', inputSchema: { type: 'object' } } },
    { a: { description: 'd', inputSchema: {} } },
    { a: { description: 'd', inputSchema: false } },
    { constructor: { description: 'c' }, toString: { description: 't' } },
  ];
  await compareAsync('fingerprint', catalogs, async catalog => {
    const resolve = source => Object.fromEntries(Object.entries(source).map(([name, tool]) =>
      [name, tool.inputSchema == null ? { ...tool } : { ...tool, inputSchema: ai.jsonSchema(tool.inputSchema) }]));
    return ai.fingerprintTools(resolve(catalog));
  });
}

async function testToolSearch(compareAsync) {
  const catalog = [
    ['lookup', 'Find a record'],
    ['sendMail', 'Send your message'],
    ['snake_case', 'A test tool'],
    ['XMLHttpRequest', 'Browser request'],
    ['get2FA', 'Second factor'],
    ['HTTP2Server', 'A server'],
    ['caf\u00e9', '\u00c9COLE'],
    ['get\u00e9cole', 'CAFE\u0301'],
    ['\u03a3', 'Greek sigma'],
    ['userID', 'CRMUser'],
    ['\u4e2d\u6587\u6d4b\u8bd5', '\u1f45\u8bed'],
  ];
  const queries = [
    'lookup', 'LOOKUP', 'send mail', 'snake', 'case', 'xmlhttp', 'http', 'server',
    'get2', 'fa', '2fa', 'cafe', 'caf\u00e9', 'cafe\u0301', 'get\u00e9cole', '\u00e9cole',
    '\u03c3', '\u03c2', 'sigma', 'user id', 'crmuser', '\u4e2d\u6587', '\u6d4b\u8bd5',
    'none', '!!!', '  lookup  ', 'lookup lookup', '',
  ];
  const cases = [];
  for (const query of queries) {
    for (const limit of [1, 3, 5, 20]) cases.push([catalog, query, limit, false]);
  }
  for (const schema of [
    {}, { limit: 1 }, { limit: 5 }, { limit: null }, { limit: true }, { limit: '3' },
    { limit: 9007199254740992 }, { limit: 1e300 }, { limit: -0 },
  ]) {
    await compareAsync('search', [schema], async () => {
      try {
        const search = schema.limit === undefined ? ai.toolSearch() : ai.toolSearch({ maxResults: schema.limit });
        return [search.description, await search.inputSchema.jsonSchema, await search.outputSchema.jsonSchema];
      } catch (issue) {
        if (!ai.InvalidArgumentError.isInstance(issue)) throw issue;
        return { ...issue, message: issue.message };
      }
    });
  }
  await compareAsync('search', cases, async ([entries, query, maxResults]) => {
    let definition;
    const model = new MockLanguageModelV4({
      doGenerate: async ({ tools }) => {
        definition = tools.find(tool => tool.name === 'tool_search');
        return {
          content: [{ type: 'tool-call', toolCallId: 'x', toolName: 'tool_search',
            input: JSON.stringify({ query }) }],
          finishReason: { unified: 'tool-calls' }, warnings: [],
          usage: { inputTokens: {}, outputTokens: {} },
        };
      },
    });
    const tools = Object.fromEntries(entries.map(([name, description]) => [name,
      { description, deferLoading: true, inputSchema: ai.jsonSchema({ type: 'object' }) }]));
    tools.tool_search = ai.toolSearch({ maxResults });
    const result = await ai.generateText({ model, prompt: 'go', tools });
    return [definition.description, definition.inputSchema, result.toolResults[0].output];
  });
}

async function testWebhooks(compareAsync) {
  const secret = 'fixture??';
  const payload = JSON.stringify({ type: 'batch.completed', data: { jobId: 'id', status: 'completed' } });
  const signed = (text = payload, t = '0', extra = {}) => {
    const body = Buffer.isBuffer(text) ? text : Buffer.from(text);
    const digest = createHmac('sha256', secret).update(t + '.').update(body).digest('hex');
    return { body: [...body], secret, signature: 't=' + t + ',v1=' + digest, ...extra };
  };
  const good = signed();
  const cases = [good];
  const add = options => cases.push({ ...good, ...options });
  for (const signature of [
    '', ' ', 't=0', ',', 't=0,', ',t=0,' + good.signature.split(',')[1],
    't=0,,v1=' + '0'.repeat(64), 't=0;v1=' + '0'.repeat(64), 't=0 v1=' + '0'.repeat(64),
    't=0,v1=' + '0'.repeat(63), 't=0,v1=' + '0'.repeat(65), 't=0,v1=g' + '0'.repeat(63),
    't=0,v1=' + good.signature.split('v1=')[1].toUpperCase(),
    't=0,v1=' + '0'.repeat(64) + ',v1=' + good.signature.split('v1=')[1],
    'v1=' + good.signature.split('v1=')[1], '=x,' + good.signature,
    't=0=1,v1=' + '0'.repeat(64), 't=-1,v1=' + '0'.repeat(64), 't=+1,v1=' + '0'.repeat(64),
    't= 0 , v1 = ' + good.signature.split('v1=')[1],
    't=0, V1=' + good.signature.split('v1=')[1], 'T=0,v1=' + '0'.repeat(64),
    'k=v,t=0,v1=' + good.signature.split('v1=')[1],
    't=0,v1=' + good.signature.split('v1=')[1] + ',extra=1',
    't=0,v1=,' + good.signature.split('v1=')[1],
    't=0, v1 = ' + '0'.repeat(64) + ' , v1 = ' + good.signature.split('v1=')[1],
  ]) add({ signature });
  for (const t of ['0', '00', '000', '1', '299', '300', '301', '9007199254740990',
    '9007199254740991', '9007199254740992']) {
    add(signed(payload, t));
    add({ ...signed(payload, t), age: 0 });
    add({ ...signed(payload, t), age: 300 });
  }
  for (const length of ['0', '1', '4', '8', '9', ' 4 ', '+4', '-1', '0004', '004x',
    '8.0', '1e1', '9007199254740992', '18446744073709551616', '']) add({ length });
  for (const options of [
    { max: good.body.length - 1 }, { max: good.body.length },
    { used: true, length: '100000' }, { used: true, max: good.body.length },
    { used: true, max: good.body.length - 1 }, { used: true, length: '0' },
    { secret: ' ' }, { secret: '' }, { age: 0, length: '100000' },
  ]) add(options);
  for (const text of [
    '', ' ', '\n', 'null', 'true', 'false', '0', '1', '"x"', '[]', '{}',
    '\uFEFF{}', '\uFEFF\uFEFF{}', ' \uFEFF{}', '\uFEFF ', '{"a":1,"a":2}',
    '{"__proto__":{}}', '{"a":{"__proto__":{}}}', '[{"__proto__":{}}]',
    '{"constructor":{}}', '{"constructor":{"prototype":null}}',
    '{"constructor":{"prototype":0}}', '{"constructor":null}', '{"constructor":[]}',
    '{"__Proto__":{}}', '{"prototype":1}', '{"a":1,}', '{a:1}', '{"a":NaN}',
  ]) cases.push(signed(text));
  for (const bytes of [[0x80], [0xC0, 0xAF], [0xC2], [0xE2, 0x82], [0xED, 0xA0, 0x80],
    [0xF0, 0x9F], [0xF4, 0x90, 0x80, 0x80], [0xFF], [0xEF, 0xBB], [0xEF, 0xBB, 0xBF, 0x7B, 0x7D]]) {
    cases.push(signed(Buffer.from(bytes)));
  }
  const now = Date.now;
  try {
    Date.now = () => 0;
    await compareAsync('webhook-full', cases, async ({ body, signature, secret: key, max, age, length, used }) => {
      const headers = { 'x-ai-gateway-signature': signature };
      if (length != null) headers['content-length'] = length;
      const request = new Request('https://example.invalid/', {
        method: 'POST', headers, body: Uint8Array.from(body),
      });
      if (used) await request.arrayBuffer();
      try {
        return await ai.verifyGatewayWebhook({ request, secret: key, maxBodyBytes: max, maxAgeSeconds: age });
      } catch (error) {
        if (!ai.GatewayWebhookVerificationError.isInstance(error)) throw error;
        return {
          statusCode: error.statusCode, name: error.name, type: error.type,
          isRetryable: error.isRetryable, message: error.message, cause: webhookCause(error.cause),
        };
      }
    });
  } finally {
    Date.now = now;
  }
}

export async function testScopeGaps(compare, compareAsync) {
  await testValidation(compare);
  await testShapes(compareAsync);
  await testFingerprints(compareAsync);
  await testToolSearch(compareAsync);
  await testWebhooks(compareAsync);
}
