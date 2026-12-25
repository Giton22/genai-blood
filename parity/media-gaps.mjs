import * as ai from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGateway, GatewayError } from '@ai-sdk/gateway';
import { createOpenAI } from '@ai-sdk/openai';
import { createXai } from '../bridge/node_modules/@ai-sdk/xai/dist/index.js';
import { problem } from './provider-jobs.mjs';
import { diagnostic, withRetryClock } from './retry.mjs';
import { withDeployment } from './service-gaps.mjs';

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
    ...(family === 'embedMany' ? { maxEmbeddingsPerCall: input.limitless ? undefined : 1, supportsParallelCalls: !!parallel } : {}) };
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
      for (const replies of [[ok, ok], [busy, ok], [busy, busy, busy], [bad], [{ empty: true }, ok, ok], [busy, { empty: true }, ok]]) add({ abort, maxRetries, replies: [replies] });
    }
    if (family !== 'embedMany') continue;
    for (const abort of [...aborts, 'during-3', 'after-3']) {
      for (const replies of [[[ok], [ok], [ok]], [[ok], [busy, ok], [ok]], [[ok], [bad], [ok]], [[ok], [{ empty: true }], [ok]]]) add({ abort, values: ['a', 'b', 'c'], replies });
      // Without a limit, one call takes every value.
      for (const replies of [[ok, ok], [busy, ok], [bad]]) add({ abort, limitless: true, values: ['a', 'b', 'c'], replies: [replies] });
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

const soundCallNames = { speech: 'doGenerate', transcription: 'doGenerate', skill: 'uploadSkill' };

/**
 * generateSpeech, transcribe or uploadSkill over a provider that returns its `replies` in order. Audio is base64 text on both sides.
 * With `url` the audio has an address. The provider answers it from `native` in order, and the default download gets `files` in order.
 */
async function soundCall(input) {
  const { family } = input;
  const trace = ['sound'];
  const stop = new AbortController();
  const abort = () => stop.abort(new DOMException('The operation was aborted.', 'AbortError'));
  if (input.abort === 'before') abort();
  let sent = 0, asked = 0, fetched = 0;
  const readUrl = async ({ abortSignal, audio, ...params }) => {
    abortSignal.throwIfAborted();
    trace.push(['url', plain({ ...params, audio: audio instanceof URL ? String(audio) : 'no URL' })]);
    const reply = input.native[asked++];
    if (reply?.error) throw new ai.APICallError({ url: 'mock', requestBodyValues: {}, ...reply.error });
    return structuredClone(reply ?? undefined);
  };
  const fetch = async (url, init) => {
    trace.push(['fetch', String(url)]);
    const file = input.files[fetched++];
    if (input.abort === 'fetching') abort();
    init.signal?.throwIfAborted();
    return new Response(Buffer.from(file.audio ?? '', 'base64'), { status: file.status ?? 200, statusText: file.statusText ?? '', headers: file.type === undefined ? {} : { 'content-type': file.type } });
  };
  const call = async ({ abortSignal, ...params }) => {
    abortSignal?.throwIfAborted();
    const reply = input.replies[sent++];
    trace.push(['call', plain({ ...params, ...(params.audio ? { audio: Buffer.from(params.audio).toString('base64') } : {}) })]);
    if (input.abort === `during-${sent}` || input.abort === `after-${sent}`) abort();
    if (input.abort === `during-${sent}`) abortSignal.throwIfAborted();
    if (reply.error) throw new ai.APICallError({ url: 'mock', requestBodyValues: {}, ...reply.error });
    return { ...structuredClone(reply), ...(input.bytes ? { audio: new Uint8Array(Buffer.from(reply.audio, 'base64')) } : {}) };
  };
  const model = { specificationVersion: input.version ?? 'v4', provider: 'mock', modelId: 'm', [soundCallNames[family]]: call, ...(input.native ? { doGenerateFromUrl: readUrl } : {}) };
  const saved = globalThis.fetch;
  return withRetryClock(0, async waits => {
    const push = waits.push.bind(waits);
    waits.push = ms => {
      trace.push(['wait', ms]);
      if (input.abort === 'waiting') queueMicrotask(abort);
      return push(ms);
    };
    try {
      const options = { ...input.options, ...(family === 'skill' ? { api: model } : { model, abortSignal: stop.signal }) };
      if (family === 'speech') {
        const { audio, ...result } = await (input.old ? ai.experimental_generateSpeech : ai.generateSpeech)(options);
        trace.push(['result', plain({ audio: { base64: audio.base64, mediaType: audio.mediaType, format: audio.format }, ...result })]);
      } else if (family === 'transcription') {
        const audio = Buffer.from(input.audio, 'base64');
        const download = async () => ({ data: new Uint8Array(audio), mediaType: input.contentType });
        const forms = { text: input.audio, buffer: audio, array: new Uint8Array(audio).buffer };
        if (input.url) globalThis.fetch = fetch;
        trace.push(['result', plain(await (input.old ? ai.experimental_transcribe : ai.transcribe)({ ...options, ...(input.url ? { audio: new URL(input.url) }
          : input.contentType === undefined ? { audio: forms[input.form] ?? new Uint8Array(audio) } : { audio: new URL('https://example.com/a'), download }) }))]);
      } else {
        trace.push(['result', plain(await ai.uploadSkill(options))]);
      }
    } catch (error) {
      trace.push(['error', plain(failure(error))]);
    } finally {
      globalThis.fetch = saved;
    }
    return trace;
  });
}

function soundCallCases() {
  const cases = [];
  const busy = refused(429), bad = refused(400, 'bad');
  const response = { timestamp: '1970-01-01T00:00:00.000Z', modelId: 'm-1', headers: { 'x-id': '1' }, body: { ok: true } };
  const base64 = bytes => Buffer.from(bytes).toString('base64');
  const warning = { type: 'unsupported', feature: 'speed', details: 'not here' };
  const spoken = { audio: base64([1, 2, 3]), warnings: [], response };
  const heard = { text: 'hi', segments: [], language: undefined, durationInSeconds: undefined, warnings: [], response };
  const speech = (reply, extra = {}) => cases.push({ op: 'sound-call', family: 'speech', options: { text: 'Hi' }, replies: [reply], ...extra });
  const transcription = (reply, extra = {}) => cases.push({ op: 'sound-call', family: 'transcription', audio: base64([1, 2]), options: {}, replies: [reply], ...extra });

  for (const audio of ['', null, undefined]) for (const extra of [{}, { response: { timestamp: response.timestamp, modelId: 'm' } }, { warnings: [warning] }]) speech({ ...spoken, audio, ...extra });
  for (const text of ['', null, undefined]) for (const extra of [{}, { response: { timestamp: response.timestamp, modelId: 'm' } }, { warnings: [warning] }]) transcription({ ...heard, text, ...extra });
  for (const extra of [{ warnings: [warning, { type: 'other', message: 'x' }] }, { providerMetadata: null }, { providerMetadata: {} }, { providerMetadata: { mock: { id: 1, none: null } } },
    { usage: { inputTokens: 3 } }, { extra: 1 }, { response: { ...response, headers: undefined } }]) {
    speech({ ...spoken, ...extra });
    transcription({ ...heard, ...extra });
  }
  const part = { text: 'hi', startSecond: 0, endSecond: 1.5 };
  for (const extra of [{ segments: [part, { ...part, text: '', extra: null }] }, { words: [] }, { words: [part] }, { language: 'en' }, { language: '' }, { durationInSeconds: 0 }, { durationInSeconds: 1.25 }]) transcription({ ...heard, ...extra });

  // The audio's own signature comes first, then the response header, then the requested format.
  const headers = [undefined, {}, { 'content-type': 'audio/ogg' }, { 'Content-Type': ' Audio/WAV ; codecs=1' }, { 'content-type': 'application/json' }, { 'content-type': '' },
    { 'content-type': 'audio/' }, { 'content-type': 'audio/a/b' }, { 'content-type': 'audio/mpeg' }];
  for (const bytes of [[1, 2, 3], [255, 251, 1], [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')]]) for (const header of headers) for (const outputFormat of [undefined, 'wav']) {
    speech({ ...spoken, audio: base64(bytes), response: { ...response, headers: header } }, { options: { text: 'Hi', outputFormat } });
  }
  for (const outputFormat of ['mp3', 'MP3', ' PCM ', 'audio/pcm', 'audio/L16', 'l16', 'audio/mulaw', 'alaw', 'audio/alaw', 'opus', 'aac', 'flac', 'pcm', 'pcm_16000', 'mp3_44100_128', 'ulaw_8000', 'audio/ogg', 'audio/', 'x', '', 'wav_1', 'linear16', 'mulaw', 'webm', 'm4a', 'ogg']) {
    speech(spoken, { options: { text: 'Hi', outputFormat } });
  }
  for (const audio of [[], [1, 2], [255, 251, 1], ascii('OggS'), [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')]]) {
    for (const contentType of [undefined, 'audio/ogg', 'Audio/FLAC; x=1', 'audio/*', 'audio/', 'audio', 'application/octet-stream', '', 'audio/a/b']) transcription(heard, { audio: base64(audio), contentType });
  }

  for (const extra of [{ voice: 'alloy', instructions: 'slow', speed: 1.25, language: 'en', outputFormat: 'wav' }, { voice: '', instructions: '', speed: 0, language: '' }, { text: '' },
    { headers: { 'X-One': '1', 'user-agent': 'mine' } }, { providerOptions: { mock: { a: [1, null] } } }]) speech(spoken, { options: { text: 'Hi', ...extra } });
  for (const options of [{ timestampGranularities: [] }, { timestampGranularities: ['word', 'segment'] }, { headers: { 'X-One': '1', 'user-agent': 'mine' } }, { providerOptions: { mock: { a: [1, null] } } }]) transcription(heard, { options });

  for (const abort of [undefined, 'before', 'during-1', 'during-2', 'after-1', 'after-2', 'waiting']) for (const maxRetries of [0, 2]) {
    for (const start of [[], [busy], [busy, busy, busy], [bad]]) {
      speech(spoken, { abort, options: { text: 'Hi', maxRetries }, replies: [...start, spoken] });
      transcription(heard, { abort, options: { maxRetries }, replies: [...start, heard] });
    }
    speech(spoken, { abort, options: { text: 'Hi', maxRetries }, replies: [busy, { ...spoken, audio: '' }, spoken] });
    transcription(heard, { abort, options: { maxRetries }, replies: [busy, { ...heard, text: null }, heard] });
  }

  for (const version of ['v1', 'v2', 'v3', 'v4', 'v5', '']) {
    speech(spoken, { version });
    for (const timestampGranularities of [undefined, [], ['word']]) for (const warnings of [[], [warning]])
      transcription({ ...heard, warnings }, { version, options: { ...(timestampGranularities ? { timestampGranularities } : {}) } });
    transcription(heard, { version, options: { timestampGranularities: ['word'], maxRetries: 2 }, replies: [busy, { ...heard, text: null }] });
  }
  for (const reply of [spoken, { ...spoken, audio: '' }, busy]) speech(reply, { old: true, options: { text: 'Hi', voice: 'alto', maxRetries: 0 } });
  for (const reply of [heard, { ...heard, text: null }, busy]) transcription(reply, { old: true, options: { timestampGranularities: ['word'], maxRetries: 0 } });
  for (const bytes of [[], [1], [255, 251, 1], [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')], [73, 68, 51, 4, 0, 0, 0, 0, 0, 2, 0, 0, 255, 251]]) {
    speech({ ...spoken, audio: base64(bytes) }, { bytes: true });
    speech({ ...spoken, audio: base64(bytes) });
    for (const form of ['text', 'buffer', 'array']) transcription(heard, { form, audio: base64(bytes) });
  }

  // Audio at an address: the provider reads it, or the default download does.
  const file = { audio: base64([255, 251, 1]), type: 'audio/ogg' }, gone = { status: 404, statusText: 'Not Found' };
  const at = (native, files, extra = {}) => transcription(heard, { url: 'https://example.com/a b?c=1#d', ...(native ? { native } : {}), files, ...extra });
  for (const url of ['https://example.com', 'http://example.com/A', 'HTTPS://EXAMPLE.com/%41', 'data:audio/wav;base64,AQI=', 'ftp://example.com/a', 'https://localhost/a', 'https://10.0.0.1/a'])
    for (const native of [undefined, [heard]]) at(native, [file], { url });
  for (const options of [{}, { timestampGranularities: ['word'] }, { timestampGranularities: [] }, { headers: { 'X-A': '1' } }, { providerOptions: { mock: { a: 1 } } }])
    for (const native of [undefined, [heard], [null]]) for (const version of ['v3', 'v4', 'v9']) at(native, [file], { options, version });
  for (const type of [undefined, '', 'audio/ogg; x=1', 'Audio/FLAC', 'audio/*', 'text/plain']) for (const audio of [[], [1, 2], [255, 251, 1]]) for (const native of [undefined, [null]]) at(native, [{ audio: base64(audio), type }]);
  for (const abort of [undefined, 'before', 'fetching', 'waiting', 'during-1', 'after-1']) for (const maxRetries of [0, 2]) {
    const settle = (native, files, replies = [heard]) => at(native, files, { abort, options: { maxRetries }, replies });
    for (const files of [[file], [gone]]) for (const replies of [[heard], [busy, heard], [busy, bad], [{ ...heard, text: null }]]) {
      settle(undefined, files, replies);
      settle([null], files, replies);
      settle([busy, null], files, replies);
    }
    for (const native of [[busy, heard], [bad], [busy, busy, busy], [{ ...heard, text: null }], [{ ...heard, text: '', warnings: [warning] }]]) settle(native, [file]);
  }

  // A skill is uploaded once, and the provider's result is returned as it is.
  const stored = { providerReference: { mock: 's' }, warnings: [] };
  const files = [{ path: 'SKILL.md', data: { type: 'data', data: base64(ascii('hello')) } }];
  for (const [options, reply] of [
    [{}, stored], [{ displayTitle: 'T' }, stored], [{ displayTitle: '' }, stored], [{ files: [] }, stored], [{ providerOptions: { mock: { a: 1 } } }, stored],
    [{ files: [...files, { path: 'ref/a.txt', data: { type: 'data', data: '' } }] }, stored],
    [{}, { ...stored, displayTitle: 'T', name: 'n', description: '', latestVersion: '1', warnings: [warning], providerMetadata: { mock: { createdAt: null, updatedAt: null } } }],
    [{}, { ...stored, displayTitle: null, name: null, description: null, latestVersion: null, providerMetadata: null }], [{}, busy], [{}, bad],
  ]) cases.push({ op: 'sound-call', family: 'skill', options: { files, ...options }, replies: [reply] });
  return cases;
}

// Zod and V8 word the reason why a reply is refused, so only its kind and its value count.
function refusedReply(value) {
  if (Array.isArray(value)) return value.map(refusedReply);
  if (value === null || typeof value !== 'object') return value;
  if (value.name === 'AI_TypeValidationError') return { name: value.name, value: value.value };
  if (value.name === 'AI_JSONParseError') return { name: value.name, text: value.text };
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, refusedReply(item)]));
}

// JSON leaves out the message of an error, also of the errors that caused it.
function chain(error) {
  if (GatewayError.isInstance(error)) return problem(error);
  const view = failure(error);
  if (error.name === 'InvalidCharacterError') view.code = error.code;
  if (error.cause instanceof Error) view.cause = chain(error.cause);
  for (const [i, item] of (error.errors ?? []).entries()) view.errors[i] = chain(item);
  if (error.lastError) view.lastError = chain(error.lastError);
  return view;
}

// The provider's own suffix names the JS runtime, so it is cut.
function mediaHeaders(url, init) {
  // fetch itself gives a form its content type.
  const { headers } = init.body instanceof FormData ? new Request(url, { method: init.method, headers: init.headers, body: init.body }) : init;
  const fields = Object.fromEntries(new Headers(headers));
  fields['user-agent'] = (fields['user-agent'] ?? '').replace(/ ?ai-sdk[-/].*$/, '');
  if (!fields['user-agent']) delete fields['user-agent'];
  if (fields['content-type']?.startsWith('multipart/')) fields['content-type'] = 'multipart/form-data';
  return fields;
}

async function sentBody(url, init) {
  if (!(init.body instanceof FormData)) return init.body === undefined ? null : JSON.parse(init.body);
  // The form as it is sent, so that names and types are what the server reads.
  const request = new Request(url, init);
  const boundary = /boundary=(.*)$/.exec(request.headers.get('content-type'))[1];
  return Buffer.from(await request.arrayBuffer()).toString('latin1').split(`--${boundary}`).slice(1, -1).map(part => Buffer.from(part, 'latin1').toString('base64'));
}

// The same bytes in each form that uploadFile and uploadSkill accept.
const uploadForms = {
  bytes: bytes => Uint8Array.from(bytes),
  base64: bytes => Buffer.from(bytes).toString('base64'),
  data: bytes => ({ type: 'data', data: Uint8Array.from(bytes) }),
  dataText: bytes => ({ type: 'data', data: Buffer.from(bytes).toString('base64') }),
  text: bytes => ({ type: 'text', text: Buffer.from(bytes).toString() }),
};

/** generateSpeech and transcribe through the Gateway, and uploads through the providers' own endpoints. It traces requests, delays and the result. */
const nativeMedia = input => withDeployment(input.observability, () => nativeCall(input));

async function nativeCall(input) {
  const { family } = input;
  const trace = ['native-media'];
  const stop = new AbortController();
  const abort = () => stop.abort(new DOMException('The operation was aborted.', 'AbortError'));
  let sent = 0;
  const fetch = async (url, init) => {
    init.signal?.throwIfAborted();
    const reply = input.replies[sent++];
    trace.push(['request', { url: String(url), headers: mediaHeaders(url, init), body: await sentBody(url, init) }]);
    if (input.abort === `during-${sent}`) { abort(); init.signal.throwIfAborted(); }
    return new Response(reply.body, { status: reply.status ?? 200, statusText: reply.statusText ?? '', headers: { 'content-type': 'application/json', ...reply.headers } });
  };
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [1234])); } };
  try {
    return await withRetryClock(1234, async waits => {
      const push = waits.push.bind(waits);
      waits.push = ms => {
        trace.push(['wait', ms]);
        if (input.abort === 'waiting') queueMicrotask(abort);
        return push(ms);
      };
      try {
        const make = { gateway: createGateway, openai: createOpenAI, anthropic: createAnthropic, xai: createXai }[input.provider];
        const api = make({ apiKey: 'synthetic', fetch, ...input.settings });
        if (family === 'speech') {
          const { audio, ...result } = await ai.generateSpeech({ model: api.speech(input.model), abortSignal: stop.signal, ...input.options });
          trace.push(['result', plain({ audio: { base64: audio.base64, mediaType: audio.mediaType, format: audio.format }, ...result })]);
        } else if (family === 'transcription') {
          trace.push(['result', plain(await ai.transcribe({ model: api.transcription(input.model), abortSignal: stop.signal, audio: Uint8Array.from(input.bytes), ...input.options }))]);
        } else if (family === 'file') {
          trace.push(['result', plain(await ai.uploadFile({ api, data: uploadForms[input.form ?? 'bytes'](input.bytes), abortSignal: stop.signal, ...input.options }))]);
        } else {
          const files = input.options.files.map(file => input.form ? { ...file, data: uploadForms[input.form]([...Buffer.from(file.data.data, 'base64')]) } : file);
          trace.push(['result', plain(await ai.uploadSkill({ api, ...input.options, files }))]);
        }
      } catch (error) {
        trace.push(['error', plain(chain(error))]);
      }
      return trace;
    });
  } finally {
    globalThis.Date = RealDate;
  }
}

