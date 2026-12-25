import assert from 'node:assert/strict';
import * as ai from 'ai';
import { MockLanguageModelV3, MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { outputFixture } from './output.mjs';
import { outputModel } from './output-wire.mjs';
import { settings } from './objects.mjs';

function zodFromSpec(spec) {
  switch (spec.type) {
    case 'scalar': {
      if (spec.kind === 'integer') return z.number().int();
      if (spec.kind === 'number') return z.number();
      if (spec.kind === 'string') return z.string();
      if (spec.kind === 'boolean') return z.boolean();
      if (spec.kind === 'null') return z.null();
      throw new Error('bad scalar');
    }
    case 'literal': return z.literal(spec.value);
    case 'choices': return z.enum(spec.values);
    case 'constant': return z.literal(spec.value);
    case 'described': return zodFromSpec(spec.inner).describe(spec.text);
    case 'bounded': {
      const { min, max, inner } = spec, shape = zodFromSpec(inner), low = min === undefined ? shape : shape.min(min);
      return max === undefined ? low : low.max(max);
    }
    case 'array': return z.array(zodFromSpec(spec.items));
    case 'union': return z.union(spec.choices.map(zodFromSpec));
    case 'nullable': return zodFromSpec(spec.inner).nullable();
    case 'object': {
      const shape = {};
      for (const [name, child, optional] of spec.fields) {
        const schema = zodFromSpec(child);
        shape[name] = optional ? schema.optional() : schema;
      }
      return z.object(shape);
    }
    default: throw new Error('bad spec');
  }
}

function outputFromEntry(entry) {
  const { kind, schema, shape, options, name, description, minItems, maxItems } = entry;
  const base = { name, description };
  if (kind === 'text') return ai.Output.text();
  if (kind === 'json') return ai.Output.json(base);
  if (kind === 'choice') return ai.Output.choice({ options, ...base });
  if (schema !== undefined) {
    const validator = ai.jsonSchema(schema);
    return kind === 'object'
      ? ai.Output.object({ schema: validator, ...base })
      : ai.Output.array({ element: validator, minItems, maxItems, ...base });
  }
  const validator = kind === 'object' ? zodFromSpec(shape) : zodFromSpec(shape);
  return kind === 'object'
    ? ai.Output.object({ schema: validator, ...base })
    : ai.Output.array({ element: validator, minItems, maxItems, ...base });
}

async function resolveOutput(entry) {
  let output;
  try { output = outputFromEntry(entry); }
  catch (error) { return publicError(error); }
  const { text, context } = entry;
  const result = { name: output.name, format: await output.responseFormat };
  const partial = await output.parsePartialOutput({ text });
  if (partial !== undefined) result.partial = partial.partial;
  try { result.value = await output.parseCompleteOutput({ text }, context); }
  catch (error) { result.error = publicError(error); }
  return result;
}

function publicError(error) {
  const value = JSON.parse(JSON.stringify({ ...error, message: error.message }));
  if (value.cause && typeof value.cause === 'object') delete value.cause.cause;
  return value;
}

const nestedShape = {
  type: 'object',
  fields: [['items', {
    type: 'array',
    items: {
      type: 'object',
      fields: [
        ['type', { type: 'literal', value: 'text' }],
        ['value', { type: 'union', choices: [{ type: 'scalar', kind: 'string' }, { type: 'scalar', kind: 'number' }] }],
      ],
    },
  }, false]],
};
const recordShape = {
  type: 'object',
  fields: [
    ['key', { type: 'scalar', kind: 'string' }, false],
    ['number', { type: 'scalar', kind: 'integer' }, true],
    ['choice', { type: 'nullable', inner: { type: 'choices', values: ['a', 'b'] } }, false],
  ],
};

async function testOutputGaps(compareAsync) {
  const textCases = [];
  for (const columns of [
    [{ kind: 'text' }, ['', ' ', '\n', 'null', '"x"', '{\n  "a": 1\n}', '🌎\u0000']],
    [{ kind: 'json' }, ['', ' ', '\n', 'null', 'true', 'false', '0', '1.0',
      '"x"', '[]', '{}', '[1,]', '{"a":1,}', '{"a":1} x', '\uFEFF{}', '{"__proto__":1}',
      '{"constructor":{"prototype":1}}', '{"a":"\\uD83D\\uDE00"}']],
  ]) {
    for (const text of columns[1]) textCases.push({ ...columns[0], text, context: {} });
  }

  const choices = [
    [], ['a'], ['a', 'a'], ['cat', 'catalog', 'dog'], ['cat', 'dog'], ['🌎', '🌍', '太阳'],
    ['', 'x'],
  ];
  const choiceTexts = [
    '', ' ', '{}', '[]', 'null', '{"result":"a"}', '{"result":"a","extra":1}',
    '{"result":"a"', '{"result":"a', '{"result":"', '{"result":""', '{"result":"c',
    '{"result":"ca', '{"result":"cat', '{"result":"d', '{"result":null}', '{"result":1}',
    '{"result":true}', '{"result":"a","result":"b"}', '{"other":"a"}',
    '{"result":"🌎', '{"result":"太', '{"result":"x', '{"result":"',
  ];
  const choiceCases = [];
  for (const options of choices) for (const text of choiceTexts) {
    choiceCases.push({ kind: 'choice', options, text, context: {} });
  }

  const shapeTexts = [
    '', '{', 'nonsense', 'null', 'true', '1', '[]', '{}',
    '{"key":"K","choice":null}',
    '{"key":"K","choice":"a"}',
    '{"key":"K","choice":"b","number":1.0,"extra":true}',
    '{"key":"K","choice":null,"number":1e0}',
    '{"key":"K","choice":null,"number":9007199254740992}',
    '{"key":"K","choice":null,"number":1.5}',
    '{"key":"K","choice":"c"}',
    '{"key":1,"choice":null}',
    '{"key":"K","choice":null,"number":1e-7}',
    '{"key":"K","choice":null,"number":0.000001}',
    '{"key":"K","choice":null,"number":1e21}',
    '{"items":[{"type":"text","value":"x","extra":1}]}',
    '{"items":[{"type":"text","value":1.0}]}',
    '{"items":[{"type":"text","value":1e2}]}',
    '{"items":[{"type":"text","value":true}]}',
    '{"items":[]}',
    '{"items":[{"type":"wrong","value":"x"}]}',
    '{"items":[{"type":"text","value":"x"},]}',
    '{"key":"K","choice":null,"__proto__":{}}',
    '{"key":"K","choice":null,"constructor":{"prototype":1}}',
  ];
  const shapeCases = [];
  for (const [shapeName, shape] of [['record', recordShape], ['nested', nestedShape]]) {
    for (const text of shapeTexts) {
      shapeCases.push({ kind: 'object', shape, text, context: {}, shapeName });
    }
  }

  const arrayTexts = [
    '', 'null', 'true', '1', '"x"', '[]', '{}', '{"elements":1}', '{"elements":null}',
    '{"elements":[]}', '{"elements":[]}', '{"elements":[1]}',
    '{"elements":["a","b"]}', '{"elements":["a",1,"b"]}',
    '{"elements":["a","b"],"extra":1}', '{"elements":["a"', '{"elements":["a",',
    '{"elements":[', '{"elements":["a"', '{"elements":', '{"elements":["a","b"',
    '{"elements":["a",],"b"}', '{"elements":["a"]', '{"elements":["a"',
    '{"elements":[null]}', '{"elements":[true]}', '{"elements":[{"x":1}]}',
    '{"__proto__":{"elements":["a"]}}', '{"elements":["__proto__"]}',
    '{"elements":["a","a","a","a"]}',
  ];
  const arrayCases = [];
  for (const [minItems, maxItems] of [
    [undefined, undefined], [null, null], [0, 0], [1, 2], [2, 1], [0, 1], [1, 0],
    [3, 3], [-1, undefined], [undefined, -1], [1.5, 2], [2, 0.5], [true, false],
    ['1', '2'], [9007199254740992, undefined], [1e300, undefined],
  ]) {
    for (const text of arrayTexts) {
      arrayCases.push({ kind: 'array', schema: { type: 'string' }, minItems, maxItems, text, context: {} });
    }
  }
  const arrayShapeCases = [];
  const arrayShape = { type: 'scalar', kind: 'number' };
  for (const [minItems, maxItems] of [[undefined, undefined], [1, 2], [2, 1]]) {
    for (const text of arrayTexts) {
      arrayShapeCases.push({ kind: 'array', shape: arrayShape, minItems, maxItems, text, context: {} });
    }
  }

  const metadataCases = [];
  for (const meta of [
    {},
    { name: '', description: '' },
    { name: null, description: null },
    { name: 'n', description: 'd' },
    { name: '🌎', description: 'line\n"q"' },
  ]) {
    for (const kind of ['text', 'json']) metadataCases.push({ kind, ...meta, text: '{}', context: {} });
    metadataCases.push({ kind: 'choice', options: ['a', 'b'], ...meta, text: '{"result":"a"}', context: {} });
    metadataCases.push({ kind: 'object', schema: { type: 'object' }, ...meta, text: '{}', context: {} });
    metadataCases.push({ kind: 'array', schema: { type: 'number' }, ...meta, text: '{"elements":[]}', context: {} });
  }

  const contextCases = [];
  for (const context of [
    {},
    { finishReason: 'stop' },
    { finishReason: 'length', usage: { inputTokens: 2, outputTokens: 3 }, response: { id: 'r', modelId: 'm' }, extra: 1 },
    { finishReason: null, usage: null, response: null },
    { usage: { inputTokens: 1 }, response: { id: 'x', headers: { a: 'b' } } },
  ]) {
    for (const kind of ['json', 'choice', 'array', 'object']) {
      const base = kind === 'choice' ? { kind, options: ['a'], text: '{}' }
        : kind === 'array' ? { kind, schema: { type: 'string' }, text: '{"elements":[1]}' }
          : kind === 'object' ? { kind, schema: { type: 'object' }, text: '1' }
            : { kind, text: '{' };
      contextCases.push({ ...base, context });
    }
  }

  await compareAsync('structured', [...textCases, ...choiceCases, ...shapeCases, ...arrayCases,
    ...arrayShapeCases, ...metadataCases, ...contextCases].map(entry => ({ op: 'output', ...entry })), resolveOutput);
}

const sse = rows => rows.map(row => 'data: ' + JSON.stringify(row) + '\n\n').join('');
function chatFrames(chunks) {
  return sse(chunks.map((content, i) => ({
    id: 'c', created: 123, model: 'real',
    choices: [{ index: 0, delta: { content }, finish_reason: i === chunks.length - 1 ? 'stop' : null }],
    ...(i === chunks.length - 1 ? { usage: { prompt_tokens: 2, completion_tokens: 3 } } : {}),
  }))) + 'data: [DONE]\n\n';
}

async function captureStreamObject(input) {
  const trace = ['object-stream'];
  const response = () => new Response(input.frames, {
    status: input.status ?? 200,
    headers: { 'content-type': input.status ? 'application/json' : 'text/event-stream', 'x-test': 'ok' },
  });
  const model = outputModel(input, async (_, init) => {
    trace.push(['post', JSON.parse(init.body)]);
    return response();
  });
  const result = ai.streamObject({
    model, ...settings(input, trace),
    onError: ({ error }) => trace.push(['onError', { error }]),
  });
  try {
    for await (const part of result.fullStream) {
      if (part.type === 'object') trace.push(['object', part.object]);
      if (part.type === 'text-delta') trace.push(['text-delta', part.textDelta]);
      if (part.type === 'finish') trace.push(['finish', { ...part, type: undefined }]);
      if (part.type === 'error') trace.push(['stream-error', part.error]);
    }
    if (input.kind === 'array') {
      const copy = outputModel(input, async () => response());
      const elements = ai.streamObject({ model: copy, ...settings(input, []), onError: () => {} });
      for await (const item of elements.elementStream) trace.push(['element', item]);
    }
    const row = {};
    for (const key of ['object', 'finishReason', 'request', 'response', 'usage', 'warnings', 'providerMetadata']) {
      row[key] = await result[key];
    }
    trace.push(['result', row]);
  } catch (e) { trace.push(['failed', { ...e, message: e.message }]); }
  return trace;
}

const projectObjectStream = trace => {
  const parts = ['object', 'text-delta', 'finish', 'stream-error'];
  return {
    parts: trace.filter(([name]) => parts.includes(name)),
    elements: trace.filter(([name]) => name === 'element'),
    text: trace.filter(([name]) => name.startsWith('text-') && name !== 'text-delta'),
    callbacks: trace.slice(1).filter(([name]) => name !== 'element' && !name.startsWith('text-') && !parts.includes(name)),
  };
};

async function testStreamObjectGaps(compareAsync) {
  const frames = chunks => chatFrames(chunks);
  const texts = [
    '{"ele ments":["a","b"]}',
    '{"ele\tments":["a","b"]}',
    '{"elements":["a","b"]}',
    '{"elements" : ["a","b"]}',
    '{"elements"\t:\t["a","b"]}',
    '  {  "elements"  :  [ "a", "b" ] }  ',
    '{"elements":["a"],"x":1}',
    '{"elements":["a","b"]}  ',
    '{"elements":["a","b"]} x',
    '{"elements":["a","b"]',
    '{"elements":["a","b"]]}',
    '{"elements":["a",,"b"]}',
    '{"elements":["a",]}',
    '{"elements":["a"]["b"]}',
    '{"elements":["a"] "b":1}',
    JSON.stringify({ elements: ['a', 'b'] }, null, 2),
    ' '.repeat(300) + '{"elements":["a","b"]}',
    '{"elements":' + ' '.repeat(300) + '["a","b"]}',
  ];
  const streamCases = [];
  for (const text of texts) {
    for (const chunks of [[text], [text.slice(0, 5), text.slice(5)], text.split('')]) {
      streamCases.push({ kind: 'array', key: 'chat', id: 'gpt-4.1-mini', frames: frames(chunks) });
    }
  }
  await compareAsync('stream-object', streamCases, captureStreamObject, projectObjectStream);
}

function headerFields(headers) {
  const cookies = headers.getSetCookie();
  return { ...Object.fromEntries(headers), ...(cookies.length ? { 'set-cookie': cookies.length > 1 ? cookies : cookies[0] } : {}) };
}

async function captureStructuredObject(input) {
  const streamed = !!input.stream;
  const trace = [streamed ? 'object-stream' : 'object'];
  const model = outputModel(input, async (_, init) => {
    trace.push(['post', JSON.parse(init.body)]);
    if (streamed) {
      return new Response(input.frames, {
        status: input.status ?? 200,
        headers: { 'content-type': 'text/event-stream', 'x-test': 'ok' },
      });
    }
    return Response.json(input.reply, { headers: { 'x-test': 'ok' } });
  });
  const config = settings(input, trace);
  if ('providerOptions' in input) config.providerOptions = input.providerOptions;
  try {
    if (streamed) {
      const result = ai.streamObject({ model, ...config, onError: ({ error }) => trace.push(['onError', { error }]) });
      for await (const part of result.fullStream) {
        if (part.type === 'object') trace.push(['object', part.object]);
        if (part.type === 'text-delta') trace.push(['text-delta', part.textDelta]);
        if (part.type === 'finish') trace.push(['finish', { ...part, type: undefined }]);
        if (part.type === 'error') trace.push(['stream-error', part.error]);
      }
      if (input.kind === 'array') {
        const copy = outputModel(input, async () => new Response(input.frames, { headers: { 'content-type': 'text/event-stream' } }));
        const elements = ai.streamObject({ model: copy, ...settings(input, []), onError: () => {} });
        for await (const item of elements.elementStream) trace.push(['element', item]);
      }
      const row = {};
      for (const key of ['object', 'finishReason', 'request', 'response', 'usage', 'warnings', 'providerMetadata']) {
        row[key] = await result[key];
      }
      trace.push(['result', row]);
    } else {
      const result = await ai.generateObject({ model, ...config });
      trace.push(['result', result]);
      const response = result.toJsonResponse(input.plainStatus ? undefined : { status: input.responseStatus ?? 201, headers: input.headers });
      trace.push(['status', response.status], ['headers', headerFields(response.headers)], ['body', await response.text()]);
    }
  } catch (e) { trace.push(['failed', { ...e, message: e.message }]); }
    if (input.textInit) {
      const streamed = ai.streamObject({ model, ...settings(input, []), onError: () => {} });
      if (input.textInit.pipe) {
        const sent = new Headers(), chunks = [];
        await streamed.pipeTextStreamToResponse({
          setHeaders: headers => headers.forEach((value, name) => sent.append(name, value)), once() {}, off() {}, removeListener() {}, end() {},
          writeHead: (status, statusText = '') => trace.push(['text-response', [status, statusText, headerFields(sent)]]),
          write: chunk => chunks.push(['text-chunk', new TextDecoder().decode(chunk)]),
        }, input.textInit);
        return trace.concat(chunks);
      }
      const response = streamed.toTextStreamResponse(input.textInit);
      trace.push(['text-response', [response.status, response.statusText, headerFields(response.headers)]]);
      for await (const chunk of response.body) trace.push(['text-chunk', new TextDecoder().decode(chunk)]);
    }
  return trace;
}

async function testObjectGaps(compare, compareAsync) {
  const reply = { choices: [{ index: 0, message: { role: 'assistant', content: '{"result":"ok"}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 2, completion_tokens: 3 }, id: 'r', model: 'm', created: 123 };
  const frames = chatFrames(['{"result":"ok"}']);
  const cases = [];
  for (const stream of [false, true]) {
    for (const providerOptions of [undefined, {}, { other: { a: 1 } }, { openai: { store: true, user: 'u' } }, null]) {
      for (const sampling of [false, true]) {
        const entry = { kind: 'choice', options: ['ok'], key: 'chat', id: 'gpt-4.1-mini', sampling,
          ...(stream ? { stream: true, frames } : { reply }) };
        if (providerOptions !== undefined) entry.providerOptions = providerOptions;
        cases.push(entry);
      }
    }
    for (const kind of ['choice', 'json']) {
      for (const meta of [{ name: 'n' }, { description: 'd' }, { name: 'n', description: 'd' },
        { name: '' }, { description: '' }]) {
        cases.push({ kind, ...(kind === 'choice' ? { options: ['ok'] } : {}), ...meta,
          key: 'chat', id: 'gpt-4.1-mini', ...(stream ? { stream: true, frames } : { reply }) });
      }
    }
    for (const kind of ['object', 'array']) {
      for (const meta of [{}, { name: 'n', description: 'd' }, { name: null, description: null },
        { name: null }, { description: null }, { name: null, description: 'd' },
        { name: 'n', description: null }, { name: '', description: '' }]) {
        const entry = { kind, schema: { type: 'object' }, ...meta, key: 'chat', id: 'gpt-4.1-mini',
          ...(stream ? { stream: true, frames: chatFrames([kind === 'object' ? '{"a":1}' : '{"elements":[{"a":1}]}']) }
            : { reply: { choices: [{ index: 0, message: { role: 'assistant',
              content: kind === 'object' ? '{"a":1}' : '{"elements":[{"a":1}]}' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 2, completion_tokens: 3 } } }) };
        cases.push(entry);
      }
    }
  }
  const headerCases = [undefined, {}, { 'X-A': ' one ', 'Content-TYPE': 'text/custom' }, [['X-A', '1'], ['x-a', '2'], ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']], { 'x-empty': '' }];
  const base = { key: 'chat', id: 'gpt-4.1-mini' };
  cases.push({ kind: 'choice', options: ['ok'], ...base, reply, plainStatus: true });
  for (const responseStatus of [undefined, 200, 299, 301, 404, 500, 599]) for (const headers of headerCases) {
    cases.push({ kind: 'choice', options: ['ok'], ...base, reply, responseStatus, headers });
  }
  const streams = [[{ kind: 'choice', options: ['ok', 'okay'] }, ['{"result":"', 'ok', 'a', 'y"}']], [{ kind: 'json' }, ['{"a":', '"🌎"', ',"b":[1,', '2]}', '  ']],
    [{ kind: 'object', schema: { type: 'object' } }, ['{', '"a":1}']], [{ kind: 'array', schema: { type: 'number' } }, ['{"elements":[1', ',2,', '3', ']}']],
    [{ kind: 'json' }, ['words']], [{ kind: 'json' }, ['']]];
  for (const [spec, chunks] of streams) for (const [i, headers] of headerCases.entries()) {
    cases.push({ ...spec, ...base, stream: true, frames: chatFrames(chunks), textInit: { ...(i ? { status: [200, 201, 202, 206, 404][i], statusText: ['', 'Fine', ' a b '][i % 3] } : {}), headers } });
    cases.push({ ...cases.at(-1), textInit: { ...cases.at(-1).textInit, pipe: true } });
  }
  const inputs = cases.map(entry => ({ op: 'object', ...entry }));
  const expected = new Map();
  for (const entry of inputs) expected.set(entry, JSON.parse(JSON.stringify(await captureStructuredObject(entry))));
  const projectStructured = trace => Array.isArray(trace) && trace[0] === 'object-stream'
    ? projectObjectStream(trace) : trace;
  compare('structured', inputs, entry => expected.get(entry), projectStructured);
}

const complexShape = {
  type: 'object',
  fields: [
    ['name', { type: 'scalar', kind: 'string' }, false],
    ['age', { type: 'scalar', kind: 'integer' }, true],
    ['score', { type: 'scalar', kind: 'number' }, true],
    ['active', { type: 'scalar', kind: 'boolean' }, false],
    ['nothing', { type: 'scalar', kind: 'null' }, false],
    ['kind', { type: 'literal', value: 'record' }, false],
    ['level', { type: 'choices', values: ['low', 'high'] }, false],
    ['maybe', { type: 'nullable', inner: { type: 'choices', values: ['x', 'y'] } }, false],
    ['tags', { type: 'array', items: { type: 'scalar', kind: 'string' } }, false],
    ['matrix', { type: 'array', items: { type: 'array', items: { type: 'scalar', kind: 'integer' } } }, false],
    ['branch', {
      type: 'union',
      choices: [
        {
          type: 'object',
          fields: [['a', { type: 'scalar', kind: 'string' }, false],
            ['shared', { type: 'scalar', kind: 'boolean' }, true]],
        },
        {
          type: 'object',
          fields: [['b', { type: 'scalar', kind: 'number' }, false]],
        },
        { type: 'scalar', kind: 'string' },
        { type: 'scalar', kind: 'null' },
      ],
    }, false],
    ['nested', {
      type: 'object',
      fields: [
        ['inner', { type: 'nullable', inner: complexShapeInner() }, true],
        ['list', { type: 'array', items: {
          type: 'union',
          choices: [{ type: 'scalar', kind: 'string' }, { type: 'scalar', kind: 'integer' }],
        } }, true],
      ],
    }, true],
  ],
};

function complexShapeInner() {
  return {
    type: 'object',
    fields: [
      ['deep', {
        type: 'union',
        choices: [
          { type: 'object', fields: [['left', { type: 'scalar', kind: 'string' }, true]] },
          { type: 'object', fields: [['right', { type: 'array', items: { type: 'choices', values: ['p', 'q'] } }, false]] },
        ],
      }, false],
    ],
  };
}

async function testShapeGaps(compareAsync) {
  const specs = [
    complexShape,
    { type: 'object', fields: [] },
    { type: 'scalar', kind: 'string' },
    { type: 'scalar', kind: 'number' },
    { type: 'scalar', kind: 'integer' },
    { type: 'scalar', kind: 'boolean' },
    { type: 'scalar', kind: 'null' },
    { type: 'literal', value: '' },
    { type: 'literal', value: '🌎' },
    { type: 'choices', values: ['a', 'b'] },
    { type: 'choices', values: ['a', 'a'] },
    { type: 'choices', values: ['🌎', '🌍', '太阳'] },
    { type: 'array', items: { type: 'scalar', kind: 'string' } },
    { type: 'array', items: { type: 'array', items: { type: 'scalar', kind: 'integer' } } },
    { type: 'nullable', inner: { type: 'array', items: { type: 'scalar', kind: 'boolean' } } },
    { type: 'union', choices: [{ type: 'scalar', kind: 'string' }, { type: 'scalar', kind: 'number' }] },
    { type: 'nullable', inner: { type: 'union', choices: [
      { type: 'scalar', kind: 'string' }, { type: 'scalar', kind: 'number' }] } },
    {
      type: 'object',
      fields: [
        ['opt', { type: 'scalar', kind: 'string' }, true],
        ['opt_null', { type: 'nullable', inner: { type: 'scalar', kind: 'integer' } }, true],
        ['strict_null', { type: 'nullable', inner: { type: 'scalar', kind: 'string' } }, false],
      ],
    },
  ];
  const scalar = kind => ({ type: 'scalar', kind }), list = { type: 'array', items: scalar('string') };
  const extended = [[{ type: 'constant', value: 5 }, [5, 5.5, '5', null]], [{ type: 'constant', value: -1.5 }, [-1.5, 1.5]], [{ type: 'constant', value: true }, [true, false, 1]],
    [{ type: 'constant', value: null }, [null, 0]], [{ type: 'constant', value: 'x' }, ['x', 'y']],
    [{ type: 'described', inner: scalar('string'), text: 'A name' }, ['a', 1]], [{ type: 'described', inner: { type: 'nullable', inner: scalar('number') }, text: '' }, [null, 1, 'a']],
    [{ type: 'nullable', inner: { type: 'described', inner: { type: 'choices', values: ['a', 'b'] }, text: 'Pick' } }, ['a', 'c', null]],
    [{ type: 'bounded', inner: scalar('number'), min: -0.5, max: 2.5 }, [-0.5, -0.6, 2.5, 2.6, '1']], [{ type: 'bounded', inner: scalar('integer'), min: 0 }, [0, -1, 1.5]],
    [{ type: 'bounded', inner: scalar('integer'), max: 3 }, [3, 4, -9]],
    [{ type: 'bounded', inner: list, min: 1, max: 2 }, [[], ['a'], ['a', 'b'], ['a', 'b', 'c'], [1]]], [{ type: 'bounded', inner: list, max: 0 }, [[], ['a']]]];
  const schemaCases = [...specs, ...extended.map(([shape]) => shape), { type: 'object', fields: [['a', { type: 'described', inner: scalar('string'), text: 'x' }, true]] }].map(shape => ({ op: 'schema', shape }));
  await compareAsync('structured', schemaCases, async ({ shape }) => {
    const validator = zodFromSpec(shape);
    return { as: await ai.asSchema(validator).jsonSchema, zod: await ai.zodSchema(validator).jsonSchema };
  });

  const complexTexts = [
    '',
    'null',
    '{}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":[],"matrix":[],"branch":"s"}',
    '{"name":"n","active":false,"nothing":null,"kind":"record","level":"high","maybe":null,"tags":["a","🌎"],"matrix":[[1,2],[3]],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{"a":"x"}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{"a":"x","shared":true,"extra":1}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{"shared":true}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{"b":1}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{"b":1,"a":"z"}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{"a":1}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":1}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":true}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":[]}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"x","tags":["a"],"matrix":[],"branch":{}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":null,"tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","maybe":"z","tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"mid","tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"other","level":"low","tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[1],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[[1.5]],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":1}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"inner":null}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"inner":{"deep":{"left":"l","x":1}}}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"inner":{"deep":{"right":["p","q","p"]}}}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"inner":{"deep":{"right":["p","x"]}}}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"inner":{"deep":{"right":[]}}}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"list":[1,"x",2]}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"list":[true]}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"nested":{"unknown":1}}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"age":9007199254740991}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"age":9007199254740992}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"age":1.0}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"age":1e2}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"score":-1.5}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"score":1e21}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"extra":{"a":[1,2]}}',
    '{"name":1,"active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":1,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":0,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"opt":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"opt_null":null}',
    '{"name":"n","active":true,"nothing":null,"kind":"record","level":"low","tags":[],"matrix":[],"branch":null,"opt":""}',
  ];
  const parseCases = [];
  for (const text of complexTexts) {
    parseCases.push({ op: 'output', kind: 'object', shape: complexShape, text, context: {} });
  }
  for (const spec of specs.slice(1)) {
    if (spec.type === 'object') {
      for (const text of ['', 'null', '{}', '[]', '{"x":1}', '{"x":{"y":2}}']) {
        parseCases.push({ op: 'output', kind: 'object', shape: spec, text, context: {} });
      }
      continue;
    }
    let values;
    if (spec.type === 'scalar') {
      values = spec.kind === 'integer' ? ['0', '1.0', '1e2', '-1', '1.5', '"1"', 'null', '9007199254740992']
        : spec.kind === 'number' ? ['0', '1.5', '1e2', '-1', '"1"', 'null']
          : spec.kind === 'string' ? ['""', '"x"', '1', 'null', '[]']
            : spec.kind === 'boolean' ? ['true', 'false', '0', 'null', '"true"']
              : ['null', '0', 'false', '"null"'];
    } else if (spec.type === 'literal') {
      values = ['"🌎"', '""', '"text"', 'null', '1'];
    } else if (spec.type === 'choices') {
      values = spec.values.map(v => JSON.stringify(v)).concat(['"z"', 'null', '1']);
    } else if (spec.type === 'array') {
      values = spec.items && spec.items.type === 'array'
        ? ['[]', '[[1]]', '[[1,2],[3]]', '[[1.5]]', '[1]', 'null', '{}']
        : ['[]', '["a"]', '["a","b"]', '[1]', 'null', '{}', '["a",1]'];
    } else if (spec.type === 'nullable') {
      values = ['null', 'true', 'false', '"x"', '[]', '[true]', '[1]', '{}'];
    } else {
      values = ['"x"', '1', '1.5', 'null', 'true', '[]', '{}'];
    }
    const wrapper = { type: 'object', fields: [['v', spec, false]] };
    for (const value of values) {
      parseCases.push({ op: 'output', kind: 'object', shape: wrapper, text: `{"v":${value}}`, context: {} });
    }
  }
  for (const [spec, values] of extended) for (const v of values)
    parseCases.push({ op: 'output', kind: 'object', shape: { type: 'object', fields: [['v', spec, false]] }, text: JSON.stringify({ v }), context: {} });
  await compareAsync('structured', parseCases, async entry => {
    return await resolveOutput(entry);
  });
}

async function testPartialGaps(compare) {
  const inputs = [];
  for (const text of [
    't', 'tr', 'tru', 'true', 'truee', 'true1', '$true',
    'f', 'fa', 'fal', 'fals', 'false', 'falsee', 'false1',
    'n', 'nu', 'nul', 'null', 'nulll', 'null1',
    '[t', '[tr', '[tru', '[true', '[false', '[nul', '[null',
    '{"a":t', '{"a":tr', '{"a":tru', '{"a":true', '{"a":false', '{"a":nul', '{"a":null',
    '{"a":true', '{"a":false', '{"a":null', '{"a":truex', '{"a":nullx',
    '-', '--', '-0', '-01', '-0.', '-.5', '0', '00', '01', '+1', '.', '.5', '1.', '1.e',
    '1e', '1e+', '1e-', '1e0', '1E+2', '1e2x', '1x', '[1x', '[1,,', '[1,,,', '[1,',
    '{"a":1,"a":2}', '{"a":1,"a":', '{"a":1,"b"', '{"a":}', '{:', '{,', '{a:1}',
    '', ' ', '  ', '\t', '\n', '\r\n',
    '\u00a0{}', '\u000b{}', '\u000c{}', '\ufeff{}', '{} \u00a0', '[1\u00a0]',
    '[\u00091\u000a]', '{\u000d"a"\u0009:\u000a1}', '\ufeff\u00a0[]',
    '"\\u0000"', '"\\u12', '"\\u123', '"\\u1234', '"\\u1234X', '"\\u123g"',
    '"\\x"', '"abc\\', '"abc\\u', '"\\uD83D\\uDE00"', '"\\uD83D\\uDE00',
    '{"\\uD83D\\uDE00":1}', '{"\\ud83d\\ude00":"x"}',
    '"\\/"', '"\\b\\f\\n\\r\\t"', '"caf\u00e9"', '"🌎"',
    '{"a":"emoji 🌍","b":{"k":[123,1.5e2,null,true,false,"x"]}}',
    '{"a":{"b":{"c":1', '[[[[', '[[[[1', '{"a":[1,2,{"b":', '[{"a":1},',
    '[{"a":1},]', '{"a":1,}', '{"a":1,,"b":2}', '{"a" 1}', '{"a"::1}',
    '{"__proto__":{"a":1}', '{"__proto__":1}', '{"\\u005f_proto__":1}',
    '{"constr\\u0075ctor":{"prototype":1}', '{"constructor":null}', '{"constructor":1}',
    '{"constructor":{}', '{"constructor":{"prototype":null}}', '{"a":{"constructor":{"prototype":1}}}',
    '[{"__proto__":1}]', '{"a":"\\u0000\\u001f"}', '{"a":"line\nbreak"}',
    '[]', '[1,2,3', '[1,2,3]', '[[1],[2,[3]]]', '{"a":[]}', '{"a":{}}', 'truefalse',
    'false true', 'null null', '1 2', '{} {}', '[] []', '"a" "b"',
  ]) inputs.push(text);
  for (const depth of [32, 64, 128, 256, 512, 768]) {
    inputs.push('['.repeat(depth) + '1');
    inputs.push('{"a":'.repeat(depth) + '1');
  }
  const expected = new Map();
  for (const text of inputs) {
    const { state, value } = await ai.parsePartialJson(text);
    expected.set(text, value === undefined ? { state } : { state, value });
  }
  compare('partial', inputs, text => expected.get(text));
}

async function testSmoothGaps(compareAsync) {
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const modes = {
    word: 'word', line: 'line', punctuation: /[!?]/g,
    emptyMatch: /(?:)/g, scalar: text => Array.from(text)[0],
    empty: () => '', invalid: () => 'invalid',
    segment: new Intl.Segmenter('ja', { granularity: 'grapheme' }),
  };
  async function paced({ chunks, mode, delayInMs, hideAt }) {
    const events = ['pace'];
    let now = 0;
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
      get visibilityState() { return now >= hideAt ? 'hidden' : 'visible'; },
    } });
    const chunking = modes[mode];
    if (chunking instanceof RegExp) chunking.lastIndex = 3;
    try {
      const transform = ai.smoothStream({ chunking, delayInMs, _internal: {
        async delay(ms) { await tick(); now += ms ?? 0; },
      } })({ tools: {} });
      for await (const part of ReadableStream.from(chunks).pipeThrough(transform)) {
        events.push(['write', [now, part]]);
      }
    } catch (error) {
      events.push(['error', { name: error.name, message: error.message }]);
    } finally {
      if (previous) Object.defineProperty(globalThis, 'document', previous);
      else delete globalThis.document;
    }
    if (chunking instanceof RegExp) chunking.lastIndex = 3;
    events.push(['time', now]);
    return events;
  }
  const delta = (text, id = 'a', type = 'text-delta', extra = {}) => ({ type, id, text, ...extra });
  const cases = [];
  for (const extra of [
    { extra: 1 }, { providerMetadata: false }, { providerMetadata: 0 },
    { providerMetadata: '' }, { providerMetadata: [] }, { providerMetadata: { x: 1 } },
    { providerMetadata: null },
  ]) {
    cases.push({ mode: 'word', delayInMs: null, chunks: [
      delta('a b ', 'a', 'text-delta', extra),
      { type: 'reasoning-delta', id: 'b', text: 'c d ', providerMetadata: { y: 2 } },
    ] });
  }
  cases.push({ mode: 'word', delayInMs: null, chunks: [
    delta('a '), { type: 'step-start', extra: 1 }, { type: null }, {}, delta('b '),
  ] });
  for (const id of [null, 5, true, { x: 1 }, ['a']]) {
    cases.push({ mode: 'word', delayInMs: null, chunks: [{ type: 'text-delta', id, text: 'a b ' }] });
  }
  for (const text of [null, 5, true, {}, [], ['a', null, ['b']], '']) {
    cases.push({ mode: 'word', delayInMs: null, chunks: [{ type: 'text-delta', id: 'a', text }] });
    cases.push({ mode: 'word', delayInMs: null, chunks: [
      { type: 'text-delta', id: 'a', text }, { type: 'text-delta', id: 'a', text: ' tail ' },
    ] });
  }
  cases.push({ mode: 'word', delayInMs: null, chunks: [{ type: 'text-delta', id: 'a' }] });
  cases.push({ mode: 'word', delayInMs: null, chunks: [
    { type: 'text-delta', id: 'a', text: 'a ' },
    { type: 'text-delta', id: 'a', text: '', providerMetadata: { x: 1 } },
    { type: 'text-delta', id: 'a', text: 'b ' },
  ] });
  for (const mode of ['word', 'line', 'scalar', 'segment', 'punctuation']) {
    cases.push({ mode, delayInMs: null, chunks: [
      delta(' \t\n a\r\n\t b  '), delta('c!?d\n', 'b', 'reasoning-delta'), delta('e '),
    ] });
  }
  await compareAsync('smooth-live', cases, paced);
}

async function testMockGaps(compareAsync) {
  const cases = [];
  const paramsList = [
    'one', null, 0, false, '', [1, { a: 2 }], { q: 'x', n: null, nested: { list: [3] } },
  ];
  for (const version of ['v3', 'v4']) {
    for (const method of ['doGenerate', 'doStream']) {
      for (const provider of [undefined, '', 'custom.provider', 'provider 🌎']) {
        for (const modelId of [undefined, '', 'custom-id', 'model 🌍']) {
          if ((provider === undefined) !== (modelId === undefined)) continue;
          const base = { op: 'mock', version, method, calls: paramsList };
          if (provider !== undefined) base.provider = provider;
          if (modelId !== undefined) base.modelId = modelId;
          for (const reply of [
            undefined,
            { mode: 'fixed', value: null },
            { mode: 'fixed', value: false },
            { mode: 'fixed', value: 'single' },
            { mode: 'fixed', value: [1, 2] },
            { mode: 'fixed', value: { ok: true, nested: { a: [1] } } },
            { mode: 'sequence', values: [1, 'two', { three: 3 }, null, false] },
            { mode: 'sequence', values: ['only', 'second'] },
            { mode: 'echo' },
            { mode: 'wrap' },
            { mode: 'fail' },
          ]) {
            cases.push({ ...base, ...(reply ? { reply } : {}) });
          }
        }
      }
      for (const urlConfig of [
        undefined,
        { supportedUrls: {} },
        { supportedUrls: null },
        { supportedUrls: { 'image/*': ['https'] } },
        { supportedUrls: [] },
        { supportedUrls: 'urls' },
        { supportedUrls: false },
        { supportedUrlsMode: 'function' },
      ]) {
        for (const reply of [{ mode: 'fixed', value: 'ok' }, { mode: 'wrap' }, { mode: 'fail' }]) {
          cases.push({ op: 'mock', version, method, calls: ['one', { a: 1 }], ...urlConfig, reply });
        }
      }
    }
  }
  await compareAsync('structured', cases, async entry => {
    const Model = entry.version === 'v3' ? MockLanguageModelV3 : MockLanguageModelV4;
    const options = {};
    if ('provider' in entry) options.provider = entry.provider;
    if ('modelId' in entry) options.modelId = entry.modelId;
    if ('supportedUrls' in entry) options.supportedUrls = entry.supportedUrls;
    else if (entry.supportedUrlsMode === 'function') {
      options.supportedUrls = () => ({ 'image/*': ['https'] });
    }
    const method = entry.method;
    const reply = entry.reply;
    if (reply?.mode === 'fixed') {
      options[method] = Array.isArray(reply.value) ? () => reply.value : reply.value;
    } else if (reply?.mode === 'sequence') options[method] = reply.values;
    else if (reply?.mode === 'echo') options[method] = value => value;
    else if (reply?.mode === 'wrap') options[method] = value => ({ wrapped: value });
    else if (reply?.mode === 'fail') options[method] = () => { throw new Error('test'); };
    const model = new Model(options);
    const results = [];
    for (const param of entry.calls) {
      try {
        const value = await model[method](param);
        results.push(value === undefined ? null : JSON.parse(JSON.stringify(value)));
      } catch (error) {
        results.push(reply?.mode === 'fail' ? 'error' : `${error.name}: ${error.message}`);
      }
    }
    const other = method === 'doGenerate' ? 'doStream' : 'doGenerate';
    const metadata = {
      provider: await model.provider,
      modelId: await model.modelId,
      specificationVersion: await model.specificationVersion,
      supportedUrls: await model.supportedUrls,
    };
    const urls = await model.supportedUrls;
    return JSON.parse(JSON.stringify({
      results,
      calls: model[method + 'Calls'] ?? [],
      otherCalls: model[other + 'Calls'] ?? [],
      metadata,
      urls,
    }));
  });
}

export async function testStructuredGaps(compare, compareAsync) {
  await testOutputGaps(compareAsync);
  await testStreamObjectGaps(compareAsync);
  await testObjectGaps(compare, compareAsync);
  await testShapeGaps(compareAsync);
  await testPartialGaps(compare);
  await testSmoothGaps(compareAsync);
  await testMockGaps(compareAsync);
}
