import assert from 'node:assert/strict';
import * as ai from 'ai';
import { z } from 'zod';

function zodFromSpec(spec) {
  switch (spec.type) {
    case 'scalar': {
      if (spec.kind === 'integer') return z.number().int();
      if (spec.kind === 'number') return z.number();
      return z[spec.kind]();
    }
    case 'literal': return z.literal(spec.value);
    case 'choices': return z.enum(spec.values);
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

export async function testStructuredGaps(compare, compareAsync) {
  await testOutputGaps(compareAsync);
}
