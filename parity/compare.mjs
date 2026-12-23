import { testStream } from './stream.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createOpenAI } from '@ai-sdk/openai';
import fixtures from './fixtures.json' with { type: 'json' };

const cwd = fileURLToPath(new URL('../', import.meta.url));
const runner = process.platform === 'win32' ? 'parity/trace.exe' : 'parity/trace';
execFileSync('blood', ['build', 'parity.main', '--dev', '-o', runner], {cwd, stdio: 'inherit'});

function request(url, method, headers, body) {
  const values = new Headers(headers);
  return {url, method, contentType: values.get('content-type'),
    auth: values.get('authorization'), body: JSON.parse(body)};
}

const {id, prompt} = fixtures;
const settings = {prompt, maxOutputTokens: 1024, maxRetries: 0};
const mock = new MockLanguageModelV4({doGenerate: {
  content: [{type: 'text', text: 'hello'}],
  finishReason: {unified: 'stop', raw: 'stop'},
  usage: {inputTokens: {total: 2}, outputTokens: {total: 1}}, warnings: [],
}});
const sample = await generateText({...settings, model: mock});
assert.equal(sample.text, fixtures.cases[0].expected.text);
assert.equal(mock.doGenerateCalls.length, 1);

async function reference(status, body, provider) {
  const requests = [];
  const api = createOpenAI({apiKey: 'synthetic', fetch: async (url, init) => {
    requests.push(request(url, init.method, init.headers, init.body));
    return new Response(body, {status, headers: {'Content-Type': 'application/json'}});
  }});
  try {
    const r = await generateText({...settings, model: provider === "responses" ? api(id) : api.chat(id)});
    const result = {text: r.text, finishReason: r.finishReason, rawFinishReason: r.rawFinishReason,
      inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens};
    return {requests, result: JSON.parse(JSON.stringify(result))};
  } catch (e) {
    if (e.name !== 'AI_APICallError' || e.statusCode !== status) throw e;
    return {requests, result: status >= 400 ? {error:'http', status} : {error:'invalid-response'}};
  }
}

function blood(status, body, provider) {
  const lines = execFileSync(runner, [id, prompt, String(status), body, provider ?? "chat"],
    {cwd, encoding:'utf8'}).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const result = lines.pop();
  const requests = lines.map(r => request(r.url, 'POST', r.headers.map(h => {
    const i = h.indexOf(':');
    return [h.slice(0, i), h.slice(i + 1).trim()];
  }), r.body));
  return {requests, result};
}

for (const test of fixtures.cases) {
  const body = typeof test.body === 'string' ? test.body : JSON.stringify(test.body);
  const sdk = await reference(test.status, body, test.provider);
  const actual = blood(test.status, body, test.provider);
  assert.deepEqual(sdk.result, test.expected, test.name);
  assert.equal(sdk.requests.length, 1);
  assert.deepEqual(actual.requests, sdk.requests);
  assert.deepEqual(actual.result, test.bloodExpected ?? sdk.result);
  console.log(test.name, test.bloodExpected ? 'known difference ' +
    JSON.stringify({sdk:sdk.result, blood:actual.result}) : 'matched');
}

await testStream(cwd, runner);
