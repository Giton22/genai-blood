// The projections and the response methods of streamText and experimental_streamTextLowMemory, for runs with tools and several steps.
import { EventEmitter } from 'node:events';
import * as ai from 'ai';
import { changeCases, made, mixedCases } from './stream-transform.mjs';
import { plain, retryRows, streamRows, streamRun, streamView, testStreamAborts } from './stream-run.mjs';

const problem = error => ({ name: error.name, message: error.message });
const all = async stream => { const items = []; for await (const item of stream) items.push(item); return items; };

/** The chunks of a UI message response. */
const frames = body => body.split('\n\n').filter(Boolean).map(frame => frame === 'data: [DONE]' ? '[DONE]' : JSON.parse(frame.slice(6)));

function serverResponse() {
  const response = new EventEmitter(), state = { body: '' };
  Object.assign(response, { destroyed: false,
    setHeaders(headers) { state.headers = Object.fromEntries(headers); },
    writeHead(status, statusText) { state.status = status; state.statusText = statusText ?? ''; },
    write(chunk) { state.body += Buffer.from(chunk).toString('utf8'); return true; }, end() { response.writableFinished = true; response.done(state); } });
  return { response, ended: new Promise(done => { response.done = done; }) };
}

const reply = async response => ({ status: response.status, statusText: response.statusText, headers: Object.fromEntries(response.headers), body: await response.text() });

/** Each way to read a result. A row reads one of them from a low-memory result, and all of them from a normal one. */
export const views = {
  stream: async run => plain(await all(run.stream)),
  text: run => all(run.textStream),
  partial: async run => plain(await all(run.partialOutputStream)),
  element: async run => { const items = []; try { for await (const item of run.elementStream) items.push(item); } catch (error) { if (error.name === 'AI_UnsupportedFunctionalityError' || error.name === 'AI_StreamAlreadyConsumedError') throw error; items.push(problem(error)); } return plain(items); },
  consume: async run => { const errors = []; await run.consumeStream({ onError: error => errors.push(problem(error)) }); return errors; },
  textResponse: (run, row) => reply(run.toTextStreamResponse(row.init)),
  uiResponse: async (run, row) => { const { body, ...head } = await reply(run.toUIMessageStreamResponse({ ...row.init, ...row.ui })); return { ...head, body: frames(body) }; },
  textPipe: async (run, row) => { const { response, ended } = serverResponse(); run.pipeTextStreamToResponse(response, row.init); return ended; },
  uiPipe: async (run, row) => { const { response, ended } = serverResponse(); run.pipeUIMessageStreamToResponse(response, { ...row.init, ...row.ui }); const { body, ...head } = await ended; return { ...head, body: frames(body) }; },
};

/** Everything that a low-memory result has. */
export const lowMemoryNames = ['consumeStream', 'elementStream', 'finishReason', 'fullStream', 'partialOutputStream', 'pipeTextStreamToResponse', 'pipeUIMessageStreamToResponse', 'rawFinishReason', 'stream', 'textStream',
  'toTextStreamResponse', 'toUIMessageStream', 'toUIMessageStreamResponse', 'totalUsage', 'usage'];

const refused = async (read, run, row) => { try { return await read(run, row); } catch (error) { if (!/^AI_(StreamAlreadyConsumed|UnsupportedFunctionality)Error$/.test(error.name)) throw error; return { refused: problem(error) }; } };

/** Reads the finished result in every way. */
export async function readAll(run, row, note) {
  for (const [name, read] of Object.entries(views)) if (name !== 'stream') note(name, plain(await refused(read, run, row)));
}

/** Reads a low-memory result once, and shows that a second reader is refused. */
export async function readOnce(run, row, note) {
  const value = await refused(views[row.low], run, row);
  note(row.low, plain(value));
  // The refusal leaves the stream to another reader. Blood refuses before its run.
  if (value?.refused) { const parts = await views.stream(run, row); if (parts[0]?.type !== 'start') throw new Error('the stream is gone'); return plain(value); }
  for (const [name, read] of Object.entries(views)) {
    const again = await refused(name === 'consume' ? other => other.consumeStream() : read, run, { ...row });
    // An unsupported projection says so before the reader is checked.
    if (!again?.refused) throw new Error(`${name} read the stream a second time`);
  }
}