function nativeMediaCases() {
  const cases = [];
  const json = (body, extra) => ({ body: JSON.stringify(body), ...extra });
  const base64 = bytes => Buffer.from(bytes).toString('base64');
  const values = [undefined, null, '', 'x', 0, 1.5, true, [], {}, ['x'], [{}], { mock: null }, { mock: {} }, { mock: { id: 1 } }];
  const warnings = [{ type: 'unsupported', feature: 'f' }, { type: 'unsupported', feature: 'f', details: 'd', extra: 1 }, { type: 'compatibility', feature: 'f', details: 'd' }, { type: 'deprecated', setting: 's', message: 'm' },
    { type: 'other', message: 'm' }, { type: 'other' }, { type: 'unsupported', feature: 'f', details: null }, { type: 'new', message: 'm' }, null, 'x'];
  const refusals = [...[400, 401, 403, 404, 408, 409, 424, 429, 500, 503].map(status => json({ error: { message: 'no', type: 'invalid_request_error', code: null, param: null } }, { status, statusText: 'No' })),
    ...['authentication_error', 'invalid_request_error', 'rate_limit_exceeded', 'model_not_found', 'not_found', 'failed_dependency', 'forbidden', 'internal_server_error', 'other', null].map(type =>
      json({ type: 'error', error: { message: 'no', type, code: 'c', param: { modelId: 'm' } }, generationId: 'gen_1' }, { status: 418, statusText: 'Teapot' })),
    json({ error: 'plain' }, { status: 400, statusText: 'Bad' }), json({ code: 'c1', error: 'coded' }, { status: 400 }), { body: 'oops', status: 502, statusText: 'Bad Gateway' }, { body: '', status: 500 }, { body: 'oops' }, { body: '' }, json(null), json([])];
  const busy = json({ error: { message: 'busy', type: 'rate_limit_exceeded' } }, { status: 429, headers: { 'retry-after-ms': '17' } });

  const spoken = { audio: base64([1, 2, 3]) }, heard = { text: 'hi' };
  for (const audio of ['AQ', 'AQI', 'AQI==', 'A Q I =', '-_8=', 'é', '//uQ', '//uQ\n', '////=', 'T2dnUw', 'A'.repeat(4001)]) cases.push({ op: 'native-media', provider: 'gateway', model: 'm', family: 'speech', options: { text: 'Hi', maxRetries: 0 }, replies: [json({ audio })] });
  const part = { text: 'hi', startSecond: 0, endSecond: 1.5 };
  for (const [family, ok, base] of [['speech', spoken, { text: 'Hi' }], ['transcription', heard, {}]]) {
    const add = (reply, options = {}, extra = {}) => cases.push({ op: 'native-media', provider: 'gateway', model: 'openai/m-1', family, bytes: [1, 2], options: { maxRetries: 0, ...base, ...options }, replies: [reply].flat(), ...extra });
    for (const key of family === 'speech' ? ['audio', 'usage', 'providerMetadata', 'warnings'] : ['text', 'segments', 'words', 'language', 'durationInSeconds', 'usage', 'providerMetadata', 'warnings']) {
      for (const value of values) add(json({ ...ok, [key]: value }));
    }
    for (const warning of warnings) add(json({ ...ok, warnings: [warning] }));
    for (const reply of refusals) add(reply);
    add(json({ ...ok, extra: 1, response: { x: 1 } }, { headers: { 'X-Reply': '1', 'content-type': 'audio/ogg' } }));
    for (const headers of [undefined, {}, { 'X-One': '1', 'user-agent': 'mine' }, { authorization: 'Bearer own', 'ai-model-id': 'other', 'ai-gateway-auth-method': 'oidc' }]) {
      for (const settings of [undefined, { headers: { 'x-one': 'set', 'x-two': '2' } }, { baseURL: 'https://gateway.example/v4/ai/' }]) {
        add(json(ok), { headers }, { settings });
        add(refusals[1], { headers }, { settings });
      }
    }
    // A function on Vercel tells the Gateway where it runs.
    for (const observability of [{ deploymentId: 'd1' }, { deploymentId: 'd1', environment: 'preview', region: 'iad1', requestId: 'r1', projectId: 'p1' }])
      for (const headers of [undefined, { 'ai-o11y-deployment-id': 'own' }]) { add(json(ok), { headers }, { observability }); add(refusals[1], { headers }, { observability }); }
    for (const providerOptions of [{}, { openai: { a: [1, null, 'é'] } }, { gateway: { order: ['a'] } }]) add(json(ok), { providerOptions });
    for (const model of ['m', 'xai/grok', 'spacexai/grok']) add(json(ok), {}, { model });
    for (const abort of [undefined, 'during-1', 'during-2', 'waiting']) for (const maxRetries of [0, 1, 2]) for (const start of [[busy], [busy, busy, busy], [busy, refusals[0]], [{ body: 'oops' }]]) add([...start, json(ok)], { maxRetries }, { abort });
  }
  const speech = (options, reply = json(spoken)) => cases.push({ op: 'native-media', provider: 'gateway', model: 'm', family: 'speech', options: { text: 'Hi', maxRetries: 0, ...options }, replies: [reply] });
  for (const key of ['voice', 'outputFormat', 'instructions', 'language']) for (const value of ['', 'x', 'é "q"']) speech({ [key]: value });
  for (const speed of [0, 1, 1.25, -1]) speech({ speed });
  speech({ text: '' });
  const transcription = (options, reply, extra) => cases.push({ op: 'native-media', provider: 'gateway', model: 'xai/grok', family: 'transcription', bytes: [1, 2], options: { maxRetries: 0, ...options }, replies: [json(reply)], ...extra });
  for (const segments of [[part], [{ ...part, extra: 1 }], [{ ...part, startSecond: '0' }], [{ text: 'x' }]]) for (const key of ['segments', 'words']) transcription({}, { ...heard, [key]: segments });
  for (const timestampGranularities of [[], ['word']]) transcription({ timestampGranularities }, { ...heard, warnings: [warnings[0]] });
  for (const model of ['xai/grok', 'spacexai/grok', 'openai/m', 'xai']) for (const name of ['xai', 'spacexai', 'openai']) for (const diarize of [true, false, 'yes']) {
    for (const body of [heard, { ...heard, extra: [{ words: [{ speaker: 0 }] }] }, { ...heard, extra: { speaker: null } }]) transcription({ providerOptions: { [name]: { diarize } } }, body, { model });
  }
  for (const bytes of [[], [255, 251, 1], ascii('OggS')]) transcription({}, heard, { bytes });

  // Uploads go to the provider's own endpoint, once.
  const stored = { openai: { id: 'f', bytes: 2, created_at: 1700000000, filename: 's.txt', purpose: 'assistants' },
    xai: { id: 'f', bytes: 2, created_at: 1700000000, expires_at: 1700086400, filename: 's.txt', purpose: '' },
    anthropic: { id: 'f', type: 'file', filename: 's.txt', mime_type: 'text/plain', size_bytes: 2, created_at: '2024-01-02T03:04:05Z', downloadable: false } };
  for (const provider of ['openai', 'anthropic', 'xai']) {
    const add = (options, reply = json(stored[provider]), extra = {}) => cases.push({ op: 'native-media', provider, family: 'file', bytes: [104, 105], options, replies: [reply], ...extra });
    for (const mediaType of [undefined, 'text/plain', 'Application/PDF', 'x']) for (const filename of [undefined, 'a.txt', 'b "c".txt']) add({ mediaType, filename });
    for (const headers of [{}, { 'X-One': '1', 'user-agent': 'mine' }, { authorization: 'Bearer own', 'anthropic-beta': 'own' }]) for (const reply of [undefined, refusals[0]]) add({ filename: 'a.txt', headers }, reply);
    for (const reply of refusals) add({ filename: 'a.txt', providerOptions: { openai: { purpose: 'batch', expiresAfter: 3600 }, xai: { expiresAfter: 3600, teamId: 't' } } }, reply);
    for (const key of Object.keys(stored[provider])) for (const value of values.slice(0, 9)) add({ filename: 'a.txt' }, json({ ...stored[provider], [key]: value }));
    for (const options of [{}, { purpose: 'vision' }, { purpose: '' }, { expiresAfter: 3600 }, { teamId: 't' }, { extra: 1 }]) add({ filename: 'a.txt', providerOptions: { [provider]: options } });
    add({ filename: 'a.txt' }, json(stored[provider]), { abort: 'during-1' });
    for (const form of Object.keys(uploadForms)) for (const bytes of [[], ascii('hello'), ascii('%PDF-1.7'), [195, 169, 10], ascii('a\0b'), ...(form === 'text' ? [] : [[137, 80, 78, 71], [0, 255, 254]])]) {
      for (const mediaType of [undefined, 'text/csv']) add({ mediaType, filename: 'a.txt', providerOptions: { [provider]: { expiresAfter: 3600 } } }, json(stored[provider]), { bytes, form });
    }
    if (provider === 'xai') continue;
    const skill = provider === 'openai' ? { id: 's', name: 'n', created_at: 1700000000 } : { id: 's', source: 'custom', created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06Z' };
    const files = [{ path: 'SKILL.md', data: { type: 'data', data: base64(ascii('hello')) } }, { path: 'ref/é.txt', data: { type: 'data', data: base64([0, 255]) } }];
    const upload = (options, ...replies) => cases.push({ op: 'native-media', provider, family: 'skill', options: { files, ...options }, replies });
    for (const displayTitle of [undefined, 'T', '']) for (const reply of [json(skill), ...refusals]) upload({ displayTitle }, reply);
    const texts = [{ path: 'SKILL.md', data: { type: 'data', data: base64(ascii('---\nname: é\n---')) } }, { path: 'empty.txt', data: { type: 'data', data: '' } }];
    for (const form of Object.keys(uploadForms)) cases.push({ op: 'native-media', provider, family: 'skill', form, options: { files: texts, displayTitle: 'T' }, replies: [json(skill)] });
    if (provider === 'anthropic') for (const version of [json({ type: 'v', skill_id: 's', name: 'vn' }), json({ type: 'v' }), ...refusals]) upload({ displayTitle: 'T' }, json({ ...skill, latest_version: 'v 1' }), version);
  }
  return cases;
}

/** uploadSkill or uploadFile through a provider whose reply lacks fields or has the wrong types. A rejected reply has no result. */
async function skillReply(input) {
  const fetch = async (url, init) => new Response(JSON.stringify(init?.body ? input.reply : input.version), { headers: { 'content-type': 'application/json' } });
  const api = input.provider === 'openai' ? createOpenAI({ apiKey: 'synthetic', fetch }) : createAnthropic({ apiKey: 'synthetic', fetch });
  try {
    if (input.file) return ['skill-reply', plain(await ai.uploadFile({ api, data: Uint8Array.from([104, 105]), mediaType: 'text/plain', filename: 'a.txt' }))];
    return ['skill-reply', plain(await ai.uploadSkill({ api, displayTitle: 'T', files: [{ path: 'SKILL.md', data: Uint8Array.from([104, 105]) }] }))];
  } catch (error) {
    if (!ai.APICallError.isInstance(error) || !ai.TypeValidationError.isInstance(error.cause)) throw error;
    return ['skill-reply', 'invalid'];
  }
}

function skillReplyCases() {
  const values = [undefined, null, '', 'x', '2024-01-02T03:04:05Z', 0, 1700000000, 1.5, true, [], {}];
  const openai = { id: 's', name: 'n', description: 'd', default_version: '1', latest_version: '2', created_at: 1700000000, updated_at: 1700000100 };
  const anthropic = { id: 's', display_title: 't', name: 'n', description: 'd', latest_version: '1', source: 'custom', created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06Z' };
  const version = { type: 'skill_version', skill_id: 's', name: 'vn', description: 'vd' };
  const openaiFile = { id: 'f', object: 'file', bytes: 2, created_at: 1700000000, filename: 's.txt', purpose: 'assistants', status: 'processed', expires_at: 1700086400 };
  const anthropicFile = { id: 'f', type: 'file', filename: 's.txt', mime_type: 'text/plain', size_bytes: 2, created_at: '2024-01-02T03:04:05Z', downloadable: true, expires_at: '2024-01-03T04:05:06Z' };
  const each = (row, make) => Object.keys(row).flatMap(key => values.map(value => make({ ...row, [key]: value })));
  return [
    ...each(openaiFile, reply => ({ op: 'skill-reply', file: true, provider: 'openai', reply })),
    ...each(anthropicFile, reply => ({ op: 'skill-reply', file: true, provider: 'anthropic', reply })),
    ...each(openai, reply => ({ op: 'skill-reply', provider: 'openai', reply })),
    ...each(anthropic, reply => ({ op: 'skill-reply', provider: 'anthropic', reply, version })),
    ...each(version, version => ({ op: 'skill-reply', provider: 'anthropic', reply: anthropic, version })),
    ...[[], null, 'x', 1].flatMap(reply => [{ op: 'skill-reply', provider: 'openai', reply }, { op: 'skill-reply', provider: 'anthropic', reply, version },
      { op: 'skill-reply', provider: 'anthropic', reply: anthropic, version: reply }]),
  ];
}

const streamCalls = { speech: ai.experimental_streamSpeech, transcribe: ai.streamTranscription, translate: ai.streamSpeechTranslation };
const oldStreamCalls = { transcribe: ai.experimental_streamTranscribe, translate: ai.experimental_streamTranslate };

/**
 * One streamed media call over a scripted model that honours the abort signal. Live input audio
 * reaches a Blood provider from its own source, so the audio is not traced.
 */
async function mediaRun(input) {
  const trace = ['media-run'];
  const stop = new AbortController();
  const abort = () => stop.abort(new DOMException('The operation was aborted.', 'AbortError'));
  if (input.cancelAfter === 0) abort();
  const refusal = () => new ai.APICallError({ message: 'busy', url: 'mock', requestBodyValues: {}, statusCode: 429 });
  const doStream = async ({ abortSignal, audio, text, ...params }) => {
    if (!input.deaf) abortSignal.throwIfAborted();
    trace.push(['call', plain({ ...params, ...(text ? { text: await Array.fromAsync(text) } : {}) })]);
    if (input.refused) throw refusal();
    const parts = [...input.parts];
    return { response: input.response, stream: new ReadableStream({
      async pull(controller) {
        await turn();
        if (abortSignal.aborted && !input.deaf) controller.error(abortSignal.reason);
        else if (!parts.length) controller.close();
        else if (parts[0].type === 'break') controller.error(refusal());
        else controller.enqueue(structuredClone(Array.isArray(parts[0].audio) ? { ...parts[0], audio: Uint8Array.from(parts.shift().audio) } : parts.shift()));
      },
    }, { highWaterMark: 0 }) };
  };
  const model = { specificationVersion: input.version ?? 'v4', provider: 'mock', modelId: 'm', ...(input.unsupported ? {} : { doStream }) };
  let seen = 0, result;
  try {
    result = (input.old ? oldStreamCalls : streamCalls)[input.family]({ ...input.options, model, audio: new ReadableStream(), abortSignal: stop.signal,
      onError: ({ error }) => { trace.push(['onError', error]); }, _internal: { currentDate: () => new Date(0) } });
    for await (const part of result.fullStream) {
      // Parts that were read before the abort can still arrive.
      if (stop.signal.aborted) continue;
      trace.push(['part', part.audio instanceof Uint8Array ? { ...part, audio: Array.from(part.audio) } : part]);
      if (++seen === input.cancelAfter) abort();
    }
    const summary = {};
    for (const key of Object.keys(result)) if (!key.endsWith('Stream')) summary[key] = await result[key];
    trace.push(['result', plain(summary)]);
  } catch (error) {
    trace.push(['error', error instanceof Error || error instanceof DOMException ? plain(failure(error)) : error]);
  }
  // Each value of the result that is known by the end, also when the call failed.
  const known = {};
  for (const key of result ? Object.keys(result).filter(key => !key.endsWith('Stream')) : []) await result[key].then(value => { known[key] = value; }, () => {});
  const { warnings, ...complete } = plain(known);
  if (warnings) trace.push(['warnings', warnings]);
  if (Object.keys(complete).length) trace.push(['finish', complete]);
  return trace;
}

// The SDK starts onError in a later microtask than the part. Its promises give the last warnings and the last result.
const splitErrors = trace => [trace.filter(([name]) => !['onError', 'warnings', 'finish'].includes(name)), trace.filter(([name]) => name === 'onError'),
  ...['warnings', 'finish'].map(name => trace.filter(([event]) => event === name).at(-1) ?? null)];

function mediaRunCases() {
  const cases = [];
  const pcm = { type: 'audio/pcm', rate: 24000 };
  const start = { type: 'stream-start', warnings: [{ type: 'other', message: 'w' }] };
  const families = {
    speech: [{ text: 'Hi' }, [{ type: 'audio', id: 'a', audio: 'AQI=', audioFormat: pcm }, { type: 'audio', audio: 'Aw==', audioFormat: pcm, providerMetadata: { x: { n: 1 } } }],
      { type: 'finish', usage: { seconds: 1 }, providerMetadata: { x: { y: 1 } } },
      [{ text: [] }, { text: '' }, { text: ['a', { text: 'b', voice: 'v', providerOptions: { x: { a: 1 } } }, { text: '', voice: '' }, { text: 'c', voice: null, providerOptions: null }] },
        { voice: 'alto', outputFormat: { type: 'audio/mpeg' }, instructions: 'slow', speed: 1.5, language: 'en' }, { voice: '', instructions: '', speed: 0, language: '' }]],
    transcribe: [{ inputAudioFormat: pcm }, [{ type: 'transcript-delta', id: '1', delta: 'h' }, { type: 'transcript-partial', id: '1', text: 'hi' }, { type: 'transcript-final', id: '1', text: 'hi', startSecond: 0 }],
      { type: 'finish', text: 'hi', segments: [{ text: 'hi', startSecond: 0, endSecond: 1 }], language: 'en', durationInSeconds: 1 }, [{ inputAudioFormat: { type: 'audio/pcmu' } }]],
    translate: [{ inputAudioFormat: pcm, targetLanguage: 'fr' }, [{ type: 'source-transcript-delta', delta: 'h' }, { type: 'output-text-delta', delta: 's' }, { type: 'audio', audio: 'AQI=', audioFormat: pcm }],
      { type: 'finish', sourceText: 'hi', outputText: 'salut', durationInSeconds: 1, usage: { inputTokens: 1 } }, [{ sourceLanguage: 'en', outputAudioFormat: pcm }, { sourceLanguage: '' }]],
  };
  for (const [family, [basic, body, finish, extras]] of Object.entries(families)) {
    const add = (parts, extra = {}, options = {}) => cases.push({ op: 'media-run', family, options: { ...basic, ...options }, parts, ...extra });
    const whole = [start, ...body, finish];
    const shared = [{}, { headers: { 'X-A': ' 1 ', 'User-Agent': 'app' } }, { headers: {} }, { providerOptions: {} }, { providerOptions: { mock: { a: [1, null] } } }, { includeRawChunks: true }, { includeRawChunks: false }];
    for (const options of [...shared, ...extras]) add(whole, {}, options);
    for (const response of [{}, { timestamp: '2020-01-01T00:00:00.000Z', modelId: 'served', headers: { h: '1' }, body: { b: 1 } }, { modelId: 'served' }, { headers: { h: '1' } }, { timestamp: null, modelId: null, headers: null, body: null }]) {
      add(whole, { response });
      add([start, { type: 'response-metadata', modelId: 'late', headers: { z: '2' } }, ...body, finish], { response });
      add([start], { response });
    }
    const fault = { type: 'error', error: { message: 'odd', code: 5 } };
    for (const parts of [[], [start], [finish], [...body, finish], [start, ...body], [start, fault], [start, ...body, fault], [start, fault, ...body, finish], [fault, fault, ...body, finish],
      [{ type: 'break' }], [start, body[0], { type: 'break' }], [...whole, { type: 'break' }], [start, fault, { type: 'break' }], [start, { type: 'raw', rawValue: { a: 1 } }, ...body, finish]]) add(parts);
    add(whole, { refused: true });
    if (family !== 'translate') add(whole, { unsupported: true });
    for (const version of ['v1', 'v2', 'v3', 'v5']) for (const unsupported of family === 'translate' ? [false] : [false, true]) add(whole, { version, unsupported });
    if (family !== 'speech') for (const parts of [whole, [start], [start, fault, ...body, finish]]) add(parts, { old: true });
    // Later parts replace earlier ones, and a result stays valid when the stream breaks after it.
    const later = { type: 'stream-start', warnings: [] };
    for (const parts of [[start, later, ...body, finish], [...body, finish, start], [...whole, later], [...whole, { ...finish, providerMetadata: { x: { y: 2 } } }], [...whole, fault], [...body, finish, { type: 'break' }],
      [...whole, { type: 'response-metadata', modelId: 'last' }], [...whole, ...body], [...body, finish, fault, { type: 'break' }]]) add(parts);
    for (const audio of [[], [1, 2]]) for (const providerMetadata of [undefined, null, {}]) add([start, { type: 'audio', audio, audioFormat: pcm, providerMetadata }, finish]);
    for (const key of Object.keys(finish)) if (key !== 'type') for (const value of ['segments', 'usage', 'providerMetadata'].includes(key) ? [undefined, null] : [undefined, null, '', 0]) add([start, ...body, { ...finish, [key]: value }]);
    for (const cancelAfter of [0, 1, 2]) add(whole, { cancelAfter });
    // Speech also ends when the model itself does not listen to the abort.
    if (family === 'speech') for (const cancelAfter of [1, 2]) add(whole, { cancelAfter, deaf: true });
    // Parts that the call does not know, also those of the other calls.
    for (const odd of [{ type: 'odd', a: 1 }, { type: 'transcript-delta', id: '1', delta: 'x' }, { type: 'output-text-delta', delta: 'x' }, { type: 'audio', audio: 'AQI=', audioFormat: pcm }])
      for (const parts of [[start, odd, finish], [start, ...body, odd, finish], [...whole, odd], [start, fault, odd]]) add(parts);
    for (const audio of ['A', '*']) for (const first of [start, fault]) add([first, { type: 'audio', audio, audioFormat: pcm }, finish]);
    // Each field of the metadata replaces only itself.
    const known = { timestamp: '2020-01-01T00:00:00.000Z', modelId: 'served', headers: { h: '1' }, body: { b: 1 } };
    for (const field of [{ timestamp: '2021-01-01T00:00:00.000Z' }, { modelId: 'late' }, { headers: { z: '2' } }, { body: { c: 1 } }, {}, { timestamp: null, modelId: null, headers: null, body: null }])
      for (const response of [undefined, known]) { add([start, { type: 'response-metadata', ...field }, ...body, finish], { response }); add([start, { type: 'response-metadata', ...field }], { response }); }
  }
  return cases;
}

export async function testMediaGaps(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    const calls = mediaCallCases();
    for (let i = 0; i < calls.length; i += 80) await compareAsync('model-gaps', calls.slice(i, i + 80), mediaCall);
    const sounds = soundCallCases();
    for (let i = 0; i < sounds.length; i += 80) await compareAsync('model-gaps', sounds.slice(i, i + 80), soundCall);
    await compareAsync('model-gaps', skillReplyCases(), skillReply);
    await compareAsync('model-gaps', mediaRunCases(), mediaRun, splitErrors);
    const native = nativeMediaCases();
    // The Gateway's schemas are Blood's own, so their reasons are compared as well.
    for (const [rows, projection] of [[native.filter(row => row.provider === 'gateway')], [native.filter(row => row.provider !== 'gateway'), refusedReply]]) {
      for (let i = 0; i < rows.length; i += 80) await compareAsync('model-gaps', rows.slice(i, i + 80), nativeMedia, projection);
    }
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
