import * as ai from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { diagnostic, withRetryClock } from './retry.mjs';

const failure = error => ({ name: error.name, ...diagnostic(error) });
const turn = () => new Promise(resolve => setImmediate(resolve));

const run = {
  embed: ({ values, ...options }) => ai.embed({ ...options, value: values[0] }),
  embedMany: options => ai.embedMany(options),
  rerank: ({ values, ...options }) => ai.rerank({ ...options, query: 'q', documents: values }),
  image: ({ values, ...options }) => ai.generateImage({ ...options, prompt: 'p', n: values.length, maxImagesPerCall: 1 }),
};
const invoke = { embed: 'doEmbed', embedMany: 'doEmbed', rerank: 'doRerank', image: 'doGenerate' };
const outcome = {
  embed: result => result.embedding,
  embedMany: result => result.embeddings,
  rerank: result => result.ranking,
  image: result => result.images.map(image => image.base64),
};

/**
 * One operation over scripted replies, `replies[group][attempt]`. The model honours the abort signal as the providers do.
 * In a parallel call `turn` fixes the order in which the replies arrive, and only the number of calls is traced.
 */
async function mediaCall(input) {
  const { family, parallel } = input;
  const trace = ['media'];
  const record = (name, value) => { if (!parallel) trace.push([name, value]); };
  const stop = new AbortController();
  const abort = () => stop.abort(new DOMException('The operation was aborted.', 'AbortError'));
  if (input.abort === 'before') abort();
  const attempts = input.values.map(() => 0);
  let sent = 0, done = 0;
  const call = async params => {
    params.abortSignal?.throwIfAborted();
    sent++;
    const group = family === 'image' ? parallel ? sent - 1 : 0 : input.values.indexOf(params.values?.[0] ?? input.values[0]);
    const reply = input.replies[group][attempts[group]++];
    record('call', [group, attempts[group] - 1]);
    if (input.abort === `during-${sent}` || input.abort === `after-${sent}`) abort();
    if (input.abort === `during-${sent}`) params.abortSignal.throwIfAborted();
    if (reply.turn !== undefined) {
      while (done < reply.turn) await turn();
      await turn();
      await turn();
      done = reply.turn + 1;
    }
    if (reply.error) throw new ai.APICallError({ url: 'mock', requestBodyValues: {}, ...reply.error });
    if (family === 'image') return { images: reply.empty ? [] : ['AAE='], warnings: [], response: { modelId: 'm', timestamp: new Date(0), headers: {} } };
    if (family === 'rerank') return { ranking: [{ index: reply.empty ? 9 : 0, relevanceScore: 0.5 }] };
    return { embeddings: reply.empty ? [] : params.values.map(() => [group, 1]), usage: { tokens: 1 }, warnings: [] };
  };
  const model = { specificationVersion: 'v4', provider: 'mock', modelId: 'm', [invoke[family]]: call,
    ...(family === 'embedMany' ? { maxEmbeddingsPerCall: 1, supportsParallelCalls: !!parallel } : {}) };
  return withRetryClock(0, async waits => {
    const push = waits.push.bind(waits);
    waits.push = ms => {
      record('wait', ms);
      if (input.abort === 'waiting') queueMicrotask(abort);
      return push(ms);
    };
    const event = (name, value) => () => record(name, value);
    const values = family === 'embed' ? input.values.slice(0, 1) : input.values;
    try {
      const result = await run[family]({ model, values, maxRetries: input.maxRetries, abortSignal: stop.signal,
        ...(input.maxParallelCalls === undefined ? {} : { maxParallelCalls: input.maxParallelCalls }),
        telemetry: { integrations: {
          onEmbedStart: ({ values }) => record('onEmbedStart', values), onEmbedEnd: ({ values }) => record('onEmbedEnd', values),
          onRerankStart: event('onRerankStart', null), onRerankEnd: event('onRerankEnd', null),
          onError: ({ error }) => record('onError', error instanceof DOMException ? { name: error.name } : error),
        } } });
      trace.push(['result', outcome[family](result)]);
    } catch (error) {
      trace.push(['error', failure(error)]);
    }
    // Calls that lost the race still finish in the background.
    for (let i = 0; i < 40; i++) await turn();
    if (parallel) trace.push(['calls', sent]);
    return trace;
  });
}

const refused = (statusCode, message = 'busy') => ({ error: { statusCode, message, responseHeaders: { 'retry-after-ms': '17' } } });

