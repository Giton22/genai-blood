// Speech and transcription of the Gateway over a WebSocket. The real SDK runs against a scripted socket.
import * as ai from 'ai';
import { createGateway } from '@ai-sdk/gateway';
import { gatewayLogin, oidcToken, problem, withOidc } from './provider-jobs.mjs';

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const turn = () => new Promise(resolve => setImmediate(resolve));

async function streamReference(input) {
  const socket = [], parts = [], caller = new AbortController();
  const abort = () => caller.abort(new DOMException('The operation was aborted.', 'AbortError'));
  if (input.aborted) abort();
  class StagedSocket {
    readyState = 1; steps = [...input.steps]; sent = 0;
    constructor(url, protocols, { headers }) {
      socket.push({ url: String(url), protocols, headers });
      setImmediate(async () => {
        if (input.refused) { this.onerror({}); this.onclose({ code: 1006 }); return; }
        this.onopen({});
        while (this.steps.length && !this.closed) {
          const step = this.steps[0];
          for (let waited = 0; this.sent < (step.after ?? 0) && !this.closed; waited++) { if (waited > 3000) throw Error(`stuck ${JSON.stringify(input)}`); await turn(); }
          // A failed send closes the socket before the step.
          await turn();
          if (this.closed) return;
          this.steps.shift();
          if (step.broken) this.onerror({});
          else if (step.abort) abort();
          else if (step.close) this.onclose(step.close);
          else this.onmessage({ data: step.raw ?? JSON.stringify(step.send) });
          await turn();
        }
        if (!this.closed) this.onclose({});
      });
    }
    send(data) {
      if (input.failWrite === this.sent) throw new Error('WebSocket failed to send');
      this.sent++;
      socket.push(typeof data === 'string' ? JSON.parse(data) : { bytes: data.length, first: data[0], last: data.at(-1) });
    }
    close(code) { this.closed = true; socket.push(`close ${code ?? 1005}`); }
  }
  const { model, headers, baseURL, observability: _observability, ...login } = input.gateway;
  const api = createGateway({ ...gatewayLogin(login), baseURL, webSocket: StagedSocket,
    headers: headers && Object.fromEntries(headers.map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()])) });
  const pieces = [...(input.audio ?? [])];
  const audio = new ReadableStream({ async pull(controller) {
    const piece = pieces.shift();
    if (piece === undefined) controller.close();
    else if (piece === 'fail') throw new Error('The live audio failed');
    else if (piece !== 'hold') controller.enqueue(Uint8Array.from({ length: piece }, (_, i) => i % 251));
    else await new Promise(() => {});
  } }, { highWaterMark: 0 });
  const speech = input.family === 'speech';
  const options = { ...input.options, abortSignal: caller.signal, model: speech ? api.speech(model) : api.transcription(model) };
  let end, result;
  try {
    result = speech ? ai.experimental_streamSpeech({ ...options, onError: ({ error }) => { parts.push({ onError: plain(problem(error)) }); } }) : ai.streamTranscription({ ...options, audio });
    for await (const part of result.fullStream) {
      parts.push(plain(part.audio instanceof Uint8Array ? { ...part, audio: Array.from(part.audio) } : part.error instanceof Error ? { ...part, error: problem(part.error) } : part));
    }
    const summary = {};
    for (const key of Object.keys(result)) if (!key.endsWith('Stream')) summary[key] = await result[key];
    end = { result: plain(summary) };
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw error;
    end = { error: plain(problem(error)) };
  }
  // The warnings stay known when the call fails later. The SDK reads them only after its stream.
  await result?.warnings.then(warnings => { parts.push({ warnings }); }, () => {});
  await turn();
  return { socket, parts, end };
}