const kinds = [{ kind: 'text' }, { kind: 'json' }, { kind: 'object', schema: { type: 'object', properties: { a: { type: 'number' } } } }, { kind: 'choice', options: ['yes', 'no', 'yesterday'] }, { kind: 'array' }, { kind: 'array', maxItems: 2 }];
const answers = { text: ['Done', 'So: ', ''], json: ['{"a":[1,2,{"b":"c"}]}', '[true,null]', 'text'], object: ['{"a":1,"b":"long text"}', '{"a":12'], choice: ['{"result":"yes"}', '{"result":"yesterday"}', '{"result":"maybe"}'],
  array: ['{"elements":["a","b"]}', '{"elements":["a","b","c"]}', '{"elements":[]}', '{"elements":["a",1]}', '{"elements":["a"'] };

/** The same event stream with one more piece that has no text. */
function emptied(body) {
  const frames = body.split('\n\n');
  for (const [at, frame] of frames.entries()) {
    if (!frame.startsWith('data: {')) continue;
    const event = JSON.parse(frame.slice(6));
    if (event.delta?.type === 'text_delta') event.delta.text = ''; else if (event.type === 'response.output_text.delta') event.delta = '';
    else if (event.choices?.[0]?.delta.content) event.choices[0].delta.content = ''; else continue;
    frames.splice(at, 0, `data: ${JSON.stringify(event)}`);
    break;
  }
  return frames.join('\n\n');
}

/** The same buffered answer with another text. */
function answered(body, text) {
  let answer;
  try { answer = JSON.parse(body); } catch { return body; }
  const place = answer.candidates?.[0].content.parts.find(part => part.text && !part.thought) ?? answer.output?.find(item => item.type === 'message')?.content[0] ?? (Array.isArray(answer.content) ? answer.content.find(part => part.type === 'text') : undefined);
  if (place) place.text = text; else if (typeof answer.choices?.[0].message.content === 'string') answer.choices[0].message.content = text;
  return JSON.stringify(answer);
}

export function viewRows(count, seed, made = streamRows) {
  let state = seed;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648, pick = list => list[Math.floor(random() * list.length)], chance = share => random() < share;
  return made(count, seed, row => {
    if (row.output === undefined && chance(0.7)) row.output = pick(kinds);
    if (row.output && !answers[row.output.kind]) return;
    // A JavaScript stream drops the elements that nobody has read yet when it fails, so each element gets its own piece.
    row.pieces = row.output?.maxItems ? 80 : pick([1, 2, 3, 5, 40]);
    if (row.output) for (const reply of row.replies) if (chance(0.8)) reply.body = answered(reply.body, pick(answers[row.output.kind]));
  }).map(text => {
    const row = JSON.parse(text);
    row.views = true;
    for (const [at, reply] of row.replies.entries()) if (at % 2 && typeof reply.body === 'string') reply.body = emptied(reply.body);
    row.init = pick([{}, { status: 201 }, { status: 202, statusText: 'Fine', headers: { 'x-run': '1' } }, { headers: { 'content-type': 'text/custom', 'cache-control': 'no-store' } }]);
    row.ui = pick([{}, { sendReasoning: false }, { sendSources: true }, { sendStart: false, sendFinish: false }, { sendReasoning: true, sendSources: true }]);
    return JSON.stringify(row);
  });
}

export async function testStreamViews(compare, count = 1000, seed = 211) {
  // The second half repeats attempts that fail.
  const rows = [...viewRows(count, seed), ...viewRows(count, seed + 1, retryRows)];
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), streamRun, streamView);
}

/** Low memory: one reader for each run, the callbacks of the run, and what the result keeps. */
export async function testLowMemory(compare, count = 1200, seed = 307) {
  const names = Object.keys(views), rows = [...viewRows(count, seed), ...viewRows(count, seed + 1, retryRows)].map((text, at) => {
    const { views: _, ...row } = JSON.parse(text);
    // Without callbacks, tools and an output the SDK collects no content.
    return JSON.stringify({ ...row, low: names[at % names.length], ...(at % 3 === 0 && { silent: true, settings: { ...row.settings, toolChoice: undefined }, order: undefined, tools: undefined, output: undefined, edits: undefined, stopWhen: [] }) });
  });
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), streamRun, streamView);
}

/** Low-memory runs whose transforms also make text without text. */
export async function testLowMemoryTransforms(compare, count = 600, seed = 409) {
  const names = ['stream', 'text', 'textResponse'], rows = [...changeCases(), ...mixedCases(count, seed)].map((row, at) => JSON.stringify({ ...row, partials: undefined, low: names[at % names.length] }));
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), text => streamRun(text, made), streamView);
}

/** Low-memory runs that the caller aborts, at each place of testStreamAborts. */
export async function testLowMemoryAborts(compare, count = 800, seed = 503) {
  await testStreamAborts(compare, count, seed, viewRows(count, seed).map(text => JSON.stringify({ ...JSON.parse(text), views: undefined, low: 'parts' })));
}