function mediaCallCases() {
  const cases = [];
  const ok = {}, busy = refused(429), bad = refused(400, 'bad');
  const aborts = [undefined, 'before', 'during-1', 'during-2', 'after-1', 'after-2', 'waiting'];
  for (const family of ['embed', 'embedMany', 'rerank', 'image']) {
    const add = extra => cases.push({ op: 'media-call', family, values: ['a'], maxRetries: 2, ...extra });
    for (const abort of aborts) for (const maxRetries of [0, 2]) {
      for (const replies of [[ok, ok], [busy, ok], [busy, busy, busy], [bad], [{ empty: true }, ok, ok]]) add({ abort, maxRetries, replies: [replies] });
    }
    if (family !== 'embedMany') continue;
    for (const abort of [...aborts, 'during-3', 'after-3']) {
      for (const replies of [[[ok], [ok], [ok]], [[ok], [busy, ok], [ok]], [[ok], [bad], [ok]], [[ok], [{ empty: true }], [ok]]]) add({ abort, values: ['a', 'b', 'c'], replies });
    }
  }
  // Every order of arrival. The failure that arrives first is reported, wherever it stands in the input.
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const family of ['embedMany', 'image']) for (const order of orders) {
    for (const failed of [[], [0, 1], [1, 2], [0, 1, 2]]) {
      cases.push({ op: 'media-call', family, parallel: true, values: ['a', 'b', 'c'], maxRetries: 0,
        replies: order.map((turn, i) => [failed.includes(i) ? { ...refused(400 + i, `bad ${i}`), turn } : { turn }]) });
    }
    if (family === 'embedMany') cases.push({ op: 'media-call', family, parallel: true, values: ['a', 'b', 'c'], maxRetries: 0,
      replies: order.map((turn, i) => [{ ...(i ? { empty: true } : refused(400)), turn }]) });
  }
  // A fractional limit groups the calls by its running total, so a failure ends the call after a different number of requests.
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  for (const maxParallelCalls of [0.1, 0.5, 1, 1.5, 2, 2.5, 3.25, 6.5, 7, 9.5]) for (let bad = 0; bad <= names.length; bad++) {
    cases.push({ op: 'media-call', family: 'embedMany', parallel: true, values: names, maxRetries: 0, maxParallelCalls,
      replies: names.map((_, i) => [i === bad ? refused(400) : {}]) });
  }
  for (const abort of ['before', 'after-1']) cases.push({ op: 'media-call', family: 'embedMany', parallel: true, abort,
    values: ['a', 'b', 'c'], maxRetries: 0, maxParallelCalls: 1, replies: [[ok], [ok], [ok]] });
  return cases;
}

const plain = value => JSON.parse(JSON.stringify(value));

/** uploadFile without a media type, or with one that is not a string. */
async function uploadType(input) {
  let sent;
  const fetch = async (url, init) => {
    const body = Buffer.from(await new Request(url, init).arrayBuffer()).toString('latin1');
    sent = /Content-Type: ([^\r]*)/i.exec(body)[1];
    return new Response(JSON.stringify({ id: 'file-1' }), { headers: { 'content-type': 'application/json' } });
  };
  const api = input.provider === 'openai' ? createOpenAI({ apiKey: 'synthetic', fetch }) : createAnthropic({ apiKey: 'synthetic', fetch });
  const result = await ai.uploadFile({ api, data: Uint8Array.from(input.bytes), mediaType: input.mediaType });
  return ['upload-type', sent, plain(result.mediaType)];
}