// The clock is not part of the comparison. A date from the server is.
const dated = value => typeof value === 'string' && (value.startsWith('1970-01-01T00') || Math.abs(Date.now() - Date.parse(value)) < 3_600_000) ? 'now' : value;
export function projectStream(value) {
  const row = JSON.parse(JSON.stringify(value), (key, item) => key === 'timestamp' ? dated(item) : item);
  // Blood gives the subprotocols as the header that carries them.
  const [opened, ...frames] = row.socket;
  if (Array.isArray(opened?.headers)) {
    const headers = Object.fromEntries(opened.headers.map(line => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
    const { 'sec-websocket-protocol': protocols, ...rest } = headers;
    row.socket = [{ url: opened.url, protocols: protocols.split(', '), headers: rest }, ...frames];
  }
  // The rest of the user agent names the runtime.
  const about = row.socket[0]?.headers;
  if (about?.['user-agent']) about['user-agent'] = about['user-agent'].replace(/ ?ai-sdk[-/].*$/, '');
  // The warnings are a promise in the SDK, and it starts onError in a later microtask than the part. So both have no place between the parts.
  const known = row.parts.filter(part => part.warnings && !part.type), errors = row.parts.filter(part => 'onError' in part);
  return { ...row, parts: row.parts.filter(part => !known.includes(part) && !errors.includes(part)), errors, warnings: known.at(-1)?.warnings };
}

export function streamCases() {
  const cases = [], pcm = { type: 'audio/pcm', rate: 24000 };
  const sound = { type: 'audio', id: 'a', audio: 'AQI=', audioFormat: pcm }, started = { type: 'stream-start', warnings: [{ type: 'other', message: 'w' }] };
  const heard = { type: 'transcript-final', id: '1', text: 'hi', startSecond: 0, endSecond: 1 };
  const kinds = { speech: { model: 'openai/tts-1', options: { text: [{ text: 'Hi' }] }, parts: [sound], finish: { type: 'finish', usage: { inputCharacters: 2 }, providerMetadata: { x: { y: 1 } } } },
    transcribe: { model: 'openai/whisper-1', options: { inputAudioFormat: pcm }, parts: [heard], audio: [4], finish: { type: 'finish', text: 'hi', segments: [{ text: 'hi', startSecond: 0, endSecond: 1 }], language: 'en', durationInSeconds: 1 } } };
  for (const [family, kind] of Object.entries(kinds)) {
    const frames = { speech: 3, transcribe: 3 }[family];
    const add = (steps, { gateway, options, ...extra } = {}) => cases.push({ kind: 'media-socket', family, gateway: { model: kind.model, ...gateway }, options: { ...kind.options, ...options },
      ...(kind.audio && { audio: kind.audio }), steps, ...extra });
    const send = (part, after) => ({ send: part, ...(after !== undefined && { after }) });
    const whole = [send(started, frames), ...kind.parts.map(part => send(part)), send(kind.finish)];
    add(whole);
    // Address, login and headers.
    for (const gateway of [{ model: 'a b/ü+&' }, { team: 'team_1' }, { team: '' }, { key: '' , oidc: oidcToken }, { key: '' }, { baseURL: 'https://example.invalid/v4/ai/' }, { baseURL: 'http://localhost:3000/ai' },
      { headers: ['X-A: 1', 'authorization: Bearer own'] }, { headers: ['Authorization: Basic x'] }, { headers: ['Content-Type: text/x', 'ai-model-id: other'] }, { headers: ['x-vercel-ai-gateway-team: ours'] }]) add(whole, { gateway });
    for (const headers of [{ 'X-Call': '1' }, { Authorization: 'Bearer call' }, { 'ai-gateway-auth-method': 'oidc' }]) add(whole, { options: { headers } });
    // The first frame.
    for (const options of [{ providerOptions: {} }, { providerOptions: { gateway: { byok: { openai: [{ apiKey: 'synthetic' }] }, order: ['a'] } } }, { includeRawChunks: true }, { includeRawChunks: false }, ...(family === 'speech'
      ? [{ voice: 'v', outputFormat: pcm, instructions: 'slow', speed: 1.5, language: 'en' }, { voice: '', instructions: '', speed: 0, language: '' }] : [{ inputAudioFormat: { type: 'audio/pcmu' } }])]) add(whole, { options });
    // The input: sizes at the limits, parts without text, voices and options.
    if (family === 'speech') {
      const text = (parts, count) => add([send(started, count), send(sound), send(kind.finish)], { options: { text: parts } });
      text([], 2);
      text([{ text: '' }], 2);
      for (const extra of [{ voice: 'v' }, { providerOptions: { x: { turn: true } } }, { voice: 'v', providerOptions: { x: { turn: true } } }]) { text([{ text: '', ...extra }, { text: 'b' }], 4); text([{ text: 'x'.repeat(8193), ...extra }], 4); }
      for (const [word, count] of [['x'.repeat(8191), 3], ['x'.repeat(8192), 3], [`${'x'.repeat(8191)}😀`, 4], [`${'x'.repeat(8190)}😀`, 3], ['😀'.repeat(4097), 4], ['é'.repeat(16385), 5]]) text([{ text: word }], count);
    } else {
      const listen = (audio, count) => add([send(started, count), send(heard), send(kind.finish)], { audio });
      listen([], 2);
      listen([0], 2);
      listen([1, 65536, 65537, 0, 131073], 9);
    }
    // Every part, whole and damaged.
    const values = [undefined, null, '', 'x', 0, 1.5, true, [], {}];
    const rows = [started, { type: 'response-metadata', timestamp: '2020-01-01T00:00:00.000Z', modelId: 'served', headers: { h: '1' } }, { type: 'raw', rawValue: { a: 1 } }, ...kind.parts, kind.finish,
      ...(family === 'speech' ? [] : [{ type: 'transcript-delta', id: '1', delta: 'h', providerMetadata: { x: {} } }, { type: 'transcript-partial', id: '1', text: 'h', startSecond: 0, durationInSeconds: 1, channelIndex: 0 }])];
    for (const row of rows) for (const key of [...Object.keys(row), 'providerMetadata', 'extra']) for (const value of values) add([send({ ...row, [key]: value }, frames), ...whole.slice(1)]);
    for (const timestamp of ['2020-01-01T00:00:00Z', '2020-01-01T01:00:00+01:00', '2020-01-01T00:00:00.1239Z']) add([send({ type: 'response-metadata', timestamp }, frames), ...whole]);
    for (const warnings of [[{ type: 'new', a: 1 }], [{ type: 'new' }, { type: 'other', message: 'm' }], [{ type: 'other' }], ['x'], [null], [{ type: 'unsupported', feature: 'f' }, { type: 'compatibility', feature: 'f', details: 'd' }, { type: 'deprecated', setting: 's', message: 'm' }], [{ type: 'unsupported', feature: 'f', details: 1 }], [{ type: 'deprecated', setting: 's' }]])
      add([send({ type: 'stream-start', warnings }, frames), ...whole.slice(1)]);
    if (family === 'speech') {
      for (const audioFormat of [{ type: '' }, { type: 'x' }, { type: 'x', rate: 0 }, { type: 'x', rate: -1 }, { type: 'x', rate: '1' }, { type: 'x', rate: null }]) add([send({ ...sound, audioFormat }, frames), ...whole]);
      for (const usage of [{ inputTokens: 1, outputTokens: 2 }, { inputTokens: '1' }, { outputTokens: null }, { other: 'x' }]) add([...whole.slice(0, 2), send({ ...kind.finish, usage }), send(kind.finish)]);
    } else for (const segments of [[{ text: 'a', startSecond: 0 }], [{ text: 1, startSecond: 0, endSecond: 1 }], ['x'], [null]]) add([...whole.slice(0, 2), send({ ...kind.finish, segments }), send(kind.finish)]);
    for (const raw of ['', '{bad', 'null', '7', '"x"', '[]', '{"type":5}', '{"type":"raw","rawValue":1,"__proto__":{"a":1}}', '{"type":"raw","rawValue":{"constructor":{"prototype":{}}}}', '{"type":"other"}']) add([{ raw, after: frames }, ...whole]);
    // Errors of the server, and how the socket ends after them.
    const reasons = [null, 'busy', '', 7, [], {}, { message: 'no' }, { message: 5, a: 1 }, { message: 'no', type: 5 }, { message: 'no', type: 'other' }, { type: 'forbidden' },
      ...['authentication_error', 'failed_dependency', 'forbidden', 'internal_server_error', 'invalid_request_error', 'model_not_found', 'rate_limit_exceeded'].map(type => ({ message: 'no', type, param: { a: 1 } }))];
    for (const error of reasons) add([send({ type: 'error', error }, frames), { close: { code: 1011, reason: 'gone' } }]);
    for (const gateway of [{ key: '', oidc: oidcToken }, { headers: ['ai-gateway-auth-method: x'] }]) add([send({ type: 'error', error: { message: 'no', type: 'authentication_error' } }, frames), { close: {} }], { gateway });
    add([send({ type: 'error', error: 'a' }, frames), send({ type: 'error', error: { message: 'b', type: 'forbidden' } }), { close: {} }]);
    add([send({ type: 'error', error: 'a' }, frames), ...whole]);
    add([send({ type: 'error' }, frames), ...whole]);
    add([send({ type: 'error', error: 'a' }, frames), { broken: true }]);
    if (family !== 'speech') {
      add([send({ type: 'error', error: 'a' }, 2), { close: { code: 1011 } }], { audio: [4, 'hold'] });
      add([send(started, 2), send(heard), send(kind.finish)], { audio: [4, 'hold'] });
      add([send(started, 2), { close: { code: 1000 } }], { audio: [4, 'hold'] });
      add([send(started, 2), { abort: true }], { audio: [4, 'hold'] });
      add([send(started, 2), send(heard, 9)], { audio: [4, 'fail'] });
      add([send(started, 9)], { audio: ['fail'] });
    }
    // The end of the socket without a finish part, a broken socket, a failed send and an abort.
    for (const close of [{}, { code: 1000 }, { code: 1006, reason: '' }, { code: 1011, reason: 'server é' }]) { add([{ close, after: frames }]); add([...whole.slice(0, 2), { close }]); }
    add([{ broken: true, after: frames }]);
    add([...whole.slice(0, 2), { broken: true }]);
    add([...whole.slice(0, 2), { abort: true }]);
    add(whole, { refused: true });
    add(whole, { aborted: true });
    for (const failWrite of [0, 1, 2]) add([send(started, 9)], { failWrite });
  }
  return cases;
}

export const testGatewayMediaStreams = compareAsync => compareAsync('service-gap', streamCases(), input => withOidc(input.gateway.oidc, () => streamReference(input)), projectStream);