const ascii = text => [...Buffer.from(text)];
const signatures = [
  [71, 73, 70, 56, 55, 97], [71, 73, 70, 56, 57, 97], [71, 73, 70, 56, 56, 97], [137, 80, 78, 71], [137, 80, 78], [255, 216], [255],
  [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBP')], [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')], [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('AVI ')], ascii('RIFF'),
  [66, 77, 1, 2, 3, 4, 0, 0, 0, 0], [66, 77, 1, 2, 3, 4, 0, 0, 0, 1], [73, 73, 42, 0], [77, 77, 0, 42],
  [0, 0, 0, 28, ...ascii('ftypavif')], [0, 0, 0, 24, ...ascii('ftypheic')], [0, 0, 0, 24, ...ascii('ftypisom')], [0, 0, 1, 24, ...ascii('ftypisom')], [0, 0, 0, 24, ...ascii('free')],
  ascii('%PDF-1.7'), ascii('%PD'), [255, 240], [255, 241], [255, 248], [255, 249], [255, 251], [255, 250], [255, 243], [255, 242], [255, 227], [255, 226], [255, 224],
  ascii('OggS'), ascii('fLaC'), [64, 21, 0, 0], [26, 69, 223, 163], [73, 68, 51, 3, 0, 0, 0, 0, 0, 1, 0, 255, 251], [73, 68, 51, 3, 0, 0, 0, 0, 0, 1, 0, 137, 80, 78, 71],
  [73, 68, 51, 3, 0, 0, 0, 0, 0, 1], [73, 68, 51, 3, 0, 0, 0, 0, 0, 50, 0, 255, 251],
  ascii('hello'), ascii('a\tb\r\nc'), [104, 105, 0], [104, 27, 105], [127], [200, 201], ascii('{"a":1}'), [0], [11],
  [...new Array(511).fill(65), 0], [...new Array(512).fill(65), 0], [...new Array(600).fill(65)],
];

/** The media type of a generated OpenAI image: the format named in the reply, or the image's signature. */
async function imageType(input) {
  const fetch = async () => new Response(JSON.stringify(input.reply), { headers: { 'content-type': 'application/json' } });
  const { image } = await ai.generateImage({ model: createOpenAI({ apiKey: 'synthetic', fetch }).image('gpt-image-1'), prompt: 'p',
    ...(input.outputFormat ? { providerOptions: { openai: { outputFormat: input.outputFormat } } } : {}) });
  return ['image-type', image.mediaType, image.base64];
}

/** createDownload over a fetch that throws. */
async function downloadFailure(input) {
  const trace = ['download-fail'];
  const fetch = async url => {
    const fault = input.faults[new URL(url).pathname.slice(1)];
    if (fault?.kind === 'abort') throw new DOMException('The operation was aborted.', 'AbortError');
    if (fault?.kind === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
    if (fault?.kind === 'api') throw new ai.APICallError({ message: 'refused', url: 'mock', requestBodyValues: {}, statusCode: 502 });
    if (fault?.kind === 'download') throw new ai.DownloadError({ url: 'inner', statusCode: 404, statusText: 'Missing' });
    return new Response(Uint8Array.from([65]), { headers: { 'content-type': 'text/plain' } });
  };
  const download = ai.createDownload({ fetch });
  const url = path => new URL('https://example.com/' + path);
  try {
    const result = input.many ? await download(input.many.map(path => ({ url: url(path), isUrlSupportedByModel: false }))) : await download({ url: url(input.path) });
    trace.push(['result', [result].flat().length]);
  } catch (error) {
    trace.push(['error', failure(error)]);
  }
  return trace;
}

export async function testMediaGaps(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    const calls = mediaCallCases();
    for (let i = 0; i < calls.length; i += 80) await compareAsync('model-gaps', calls.slice(i, i + 80), mediaCall);
    await compareAsync('model-gaps', ['openai', 'anthropic'].flatMap(provider => signatures.flatMap(bytes =>
      [undefined, null].map(mediaType => ({ op: 'upload-type', provider, bytes, mediaType })))), uploadType);
    const image = (bytes, format, outputFormat) => ({ op: 'image-type', outputFormat,
      reply: { data: [{ b64_json: Buffer.from(bytes).toString('base64') }], ...(format === undefined ? {} : { output_format: format }) } });
    await compareAsync('model-gaps', [
      ...signatures.map(bytes => image(bytes)),
      ...[null, 'png', 'jpeg', 'jpg', 'webp', 'gif', 'svg', 'avif', 'PNG', ''].flatMap(format => [undefined, 'png', 'svg'].flatMap(outputFormat =>
        [[255, 216, 255], [66, 77, 1, 2, 3, 4, 0, 0, 0, 0], [1, 2, 3]].map(bytes => image(bytes, format, outputFormat)))),
      image([255, 216], undefined, 'svg'), image([1], undefined, 'webp'),
    ], imageType);
    const kinds = ['abort', 'timeout', 'api', 'download'];
    await compareAsync('model-gaps', [
      ...kinds.map(kind => ({ op: 'download-fail', path: 'a', faults: { a: { kind } } })),
      ...kinds.flatMap(first => kinds.map(second => ({ op: 'download-fail', many: ['ok', 'a', 'b'], faults: { a: { kind: first }, b: { kind: second } } }))),
    ], downloadFailure);
  } finally {
    if (old === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = old;
  }
}
